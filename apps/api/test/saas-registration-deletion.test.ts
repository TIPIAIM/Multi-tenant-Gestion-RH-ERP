import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import mongoose, { Types, type ClientSession } from "mongoose";
import { isPurgeableRegistration, isUnusedRegistration, registrationDeletionBlock, registrationDeletionSchema, registrationPurgeSchema } from "../src/modules/saas/saas-registration-deletion.policy.js";
import { trialLicense, vipLicense } from "../src/modules/saas/saas-policy.js";

const pending = () => ({ ...trialLicense(0, 1), planName: "Souscription requise" });
test("only unused subscription placeholders qualify; confirmation and reason are required", () => {
  assert.equal(isUnusedRegistration({ status: "ACTIVE", saasLicense: pending() }), true);
  for (const item of [
    { status: "ARCHIVED", saasLicense: pending() },
    { status: "ACTIVE", saasInternal: true, saasLicense: pending() },
    { status: "ACTIVE", saasRegistrationDeletedAt: new Date(), saasLicense: pending() },
    { status: "ACTIVE", saasLicense: { ...pending(), trialConsumed: true } },
    { status: "ACTIVE", saasLicense: trialLicense(30, 10) },
    { status: "ACTIVE", saasLicense: vipLicense(10) },
    { status: "ACTIVE", saasLicense: null },
  ]) assert.equal(isUnusedRegistration(item), false);
  const ready = { registered: true, onlyInitialAdministrator: true, protectedPayment: false, storageOrder: false };
  assert.equal(registrationDeletionBlock(ready), null);
  for (const item of [{ registered: false }, { onlyInitialAdministrator: false }, { protectedPayment: true }, { storageOrder: true }])
    assert.ok(registrationDeletionBlock({ ...ready, ...item }));
  assert.equal(registrationDeletionSchema.safeParse({ revision: 0, reason: "Inscription erronée", confirmNoPayment: false }).success, false);
  assert.equal(registrationDeletionSchema.safeParse({ revision: 0, reason: "Inscription erronée", confirmNoPayment: true }).success, true);
  const archived = { status: "ARCHIVED", saasRegistrationDeletedAt: new Date(), saasAccessBlocked: true, saasLicense: { ...pending(), suspended: true } };
  assert.equal(isPurgeableRegistration(archived), true);
  assert.equal(isPurgeableRegistration({ ...archived, saasAccessBlocked: false }), false);
  assert.equal(isPurgeableRegistration({ ...archived, saasInternal: true }), false);
  assert.equal(isPurgeableRegistration({ ...archived, saasLicense: { ...trialLicense(30, 10), suspended: true } }), false);
  assert.equal(registrationPurgeSchema.safeParse({ revision: 1, confirmationSlug: "customer", confirmPermanent: false }).success, false);
  assert.equal(registrationPurgeSchema.safeParse({ revision: 1, confirmationSlug: "customer", confirmPermanent: true }).success, true);
});

