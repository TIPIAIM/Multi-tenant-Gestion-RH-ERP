import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose, { Types, type ClientSession } from "mongoose";
import { createSaasPlanSchema, parseInitialSaasPlans, updateSaasPlanSchema, SaasCatalogError, saasPaymentMethodSchema } from "../src/modules/saas/saas-catalog-policy.js";
import { provisionInitialSaasPlans } from "../src/modules/saas/saas-catalog-bootstrap.js";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";
import { UserModel } from "../src/modules/users/user.model.js";
import { SaasEventModel, SaasPlanModel } from "../src/modules/saas/saas.models.js";

const plans = [
  { name: "Essentiel", monthlyPriceGnf: 200_000, maxUsers: 8 },
  { name: "Professionnel", monthlyPriceGnf: 500_000, maxUsers: 20 },
  { name: "Entreprise", monthlyPriceGnf: 1_000_000, maxUsers: 150 },
  { name: "Grande entreprise", monthlyPriceGnf: 2_000_000, maxUsers: 300 },
].map(plan => createSaasPlanSchema.parse(plan));

test("commercial catalog validates strict GNF prices, capacities and unique normalized names", () => {
  assert.equal(parseInitialSaasPlans(undefined), null);
  assert.deepEqual(parseInitialSaasPlans(JSON.stringify(plans)), plans);
  assert.throws(() => parseInitialSaasPlans("not-json"), SaasCatalogError);
  assert.throws(() => parseInitialSaasPlans("[]"), SaasCatalogError);
  assert.throws(() => parseInitialSaasPlans(JSON.stringify([plans[0], { ...plans[0], name: " ÉSSENTIEL " }])), SaasCatalogError);
  for (const invalid of [{ monthlyPriceGnf: 0 }, { monthlyPriceGnf: 1.5 }, { maxUsers: -1 }, { maxUsers: 50_001 }, { unknown: "x" }]) {
    assert.throws(() => parseInitialSaasPlans(JSON.stringify([{ ...plans[0], ...invalid }])), SaasCatalogError);
  }
});

test("owner partial plan changes never reset other fields and only the two payment methods are accepted", () => {
  assert.deepEqual(updateSaasPlanSchema.parse({ maxUsers: 20 }), { maxUsers: 20 });
  assert.deepEqual(updateSaasPlanSchema.parse({ monthlyPriceGnf: 500_000 }), { monthlyPriceGnf: 500_000 });
  assert.deepEqual(updateSaasPlanSchema.parse({ active: false }), { active: false });
  assert.throws(() => updateSaasPlanSchema.parse({}));
  assert.throws(() => updateSaasPlanSchema.parse({ maxUsers: 0 }));
  assert.equal(saasPaymentMethodSchema.parse("MOBILE_MONEY"), "MOBILE_MONEY");
  assert.equal(saasPaymentMethodSchema.parse("BANK_TRANSFER"), "BANK_TRANSFER");
  for (const method of ["CASH", "CHEQUE", "OTHER"]) assert.equal(saasPaymentMethodSchema.safeParse(method).success, false);
});

test("catalog bootstrap reconciles existing names once, preserves plan IDs and subsequent owner edits", async t => {
  const session = {} as ClientSession;
  const ownerId = "2".repeat(24);
  const tenantId = "1".repeat(24);
  const accounts = [tenantId + ":" + ownerId];
  const existingId = new Types.ObjectId();
  type Row = (typeof plans)[number] & { _id: Types.ObjectId };
  const rows: Row[] = [
    { ...plans[0]!, _id: existingId, name: "ESSENTIEL", monthlyPriceGnf: 150_000, maxUsers: 5 },
    { ...plans[0]!, _id: new Types.ObjectId(), name: "Offre spéciale" },
  ];
  let verified = false;
  let initialized = false;
  let mutations = 0;
  const query = <T,>(value: T) => ({
    session: (s: ClientSession) => { assert.equal(s, session); return query(value); },
    exec: async () => value,
    then: <R,>(resolve: (value: T) => R) => Promise.resolve(value).then(resolve),
  });
  t.mock.method(mongoose.connection, "transaction", async (callback: (value: ClientSession) => Promise<unknown>) => callback(session));
  t.mock.method(TenantModel, "exists", (filter: Record<string, unknown>) => {
    assert.equal(filter.saasInternal, true); assert.equal(filter.status, "ACTIVE");
    assert.equal(filter._id, tenantId);
    return query({ _id: tenantId });
  });
  t.mock.method(UserModel, "exists", (filter: Record<string, unknown>) => {
    assert.equal(filter._id, ownerId); assert.equal(filter.tenantId, tenantId);
    assert.equal(filter.role, "TENANT_ADMIN"); assert.equal(filter.mustChangePassword, false);
    assert.equal(filter.isActive, true);
    return query(verified ? { _id: ownerId } : null);
  });
  t.mock.method(SaasEventModel, "exists", (filter: Record<string, unknown>) => {
    assert.equal(filter.action, "CATALOG_INITIALIZED");
    return query(initialized ? { _id: new Types.ObjectId() } : null);
  });
  t.mock.method(SaasPlanModel, "find", () => query(rows));
  t.mock.method(SaasPlanModel, "findByIdAndUpdate", (id: Types.ObjectId, update: { $set: Partial<Row> }, options: { session: ClientSession }) => {
    assert.equal(options.session, session);
    const row = rows.find(item => item._id.equals(id))!;
    Object.assign(row, update.$set); mutations++;
    return query(row);
  });
  t.mock.method(SaasPlanModel, "create", async (items: Row[], options: { session: ClientSession }) => {
    assert.equal(options.session, session); rows.push(...items); mutations += items.length; return items;
  });
  t.mock.method(SaasEventModel, "create", async (items: { action: string; actorUserId: Types.ObjectId }[], options: { session: ClientSession }) => {
    assert.equal(options.session, session); assert.equal(String(items[0]!.actorUserId), ownerId);
    if (items[0]!.action === "CATALOG_INITIALIZED") initialized = true;
    return items;
  });
  await assert.rejects(provisionInitialSaasPlans(plans, accounts), SaasCatalogError);
  assert.equal(mutations, 0);
  verified = true;
  rows.push({ ...plans[0]!, _id: new Types.ObjectId() });
  await assert.rejects(provisionInitialSaasPlans(plans, accounts), SaasCatalogError);
  assert.equal(mutations, 0);
  rows.pop();
  assert.deepEqual(await provisionInitialSaasPlans(plans, accounts), { status: "initialized", created: 3, updated: 1 });
  assert.equal(rows[0]!._id, existingId);
  assert.equal(rows[0]!.monthlyPriceGnf, 200_000);
  assert.equal(rows[0]!.maxUsers, 8);
  assert.equal(rows[1]!.name, "Offre spéciale");
  assert.equal(rows.length, 5);
  rows[0]!.maxUsers = 12;
  rows[0]!.active = false;
  assert.deepEqual(await provisionInitialSaasPlans(plans, accounts), { status: "already_initialized", created: 0, updated: 0 });
  assert.equal(rows[0]!.maxUsers, 12);
  assert.equal(rows[0]!.active, false);
  assert.equal(mutations, 4);
});
