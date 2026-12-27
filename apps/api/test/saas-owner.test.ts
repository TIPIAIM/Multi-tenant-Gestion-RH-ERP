import assert from "node:assert/strict";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import mongoose, { Types, type ClientSession } from "mongoose";
import { OwnerBootstrapError, ownerOperatorPair, parseOwnerBootstrap, prepareOwnerBootstrap, SAAS_OWNER_SLUG, type OwnerBootstrap } from "../src/modules/saas/saas-owner-config.js";
import { provisionOwner } from "../src/modules/saas/saas-owner-bootstrap.js";
import { isTenantSlugReserved } from "../src/modules/tenants/tenant-registration.utils.js";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";
import { UserModel } from "../src/modules/users/user.model.js";
import { SaasEventModel } from "../src/modules/saas/saas.models.js";
import { isSaasOperator } from "../src/modules/saas/saas-policy.js";

const fixture = (): OwnerBootstrap => ({
  tenantId: "1".repeat(24), userId: "2".repeat(24), fullName: "Propriétaire de test", email: "owner@example.invalid",
  passwordHash: "$2b$12$" + "a".repeat(53),
});
function result<T>(value: T) {
  return { session: () => result(value), exec: async () => value,
    then: <R>(resolve: (item: T) => R) => Promise.resolve(value).then(resolve) };
}

test("owner preparation generates a strong temporary password offline, with a matching hash and explicit operator pair", async () => {
  const prepared = await prepareOwnerBootstrap("  Propriétaire de test  ", " OWNER@EXAMPLE.INVALID ");
  assert.equal(prepared.config.email, "owner@example.invalid");
  assert.equal(prepared.config.fullName, "Propriétaire de test");
  assert.notEqual(prepared.config.tenantId, prepared.config.userId);
  assert.ok(prepared.temporaryPassword.length >= 20);
  assert.ok(await bcrypt.compare(prepared.temporaryPassword, prepared.config.passwordHash));
  assert.ok(!JSON.stringify(prepared.config).includes(prepared.temporaryPassword));
  assert.deepEqual(parseOwnerBootstrap(JSON.stringify(prepared.config), [prepared.operatorPair]), prepared.config);
  assert.equal(isSaasOperator({ tenantId: prepared.config.tenantId, userId: prepared.config.userId, role: "TENANT_ADMIN" }, [prepared.operatorPair]), true);
  assert.equal(isTenantSlugReserved(SAAS_OWNER_SLUG), true);
  assert.equal(isTenantSlugReserved("SaaS Propriétaire"), true);
});

test("owner bootstrap is opt-in, strict, pair-bound and never accepts a plaintext password", () => {
  const config = fixture();
  const pair = ownerOperatorPair(config);
  assert.equal(parseOwnerBootstrap(undefined, []), null);
  assert.equal(parseOwnerBootstrap("", [pair]), null);
  assert.throws(() => parseOwnerBootstrap(JSON.stringify(config), []), OwnerBootstrapError);
  assert.throws(() => parseOwnerBootstrap("invalid JSON", [pair]), OwnerBootstrapError);
  assert.throws(() => parseOwnerBootstrap(JSON.stringify({ ...config, passwordHash: "plain-password-test" }), [pair]), OwnerBootstrapError);
  assert.throws(() => parseOwnerBootstrap(JSON.stringify({ ...config, password: "should-not-be-accepted" }), [pair]), OwnerBootstrapError);
  assert.throws(() => parseOwnerBootstrap(JSON.stringify({ ...config, tenantId: config.userId }), [pair]), OwnerBootstrapError);
  assert.throws(() => parseOwnerBootstrap(JSON.stringify({ ...config, passwordHash: "$2b$04$" + "a".repeat(53) }), [pair]), OwnerBootstrapError);
});

test("owner provisioning commits only a dedicated workspace, does not reset credentials, and refuses collisions", async t => {
  const config = fixture();
  const session = {} as ClientSession;
  type Row = Record<string, unknown>;
  let tenant: Row | null = null;
  let user: Row | null = null;
  let event: Row | null = null;
  let orphaned = false;
  let writes = 0;
  t.mock.method(TenantModel, "createIndexes", async () => []);
  t.mock.method(UserModel, "createIndexes", async () => []);
  t.mock.method(mongoose.connection, "transaction", async (callback: (value: ClientSession) => Promise<unknown>) => callback(session));
  t.mock.method(TenantModel, "findOne", () => result(tenant));
  t.mock.method(UserModel, "findById", () => result(user));
  t.mock.method(UserModel, "exists", () => result(orphaned ? { _id: new Types.ObjectId() } : null));
  t.mock.method(SaasEventModel, "exists", () => result(event));
  t.mock.method(TenantModel, "create", async (items: Row[], options: { session: ClientSession }) => { assert.equal(options.session, session); tenant = items[0]!; writes++; return items; });
  t.mock.method(UserModel, "create", async (items: Row[], options: { session: ClientSession }) => { assert.equal(options.session, session); user = items[0]!; writes++; return items; });
  t.mock.method(SaasEventModel, "create", async (items: Row[], options: { session: ClientSession }) => { assert.equal(options.session, session); event = items[0]!; writes++; return items; });

  assert.equal(await provisionOwner(config), "created");
  assert.equal(tenant!["slug"], SAAS_OWNER_SLUG);
  assert.equal(tenant!["saasInternal"], true);
  assert.equal(tenant!["saasLicense"], undefined);
  assert.equal(String(user!["tenantId"]), config.tenantId);
  assert.equal(user!["role"], "TENANT_ADMIN");
  assert.equal(user!["mustChangePassword"], true);
  assert.equal(user!["passwordHash"], config.passwordHash);
  assert.equal(event!["action"], "OWNER_CREATED");
  assert.equal(writes, 3);

  user!["passwordHash"] = "hash-change-after-first-login";
  user!["mustChangePassword"] = false;
  assert.equal(await provisionOwner(config), "already_initialized");
  assert.equal(user!["passwordHash"], "hash-change-after-first-login");
  assert.equal(writes, 3);

  tenant = { _id: new Types.ObjectId(), slug: SAAS_OWNER_SLUG, status: "ACTIVE" };
  await assert.rejects(provisionOwner(config), OwnerBootstrapError);
  assert.equal(writes, 3);
  tenant = null; user = null; orphaned = true;
  await assert.rejects(provisionOwner(config), OwnerBootstrapError);
  assert.equal(writes, 3);
});