test("registration deletion HTTP: owner-only archive and permanent purge, protected records and reusable slug", async t => {
  Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/saas_registration_mock_only", JWT_ACCESS_SECRET: "registration-test-access-key-only", JWT_REFRESH_SECRET: "registration-test-refresh-key-only", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h", AGENT_CONTRACT_ALERT_SCHEDULER: "false" });
  mongoose.set("bufferCommands", false);
  const { app } = await import("../src/app.js");
  const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
  const { TenantRegistrationAuditModel } = await import("../src/modules/tenants/tenant-registration.model.js");
  const { UserModel } = await import("../src/modules/users/user.model.js");
  const { AuthSessionModel } = await import("../src/modules/auth/auth-session.model.js");
  const { issueAuthTokens } = await import("../src/modules/auth/auth.tokens.js");
  const { SaasBillingModel, SaasEventModel } = await import("../src/modules/saas/saas.models.js");
  const { StorageExtensionOrderModel } = await import("../src/modules/saas/saas-storage-extensions.model.js");
  const { registrationPurgeIO } = await import("../src/modules/saas/saas-registration-purge.service.js");
  type Row = Record<string, any>;
  const oid = () => new Types.ObjectId();
  const tenant = (slug: string, internal = false): Row => ({ _id: oid(), slug, name: slug, status: "ACTIVE", saasInternal: internal, saasLicense: internal ? undefined : pending(), saasRevision: 0, save: async () => {} });
  const owner = tenant("owner", true), delegate = tenant("delegate"), customer = tenant("customer");
  const companies = [owner, delegate, customer];
  const accounts = companies.map(row => ({ _id: oid(), tenantId: row._id, role: "TENANT_ADMIN" as const, isActive: true, fullName: row.name }));
  const sessions = accounts.map(account => ({ _id: oid(), tenantId: account.tenantId, userId: account._id, revokedAt: null as Date | null }));
  const previous = process.env.SAAS_OPERATOR_ACCOUNTS;
  process.env.SAAS_OPERATOR_ACCOUNTS = `${owner._id}:${accounts[0]!._id},${delegate._id}:${accounts[1]!._id}`;
  t.after(() => { if (previous === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = previous; });
  const query = <T,>(value: T) => ({ select: () => query(value), lean: () => query(value), session: () => query(value), sort: () => query(value), skip: () => query(value), limit: () => query(value), exec: async () => value, then: <R,>(resolve: (result: T) => R) => Promise.resolve(value).then(resolve) });
  const equal = (a: unknown, b: unknown) => String(a) === String(b);
  const byId = (value: unknown) => companies.find(row => equal(row._id, value));
  t.mock.method(mongoose.connection, "transaction", async (fn: (session: ClientSession) => Promise<unknown>) => fn({} as ClientSession));
  t.mock.method(TenantModel, "findOne", (filter: Row) => query(companies.find(row => equal(row._id, filter._id) && (!filter.status || row.status === filter.status)) ?? null));
  t.mock.method(TenantModel, "findById", (id: unknown) => query(byId(id) ?? null));
  const listed = (filter: Row) => companies.filter(row => {
    if (filter.saasRegistrationDeletedAt === null && row.saasRegistrationDeletedAt) return false;
    if (filter.saasRegistrationDeletedAt?.$ne === null && !row.saasRegistrationDeletedAt) return false;
    if (filter.saasInternal?.$ne === true && row.saasInternal) return false;
    if (filter._id?.$nin?.some((id: unknown) => equal(row._id, id))) return false;
    return true;
  });
  t.mock.method(TenantModel, "find", (filter: Row) => query(listed(filter)));
  t.mock.method(TenantModel, "countDocuments", (filter: Row) => query(listed(filter).length));
  t.mock.method(UserModel, "aggregate", () => query(companies.map(row => ({ _id: row._id, count: 1 }))));
  t.mock.method(UserModel, "findOne", (filter: Row) => query(accounts.find(row => equal(row._id, filter._id) && equal(row.tenantId, filter.tenantId)) ?? null));
  t.mock.method(UserModel, "countDocuments", (filter: Row) => query(accounts.filter(row => equal(row.tenantId, filter.tenantId)).length));
  t.mock.method(UserModel, "exists", (filter: Row) => query(accounts.find(row => equal(row._id, filter._id) && equal(row.tenantId, filter.tenantId)) ?? null));
  t.mock.method(AuthSessionModel, "exists", async (filter: Row) => sessions.find(row => equal(row._id, filter._id) && equal(row.tenantId, filter.tenantId) && !row.revokedAt) ?? null);
  t.mock.method(AuthSessionModel, "updateMany", (filter: Row, change: Row) => { const rows = sessions.filter(row => equal(row.tenantId, filter.tenantId) && !row.revokedAt); rows.forEach(row => { row.revokedAt = change.$set.revokedAt; }); return query({ modifiedCount: rows.length }); });
  t.mock.method(TenantRegistrationAuditModel, "findOne", (filter: Row) => query(equal(filter.tenantId, customer._id) ? { administratorUserId: accounts[2]!._id } : null));
  const invoice: Row = { _id: oid(), reference: "TEST-UNPAID", tenantId: customer._id, status: "PENDING", open: true, revision: 0, save: async () => {} };
  let protectedPayment = false, storageOrder = false;
  t.mock.method(SaasBillingModel, "exists", () => query(protectedPayment ? { _id: invoice._id } : null));
  t.mock.method(SaasBillingModel, "find", () => query(invoice.open ? [invoice] : []));
  t.mock.method(SaasBillingModel, "countDocuments", () => query(invoice.open ? 1 : 0));
  t.mock.method(StorageExtensionOrderModel, "exists", () => query(storageOrder ? { _id: oid() } : null));
  const events: Row[] = [];
  t.mock.method(SaasEventModel, "create", async (rows: Row[]) => { events.push(...rows); return rows; });
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api/v1/saas`;
  const headers = (index: number) => { const account = accounts[index]!; return { Authorization: `Bearer ${issueAuthTokens({ userId: String(account._id), tenantId: String(account.tenantId), sessionId: String(sessions[index]!._id), role: account.role }).accessToken}`, Origin: "http://localhost:5173", "Content-Type": "application/json" }; };
  const body = { revision: 0, reason: "Inscription non retenue", confirmNoPayment: true };
  const send = async (index: number, input: unknown = body, target = customer._id) => {
    const response = await fetch(`${base}/platform/clients/${target}/delete-registration`, { method: "POST", headers: headers(index), body: JSON.stringify(input) });
    const json = await response.json(); return { status: response.status, json };
  };
  assert.equal((await send(2)).status, 403);
  assert.equal((await send(1)).status, 403);
  assert.equal((await send(0, body, owner._id)).status, 403);
  assert.equal((await send(0, { ...body, revision: 1 })).status, 409);
  protectedPayment = true; assert.equal((await send(0)).status, 409); protectedPayment = false;
  storageOrder = true; assert.equal((await send(0)).status, 409); storageOrder = false;
  customer.saasLicense = trialLicense(30, 10); assert.equal((await send(0)).status, 409); customer.saasLicense = pending();
  assert.equal(customer.status, "ACTIVE"); assert.equal(invoice.status, "PENDING");
  const result = await send(0); assert.equal(result.status, 200, JSON.stringify(result.json));
  assert.equal(customer.status, "ARCHIVED"); assert.ok(customer.saasRegistrationDeletedAt); assert.equal(customer.saasAccessBlocked, true);
  assert.equal(customer.saasAccessRevision, 1); assert.equal(invoice.status, "CANCELLED"); assert.equal(invoice.open, false);
  assert.ok(sessions[2]!.revokedAt); assert.equal(sessions[0]!.revokedAt, null);
  assert.equal(events.filter(row => row.action === "REGISTRATION_DELETED").length, 1);
  const listing = await fetch(`${base}/platform/clients`, { headers: headers(0) });
  assert.equal(listing.status, 200); assert.ok(!(await listing.json()).data.items.some((row: Row) => equal(row.id, customer._id)));
  const archive = await fetch(`${base}/platform/clients?followup=deleted_registrations`, { headers: headers(0) });
  assert.equal(archive.status, 200); const archived = (await archive.json()).data.items;
  assert.equal(archived.length, 1); assert.equal(archived[0].id, String(customer._id)); assert.ok(archived[0].registrationDeletedAt);
  const forbiddenArchive = await fetch(`${base}/platform/clients?followup=deleted_registrations`, { headers: headers(1) });
  assert.equal(forbiddenArchive.status, 403); await forbiddenArchive.text();
  assert.equal((await send(0)).status, 409);
  const denied = await fetch(`${base}/me`, { headers: headers(2) }); assert.equal(denied.status, 401); await denied.text();

  // Mock the native DB collection API: no actual database is connected, and
  // only rows owned by the selected archived tenant can be affected.
  const collectionNames = new Map(Object.values(mongoose.models).map(model => [model.collection.name, model.modelName]));
  for (const required of ["User", "TenantRegistrationAudit", "AuthSession", "SaasBilling", "SaasEvent", "TenantSettings", "SaasStorageAdmissionLease", "BackupLease", "SaasStorageQuota", "SaasAlertReceipt", "SaasResourceUsageSnapshot"])
    assert.ok([...collectionNames.values()].includes(required), `missing registered model: ${required}`);
  let businessData = true, gridFile = false, historicalPayment = false;
  const writes: { model: string; filter: Row }[] = [];
  const otherId = String(delegate._id), targetId = String(customer._id);
  const snapshot: Row = { tenants: [{ id: targetId, name: "customer" }, { id: otherId, name: "delegate" }], mongo: { snapshot: { rows: [[targetId, { bytes: 2 }], [otherId, { bytes: 8 }]] } }, cloud: { snapshot: { rows: [[targetId, { bytes: 0 }], [otherId, { bytes: 12 }]] } } };
  const data = new Map<string, Row[]>([
    ["User", [{ tenantId: customer._id }, { tenantId: delegate._id }]],
    ["AuthSession", [{ tenantId: customer._id }, { tenantId: delegate._id }]],
    ["TenantRegistrationAudit", [{ tenantId: customer._id }, { tenantId: delegate._id }]],
    ["SaasBilling", [{ tenantId: customer._id }, { tenantId: delegate._id }]],
    ["SaasEvent", [{ tenantId: customer._id }, { tenantId: delegate._id }]],
  ]);
  t.mock.method(registrationPurgeIO, "collection", (name: string) => {
    const model = collectionNames.get(name) ?? name;
    return {
      findOne: async (filter: Row) => {
        if (model === "Agent" && businessData) return { _id: oid() };
        if (model === "rhBackupFiles.files" && gridFile) return { _id: oid() };
        if (model === "SaasEvent" && historicalPayment) return { _id: oid() };
        if (model === "SaasResourceUsageSnapshot" && filter["snapshot.tenants.id"] === targetId) return { _id: "latest-v1", snapshot };
        return null;
      },
      deleteMany: async (filter: Row) => {
        writes.push({ model, filter });
        const selected = filter.tenantId?.$in ?? [filter.targetId ?? filter.recipientTenantId];
        assert.ok(selected.every((id: unknown) => equal(id, customer._id)), `unscoped deletion: ${model}`);
        const rows = data.get(model) ?? [], remaining = rows.filter(row => !equal(row.tenantId, customer._id));
        data.set(model, remaining); return { deletedCount: rows.length - remaining.length };
      },
      updateOne: async (filter: Row, update: Row) => { assert.equal(model, "SaasResourceUsageSnapshot"); assert.equal(filter._id, "latest-v1"); Object.assign(snapshot, update.$set.snapshot); return { modifiedCount: 1 }; },
    };
  });
  t.mock.method(TenantModel, "deleteOne", (filter: Row) => {
    assert.ok(equal(filter._id, customer._id)); assert.equal(filter.status, "ARCHIVED");
    const index = companies.indexOf(customer); if (index < 0) return query({ deletedCount: 0 });
    companies.splice(index, 1); return query({ deletedCount: 1 });
  });
  t.mock.method(TenantModel, "exists", (filter: Row) => query(companies.find(row => row.slug === filter.slug) ?? null));
  const purgeBody = { revision: customer.saasRevision, confirmationSlug: "customer", confirmPermanent: true };
  const purge = async (index: number, input: unknown = purgeBody, target = customer._id) => {
    const response = await fetch(`${base}/platform/clients/${target}/purge-registration`, { method: "POST", headers: headers(index), body: JSON.stringify(input) });
    return { status: response.status, json: await response.json() };
  };
  assert.equal((await purge(1)).status, 403);
  assert.equal((await purge(0, purgeBody, owner._id)).status, 403);
  assert.equal((await purge(0, { ...purgeBody, confirmationSlug: "different" })).status, 409);
  assert.equal((await purge(0, { ...purgeBody, revision: 0 })).status, 409);
  assert.equal((await purge(0)).status, 409); // RH data
  businessData = false; gridFile = true; assert.equal((await purge(0)).status, 409);
  gridFile = false; historicalPayment = true; assert.equal((await purge(0)).status, 409);
  historicalPayment = false; assert.equal(writes.length, 0); assert.ok(companies.includes(customer));
  const purged = await purge(0); assert.equal(purged.status, 200, JSON.stringify(purged.json));
  assert.ok(purged.json.data.deletedRecords > 1);
  assert.ok(!companies.includes(customer)); assert.ok(companies.includes(owner)); assert.ok(companies.includes(delegate));
  for (const [model, rows] of data) if (["User", "AuthSession", "TenantRegistrationAudit", "SaasBilling", "SaasEvent"].includes(model)) assert.equal(rows.length, 1, `${model} should preserve the other tenant`);
  assert.deepEqual(snapshot.tenants.map((row: Row) => row.id), [otherId]);
  assert.deepEqual(snapshot.mongo.snapshot.rows.map((row: unknown[]) => row[0]), [otherId]);
  const purgeEvent = events.find(row => row.action === "REGISTRATION_PURGED"); assert.ok(purgeEvent);
  assert.equal(purgeEvent.tenantId, undefined); assert.notEqual(purgeEvent.targetId, targetId); assert.ok(!JSON.stringify(purgeEvent).includes("customer"));
  assert.equal((await purge(0)).status, 404);
  const availability = await fetch(`${base.replace(/\/saas$/, "")}/tenants/availability/customer`);
  assert.equal(availability.status, 200); assert.equal((await availability.json()).data.available, true);
});
