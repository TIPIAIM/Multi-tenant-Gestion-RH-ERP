import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import type { ClientSession } from "mongoose";
import type { TenantDocument } from "../src/modules/tenants/tenant.types.js";
import { licenseStatus, trialLicense, type SaasLicense } from "../src/modules/saas/saas-policy.js";

Object.assign(process.env, {
  NODE_ENV: "development", WEB_URL: "http://localhost:5173",
  MONGODB_URI: "mongodb://127.0.0.1:27017/saas_test_mock_only",
  JWT_ACCESS_SECRET: "saas-isolation-test-access-key-only", JWT_REFRESH_SECRET: "saas-isolation-test-refresh-key-only",
  JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h", AGENT_CONTRACT_ALERT_SCHEDULER: "false",
});
mongoose.set("bufferCommands", false);
const { app } = await import("../src/app.js");
const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
const { UserModel } = await import("../src/modules/users/user.model.js");
const { AuthSessionModel } = await import("../src/modules/auth/auth-session.model.js");
const { issueAuthTokens } = await import("../src/modules/auth/auth.tokens.js");
const { SaasPlanModel, SaasBillingModel, SaasEventModel } = await import("../src/modules/saas/saas.models.js");
const { StorageExtensionOrderModel, SaasPaymentReferenceModel } = await import("../src/modules/saas/saas-storage-extensions.model.js");
const { SaasPaymentSimulationModel } = await import("../src/modules/saas/saas-payment-simulation.js");
const { calculateSubscription } = await import("../src/modules/saas/saas-pricing.js");
const { SaasCommercialSettingsModel } = await import("../src/modules/saas/saas-commercial-settings.js");
const { SaasPlatformSettingsModel } = await import("../src/modules/saas/saas-platform-settings.model.js");
const { resourceUsageMonitor, modelInventory } = await import("../src/modules/saas/saas-resource-usage.service.js");
const { RESOURCE_LIMITS } = await import("../src/modules/saas/saas-resource-usage.policy.js");
const { SaasOperatingCostModel } = await import("../src/modules/saas/saas-finance-costs.js");
const { withLicensedSeat } = await import("../src/modules/saas/saas-seats.js");
const oid = (value: string) => new Types.ObjectId(value.repeat(24));
function query<T>(value: T) {
  return { select: () => query(value), lean: () => query(value), sort: () => query(value), limit: () => query(value),
    skip: () => query(value), session: () => query(value), exec: async () => value,
    then: <R>(resolve: (result: T) => R) => Promise.resolve(value).then(resolve) };
}

test("SaaS HTTP: tenant isolation, restricted owner, declaration does not renew, confirmation once, expired recovery, seat limit", async t => {
  const a = { _id: oid("1"), id: String(oid("1")), slug: "owner", name: "Owner", status: "ACTIVE", saasInternal: true };
  const b = { _id: oid("2"), id: String(oid("2")), slug: "customer", name: "Customer", status: "ACTIVE",
    saasLicense: trialLicense(30, 1, new Date("2024-01-01T00:00:00Z")), saasRevision: 0, save: async () => {} };
  const internal = { _id: oid("e"), slug: "saas-proprietaire", name: "Internal owner workspace", status: "ACTIVE", saasInternal: true };
  const adminA = { _id: oid("3"), tenantId: a._id, role: "TENANT_ADMIN" as const, isActive: true, fullName: "Owner admin" };
  const adminB = { _id: oid("4"), tenantId: b._id, role: "TENANT_ADMIN" as const, isActive: true, fullName: "Customer admin" };
  const agentB = { _id: oid("5"), tenantId: b._id, role: "AGENT" as const, isActive: true, fullName: "Customer agent" };
  const accounts = [adminA, adminB, agentB];
  const sessions = accounts.map((account, index) => ({ _id: oid(String(6 + index)), tenantId: account.tenantId, userId: account._id }));
  const oldOperators = process.env.SAAS_OPERATOR_ACCOUNTS;
  const oldSelfService = process.env.SAAS_ENABLE_SELF_SERVICE;
  // The shared payment-reference registry covers both subscriptions and storage.
  const reservedReferences = new Set<string>();
  let extensionPaymentUsed = false;
  t.mock.method(StorageExtensionOrderModel, "exists", () => query(extensionPaymentUsed ? { _id: oid("e") } : null));
  t.mock.method(SaasPaymentReferenceModel, "create", async (rows: { _id: string; kind: string }[]) => {
    for (const row of rows) {
      assert.equal(row.kind, "SUBSCRIPTION");
      if (reservedReferences.has(row._id)) throw Object.assign(new Error("duplicate reference"), { code: 11000 });
      reservedReferences.add(row._id);
    }
    return rows;
  });
  process.env.SAAS_OPERATOR_ACCOUNTS = `${a._id}:${adminA._id}`;
  process.env.SAAS_ENABLE_SELF_SERVICE = "true";
  t.after(() => { if (oldOperators === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = oldOperators; });
  t.after(() => { if (oldSelfService === undefined) delete process.env.SAAS_ENABLE_SELF_SERVICE; else process.env.SAAS_ENABLE_SELF_SERVICE = oldSelfService; });
  let rulesRow: { annualRebateBps: number; firstRebateBps: number; promotionBps: number; revision: number } | null = null;
  let platformRow: { revision: number; overrides: { billing: { issuer: string; taxId: string; address: string; paymentInstructions: string } } } | null = null;
  t.mock.method(SaasCommercialSettingsModel, "findById", () => query(rulesRow));
  t.mock.method(SaasPlatformSettingsModel, "findById", () => query(platformRow));
  t.mock.method(SaasCommercialSettingsModel, "findOneAndUpdate", (filter: { revision: number }, update: { $set: Omit<NonNullable<typeof rulesRow>, "revision"> }) => {
    assert.equal(filter.revision, rulesRow?.revision ?? 0);
    rulesRow = { ...update.$set, revision: filter.revision + 1 }; return query(rulesRow);
  });
  t.mock.method(TenantModel, "findOne", (filter: Record<string, unknown>) => query([a, b, internal].find(item => String(item._id) === String(filter._id)) ?? null));
  t.mock.method(TenantModel, "findById", (value: string) => query(String(value) === String(internal._id) ? internal : String(value) === b.id ? b : null));
  t.mock.method(UserModel, "findOne", (filter: Record<string, unknown>) => query(accounts.find(item => String(item._id) === String(filter._id) && String(item.tenantId) === String(filter.tenantId)) ?? null));
  let usedSeats = 1;
  t.mock.method(UserModel, "countDocuments", (filter: Record<string, unknown>) => { assert.equal(filter.isActive, true); return query(usedSeats); });
  t.mock.method(AuthSessionModel, "exists", async (filter: Record<string, unknown>) => sessions.find(item => String(item._id) === String(filter._id) && String(item.tenantId) === String(filter.tenantId) && String(item.userId) === String(filter.userId)) ?? null);
  const planRows: Record<string, unknown>[] = [];
  t.mock.method(SaasPlanModel, "find", () => query(planRows));
  t.mock.method(SaasPlanModel, "create", async (items: Record<string, unknown>[]) => {
    const row = { ...items[0], _id: oid("b"), id: String(oid("b")) }; planRows.push(row); return [row];
  });
  t.mock.method(SaasPlanModel, "findByIdAndUpdate", (id: string, update: { $set: Record<string, unknown> }) => {
    const plan = planRows.find(row => String(row._id) === id);
    return query(plan ? Object.assign(plan, update.$set) : null);
  });
  t.mock.method(TenantModel, "aggregate", (pipeline: unknown[]) => {
    assert.ok(JSON.stringify(pipeline[0]).includes(String(a._id)));
    if (JSON.stringify(pipeline).includes('"$lookup"')) {
      assert.ok(JSON.stringify(pipeline).includes('"status":"PENDING"'));
      return query([{ items: [{ ...b, legalName: "Customer" }], total: [{ count: 1 }] }]);
    }
    return query([{ _id: "EXPIRED", count: 1 }]);
  });
  t.mock.method(UserModel, "aggregate", () => query([{ _id: b._id, count: 1 }]));
  t.mock.method(TenantModel, "distinct", () => query([a._id, internal._id]));
  t.mock.method(TenantModel, "countDocuments", () => query(2));
  t.mock.method(SaasOperatingCostModel, "aggregate", (pipeline: unknown[]) => {
    assert.ok(JSON.stringify(pipeline[0]).includes('"status":"RECORDED"'));
    return query([{ months: [], offers: [], categories: [] }]);
  });
  t.mock.method(SaasBillingModel, "aggregate", (pipeline: unknown[]) => {
    assert.ok(JSON.stringify(pipeline[0]).includes(String(a._id)));
    const stages = JSON.stringify(pipeline);
    if (stages.includes('"fiscalKnown"') || stages.includes('"agedCount"')) {
      assert.ok(JSON.stringify(pipeline[0]).includes(String(internal._id)));
      if (stages.includes('"$replaceRoot"')) return query([{ _id: "c", name: "Essentiel", contracts: 1, knownContracts: 1, rawMonthlyHtGnf: 194000 }]);
      if (stages.includes('"$toString"')) return query([{ items: [{ name: b.name, reference: "RH-TEST", status: "PAID", amountGnf: 500000 }], total: [{ count: 1 }] }]);
      if (stages.includes('"$facet"')) return query([{ months: [{ _id: 1, count: 1, amountGnf: 500000, htGnf: 0, vatGnf: 0, unallocatedGnf: 500000, unallocatedCount: 1 }], offers: [] }]);
      return query([{ _id: "PENDING", count: 1, amountGnf: 500000, agedCount: 0, agedAmountGnf: 0 }]);
    }
    if (JSON.stringify(pipeline).includes('"$month"')) {
      return query([{ _id: 1, amount: 200000 }, { _id: 2, amount: 300000 }]);
    }
    return query([{ _id: "DECLARED", count: 1, amount: 500000 }, { _id: "PAID", count: 1, amount: 1000000 }]);
  });
  t.mock.method(mongoose.connection, "transaction", async (callback: (session: ClientSession) => Promise<unknown>) => callback({} as ClientSession));
  const row = {
    _id: oid("9"), tenantId: b._id, reference: "RH-TEST", planId: String(oid("a")), planName: "Essentiel",
    months: 1, amountGnf: 500000, maxUsers: 1, status: "PENDING", open: true, revision: 0,
    paymentMethod: undefined as string | undefined, paymentProvider: undefined as string | undefined,
    paymentReference: undefined as string | undefined, paymentPayerPhone: undefined as string | undefined, paymentDate: undefined as Date | undefined,
    paymentKey: undefined as string | undefined, periodStart: undefined as Date | undefined, periodEnd: undefined as Date | undefined,
    paidAt: undefined as Date | undefined, archivedAt: undefined as Date | undefined, cancelledAt: undefined as Date | undefined,
    licenseBeforePayment: undefined as SaasLicense | null | undefined,
    save: async () => {},
  };
  let newerPaid = false;
  t.mock.method(SaasBillingModel, "find", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), b.id);
    return query(filter.archivedAt && typeof filter.archivedAt === "object" ? (row.archivedAt ? [row] : []) : row.archivedAt ? [] : [row]);
  });
  t.mock.method(SaasBillingModel, "findOne", (filter: Record<string, unknown>) => {
    if (filter.tenantId !== undefined && String(filter.tenantId) !== b.id) return query(null);
    if (filter.status === "PAID" && filter.tenantId && filter._id === undefined) {
      return query(newerPaid ? { ...row, _id: oid("d") } : row.status === "PAID" ? row : null);
    }
    return query(String(filter._id) === String(row._id) ? row : null);
  });
  t.mock.method(SaasBillingModel, "findById", (value: string) => query(value === String(row._id) ? row : null));
  let openPayment = false;
  t.mock.method(SaasBillingModel, "exists", (filter: Record<string, unknown>) => query(filter.open && openPayment ? { _id: row._id } : null));
  t.mock.method(SaasPlanModel, "findOne", (filter: Record<string, unknown>) => query([
    { _id: oid("c"), name: "Essentiel", monthlyPriceGnf: 200000, maxUsers: 8, active: true },
    { _id: oid("a"), name: "Petite équipe", monthlyPriceGnf: 100000, maxUsers: 1, active: true },
  ].find(plan => String(plan._id) === String(filter._id)) ?? null));
  const issued: Record<string, unknown>[] = [];
  t.mock.method(SaasBillingModel, "create", async (items: Record<string, unknown>[]) => { issued.push(...items); return items; });
  const events: Record<string, unknown>[] = [];
  t.mock.method(SaasEventModel, "create", async (items: Record<string, unknown>[]) => { events.push(...items); return items; });
  function contractEvents(filter: Record<string, unknown>) {
    assert.equal(String(filter.tenantId), b.id);
    const actions = (filter.action as { $in?: string[] } | undefined)?.$in;
    return actions ? events.filter(event => actions.includes(String(event.action))).map((event, index) => ({ ...event, _id: String(index + 1), createdAt: new Date() })) : [];
  }
  t.mock.method(SaasEventModel, "find", (filter: Record<string, unknown>) => query(contractEvents(filter)));
  t.mock.method(SaasEventModel, "findOne", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), b.id);
    const event = events.filter(item => item.action === filter.action).at(-1);
    return query(event ? { ...event, createdAt: new Date() } : null);
  });
  t.mock.method(SaasEventModel, "countDocuments", (filter: Record<string, unknown>) => query(contractEvents(filter).length));
  const simulations: Record<string, unknown>[] = [];
  const matchingSimulations = (filter: Record<string, unknown>) => simulations.filter(sim => String(sim.tenantId) === String(filter.tenantId) &&
    (filter._id === undefined || String(sim._id) === String(filter._id)) &&
    (filter.revision === undefined || sim.revision === filter.revision) &&
    (filter.archivedAt === undefined || Boolean(sim.archivedAt) === Boolean(filter.archivedAt)));
  t.mock.method(SaasPaymentSimulationModel, "create", async (input: Record<string, unknown>) => {
    const sim = { ...input, createdAt: new Date(), updatedAt: new Date() }; simulations.push(sim); return sim;
  });
  t.mock.method(SaasPaymentSimulationModel, "find", (filter: Record<string, unknown>) => query(matchingSimulations(filter)));
  t.mock.method(SaasPaymentSimulationModel, "countDocuments", (filter: Record<string, unknown>) => query(matchingSimulations(filter).length));
  t.mock.method(SaasPaymentSimulationModel, "findOne", (filter: Record<string, unknown>) => query(matchingSimulations(filter)[0] ?? null));
  t.mock.method(SaasPaymentSimulationModel, "findOneAndUpdate", (filter: Record<string, unknown>, update: { $set: Record<string, unknown>; $unset?: Record<string, unknown>; $inc: { revision: number }; $push: { history: { $each: unknown[] } } }) => {
    const sim = matchingSimulations(filter)[0];
    if (!sim) return query(null);
    Object.assign(sim, update.$set); if (update.$unset?.archivedAt) delete sim.archivedAt;
    sim.revision = Number(sim.revision) + update.$inc.revision;
    (sim.history as unknown[]).push(...update.$push.history.$each);
    return query(sim);
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const headersFor = (account: typeof accounts[number], slug: string) => ({
    Authorization: `Bearer ${issueAuthTokens({ userId: String(account._id), tenantId: String(account.tenantId), sessionId: String(sessions[accounts.indexOf(account)]!._id), role: account.role }).accessToken}`,
    "x-tenant-slug": slug, Origin: "http://localhost:5173", "Content-Type": "application/json",
  });
  const get = (path: string, account: typeof accounts[number], slug = "owner") => fetch(base + path, { headers: headersFor(account, slug) });
  const post = (path: string, account: typeof accounts[number], body: unknown) => fetch(base + path, { method: "POST", headers: headersFor(account, "owner"), body: JSON.stringify(body) });
  const patch = (path: string, account: typeof accounts[number], body: unknown) => fetch(base + path, { method: "PATCH", headers: headersFor(account, "owner"), body: JSON.stringify(body) });
  let response = await get("/saas/platform/plans", adminB);
  assert.equal(response.status, 403); await response.text();
  response = await get("/saas/platform/plans", adminA, "customer");
  assert.equal(response.status, 200); await response.text();
  const newPlan = { name: "Essentiel", monthlyPriceGnf: 200000, maxUsers: 8, description: "Test", active: false };
  response = await post("/saas/platform/plans", adminB, newPlan);
  assert.equal(response.status, 403); await response.text();
  response = await post("/saas/platform/plans", adminA, newPlan);
  assert.equal(response.status, 201);
  const planId = (await response.json()).data.id;
  response = await patch(`/saas/platform/plans/${planId}`, adminB, { maxUsers: 10 });
  assert.equal(response.status, 403); await response.text();
  response = await patch(`/saas/platform/plans/${planId}`, adminA, { maxUsers: 10, monthlyPriceGnf: 250000 });
  assert.equal(response.status, 200);
  const updatedPlan = (await response.json()).data;
  assert.equal(updatedPlan.maxUsers, 10); assert.equal(updatedPlan.monthlyPriceGnf, 250000);
  assert.equal(updatedPlan.description, "Test"); assert.equal(updatedPlan.active, false);
  response = await get("/saas/me", adminA);
  assert.equal(response.status, 200); assert.equal((await response.json()).data.owner, true);
  response = await get("/saas/platform/overview", adminB);
  assert.equal(response.status, 403); await response.text();
  response = await get("/saas/platform/finance", adminB);
  assert.equal(response.status, 403); await response.text();
  response = await get("/saas/platform/finance/ledger", agentB);
  assert.equal(response.status, 403); await response.text();
  response = await get("/saas/platform/finance?year=9998", adminA);
  assert.equal(response.status, 400); await response.text();
  response = await get("/saas/platform/finance", adminA);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  const finance = (await response.json()).data;
  assert.equal(finance.totals.unallocatedGnf, 500000);
  assert.equal(finance.recurring.mrrHtGnf, 194000);
  assert.equal(finance.renewalsDue, 2);
  response = await get("/saas/platform/finance/ledger?scope=paid&q=RH-TEST", adminA);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.items[0].reference, "RH-TEST");
  response = await get("/saas/platform/overview", adminA);
  assert.equal(response.status, 200);
  const overview = (await response.json()).data;
  assert.equal(overview.total, 1); assert.equal(overview.counts.EXPIRED, 1);
  assert.equal(overview.declaredCount, 1); assert.equal(overview.openAmountGnf, 500000); assert.equal(overview.confirmedMonthGnf, 1000000);
  assert.equal(overview.confirmedYearGnf, 500000); assert.equal(overview.months.length, 12);
  response = await get("/saas/platform/clients?followup=pending", adminA);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.items[0].id, b.id);
  response = await get("/saas/platform/clients?followup=pending", adminB);
  assert.equal(response.status, 403); await response.text();
  response = await post(`/saas/platform/clients/${b._id}/invoices`, adminA, { planId: String(oid("c")), months: 3, discountGnf: 600000, discountReason: "Test" });
  assert.equal(response.status, 409); await response.text(); assert.equal(issued.length, 0);
  response = await post(`/saas/platform/clients/${b._id}/invoices`, adminA, { planId: String(oid("c")), months: 3, discountGnf: 100000, discountReason: "Accord commercial" });
  assert.equal(response.status, 201); await response.text();
  assert.equal(issued[0]!.grossAmountGnf, 600000); assert.equal(issued[0]!.amountGnf, 575840);
  assert.equal(issued[0]!.discountGnf, 112000);
  assert.equal(issued[0]!.netHtGnf, 488000); assert.equal(issued[0]!.vatGnf, 87840);
  const originalIssuer = issued[0]!.receiptIssuer;
  platformRow = { revision: 1, overrides: { billing: { issuer: "Émetteur de recette fictif", taxId: "TEST-NIF", address: "Adresse fictive", paymentInstructions: "Instructions fictives" } } };
  response = await get("/saas/platform/commercial-policy", adminB);
  assert.equal(response.status, 403); await response.text();
  response = await get("/saas/platform/commercial-policy", adminA);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.annualRebateBps, 100);
  response = await get("/saas/subscription-options", adminB);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.firstEligible, true);
  response = await post("/saas/subscription", adminB, { planId: String(oid("c")), months: 12, expectedTotalGnf: 1 });
  assert.equal(response.status, 409); await response.text();
  response = await post("/saas/subscription", adminB, { planId: String(oid("c")), months: 12, expectedTotalGnf: 2747040, discountGnf: 1000 });
  assert.equal(response.status, 400); await response.text();
  response = await post("/saas/subscription", adminB, { planId: String(oid("c")), months: 12, expectedTotalGnf: 2747040 });
  assert.equal(response.status, 201); await response.text();
  assert.equal(issued[1]!.amountGnf, 2747040); assert.equal(issued[1]!.firstRebateBps, 200); assert.equal(issued[1]!.annualRebateBps, 100);
  assert.equal(issued[1]!.receiptIssuer, platformRow.overrides.billing.issuer);
  assert.equal(issued[1]!.receiptIssuerTaxId, "TEST-NIF");
  assert.equal(issued[0]!.receiptIssuer, originalIssuer);
  response = await patch("/saas/platform/commercial-policy", adminB, { revision: 0, rules: { annualRebateBps: 100, firstRebateBps: 200, promotionBps: 500 } });
  assert.equal(response.status, 403); await response.text();
  // Operating costs and platform-wide journal exports are never accessible to a client admin.
  response = await get("/saas/platform/finance/costs?year=2026", adminB);
  assert.equal(response.status, 403); await response.text();
  response = await get("/saas/platform/finance/ledger/export?year=2026", adminB);
  assert.equal(response.status, 403); await response.text();
  response = await get("/saas/platform/finance/costs/export?year=2026", adminB);
  assert.equal(response.status, 403); await response.text();
  response = await post("/saas/platform/finance/costs", adminB, { label: "Charge fictive" });
  assert.equal(response.status, 403); await response.text();
  for (const path of ["/saas/platform/strategy", "/saas/platform/strategy/risks", "/saas/platform/strategy/settings", "/saas/platform/supervision", "/saas/platform/supervision/companies", "/saas/platform/supervision/backups", "/saas/platform/supervision/incidents", "/saas/platform/supervision/journal", "/saas/platform/maintenance", "/saas/platform/maintenance/targets", "/saas/platform/maintenance/tickets"]) {
    response = await get(path, adminB, "customer"); assert.equal(response.status, 403); await response.text();
    response = await get(path, agentB, "customer"); assert.equal(response.status, 403); await response.text();
  }
  for (const token of [adminB, agentB]) {
    response = await post("/saas/platform/maintenance", token, {});
    assert.equal(response.status, 403); await response.text();
    response = await post("/saas/platform/maintenance/000000000000000000000001/transition", token, {});
    assert.equal(response.status, 403); await response.text();
  }
  response = await patch("/saas/platform/strategy/settings", adminB, {});
  assert.equal(response.status, 403); await response.text();
  // Even a delegated platform operator outside the internal owner workspace cannot access the strategy.
  const originalOperators = process.env.SAAS_OPERATOR_ACCOUNTS;
  const resourcesPath = "/saas/platform/supervision/resources";
  const profitabilityPath = "/saas/platform/supervision/profitability";
  response = await get(profitabilityPath, adminB, "customer"); assert.equal(response.status, 403); await response.text();
  response = await get(profitabilityPath, agentB, "customer"); assert.equal(response.status, 403); await response.text();
  response = await get(profitabilityPath + "?tenantId=forged", adminA); assert.equal(response.status, 400); await response.text();
  response = await patch(profitabilityPath + "/settings", adminA, {revision:0, hostingGnf:-1}); assert.equal(response.status, 400); await response.text();
  const storagePath = "/saas/platform/storage";
  response = await get(storagePath + "/companies", adminB, "customer"); assert.equal(response.status, 403); await response.text();
  response = await get(storagePath + "/quotas/plans", agentB, "customer"); assert.equal(response.status, 403); await response.text();
  response = await get(storagePath + `/companies/${b._id}/files?tenantId=${a._id}`, adminA); assert.equal(response.status, 400); await response.text();
  response = await patch(storagePath + `/quotas/TENANT/${b._id}`, adminA, { revision: 0, mongoMiB: -1, cloudMiB: 10 }); assert.equal(response.status, 400); await response.text();
  response = await post(storagePath + `/companies/${b._id}/files/${"a".repeat(64)}/delete`, adminA, { reason: "" }); assert.equal(response.status, 400); await response.text();
  assert.ok(modelInventory().length <= RESOURCE_LIMITS.collections);
  assert.ok(modelInventory().some(source => source.collection === UserModel.collection.name && source.owner === "$tenantId"));
  let refreshCalls = 0;
  t.mock.method(resourceUsageMonitor, "refresh", () => { refreshCalls++; return true; });
  response = await get(resourcesPath, adminB, "customer"); assert.equal(response.status, 403); await response.text();
  response = await get(resourcesPath, agentB, "customer"); assert.equal(response.status, 403); await response.text();
  response = await get(resourcesPath + "?tenantId=forged", adminA); assert.equal(response.status, 400); await response.text();
  response = await get(resourcesPath, adminA); assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal((await response.json()).data.mongo.total, null);
  response = await post(resourcesPath + "/refresh", adminA, { tenantId: String(b._id) }); assert.equal(response.status, 400); await response.text();
  response = await post(resourcesPath + "/refresh", adminA, {}); assert.equal(response.status, 202); await response.text();
  assert.equal(refreshCalls, 1);
  try {
    process.env.SAAS_OPERATOR_ACCOUNTS = `${a._id}:${adminA._id},${b._id}:${adminB._id}`;
    response = await get(profitabilityPath, adminB, "customer"); assert.equal(response.status, 403); await response.text();
    response = await patch(profitabilityPath + "/settings", adminB, {}); assert.equal(response.status, 403); await response.text();
    response = await get("/saas/platform/strategy", adminB, "customer"); assert.equal(response.status, 403); await response.text(); response = await get("/saas/platform/supervision", adminB, "customer"); assert.equal(response.status, 403); await response.text();
    response = await get(resourcesPath, adminB, "customer"); assert.equal(response.status, 403); await response.text();
    response = await fetch(base + resourcesPath + "/refresh", { method: "POST", headers: headersFor(adminB, "customer"), body: "{}" }); assert.equal(response.status, 403); await response.text();
    response = await get(storagePath + `/companies/${b._id}/files`, adminB, "customer"); assert.equal(response.status, 403); await response.text();
    response = await fetch(base + storagePath + `/companies/${b._id}/files/${"a".repeat(64)}/delete`, { method: "POST", headers: headersFor(adminB, "customer"), body: JSON.stringify({reason:"Test de refus", confirmation:"SUPPRIMER"}) }); assert.equal(response.status, 403); await response.text();
    assert.equal(refreshCalls, 1);
  } finally { process.env.SAAS_OPERATOR_ACCOUNTS = originalOperators; }
  response = await patch("/saas/platform/commercial-policy", adminA, { revision: 0, rules: { annualRebateBps: 100, firstRebateBps: 200, promotionBps: 500 } });
  assert.equal(response.status, 200); assert.equal((await response.json()).data.revision, 1);
  assert.equal(issued[1]!.amountGnf, 2747040);
  response = await patch("/saas/platform/commercial-policy", adminA, { revision: 0, rules: { annualRebateBps: 100, firstRebateBps: 200, promotionBps: 0 } });
  assert.equal(response.status, 409); await response.text();
  response = await get(`/saas/platform/clients/${internal._id}`, adminA);
  assert.equal(response.status, 403); await response.text();
  response = await post(`/saas/platform/clients/${internal._id}/license`, adminA, { action: "trial", days: 30, maxUsers: 10 });
  assert.equal(response.status, 403); await response.text();
  const expiredTrial = b.saasLicense;
  b.saasLicense = trialLicense(0, 1, new Date("2024-01-01T00:00:00Z"));
  response = await get("/saas/me", adminB);
  assert.equal(response.status, 200);
  const awaiting = (await response.json()).data.license;
  assert.equal(awaiting.awaitingSubscription, true);
  assert.equal(awaiting.canStartTrial, true);
  assert.equal(awaiting.blocked, true);
  assert.equal(awaiting.reminder, null);
  const trialRequest = { action: "trial", days: 30, maxUsers: 10 };
  response = await post(`/saas/platform/clients/${b._id}/license`, adminB, trialRequest);
  assert.equal(response.status, 403); await response.text();
  response = await post(`/saas/platform/clients/${b._id}/license`, adminA, trialRequest);
  assert.equal(response.status, 200); await response.text();
  assert.equal(licenseStatus(b.saasLicense), "TRIAL");
  response = await post(`/saas/platform/clients/${b._id}/license`, adminA, trialRequest);
  assert.equal(response.status, 409); await response.text();
  b.saasLicense = expiredTrial;
  response = await post(`/saas/platform/clients/${b._id}/license`, adminA, trialRequest);
  assert.equal(response.status, 409); await response.text();
  response = await get("/organisation", adminB);
  assert.equal(response.status, 402); assert.equal((await response.json()).error.code, "SAAS_LICENSE_REQUIRED");
  response = await get("/saas/me", adminB);
  assert.equal(response.status, 200); assert.equal((await response.json()).data.license.status, "EXPIRED");
  response = await get("/saas/invoices", adminB);
  assert.equal(response.status, 200); assert.equal((await response.json()).data[0].reference, "RH-TEST");
  response = await get("/saas/invoices", agentB);
  assert.equal(response.status, 403); await response.text();
  response = await get(`/saas/invoices/${row._id}/receipt`, adminB);
  assert.equal(response.status, 409); await response.text();
  response = await get(`/saas/invoices/${row._id}/document`, adminB);
  assert.equal(response.status, 200); assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  response = await get(`/saas/invoices/${row._id}/document`, adminA);
  assert.equal(response.status, 404); await response.text();
  response = await get(`/saas/invoices/${row._id}/receipt`, adminA);
  assert.equal(response.status, 404); await response.text();
  const declaration = { revision: 0, method: "MOBILE_MONEY", provider: "Test provider", reference: "TEST-2026", amountGnf: 500000, paymentDate: "2026-01-01" };
  response = await post(`/saas/invoices/${row._id}/declare`, adminA, declaration);
  assert.equal(response.status, 404); await response.text();
  response = await post(`/saas/invoices/${row._id}/declare`, adminB, { ...declaration, amountGnf: 1 });
  assert.equal(response.status, 409); await response.text();
  response = await post(`/saas/invoices/${row._id}/declare`, adminB, { ...declaration, method: "CASH" });
  assert.equal(response.status, 400); await response.text();
  assert.equal(row.status, "PENDING");
  const phoneDeclaration = { revision: 0, method: "MOBILE_MONEY", payerPhone: "+224 621 000 001", amountGnf: 500000 };
  response = await post(`/saas/invoices/${row._id}/declare`, adminA, phoneDeclaration);
  assert.equal(response.status, 404); await response.text();
  response = await post(`/saas/invoices/${row._id}/declare`, adminB, { ...phoneDeclaration, payerPhone: "6210000019" });
  assert.equal(response.status, 400); await response.text();
  response = await post(`/saas/invoices/${row._id}/declare`, adminB, { ...phoneDeclaration, pin: "1234" });
  assert.equal(response.status, 400); await response.text();
  response = await post(`/saas/invoices/${row._id}/declare`, adminB, phoneDeclaration);
  assert.equal(response.status, 200); await response.text();
  assert.equal(row.status, "DECLARED");
  assert.equal(row.paymentPayerPhone, "621000001");
  assert.equal(row.paymentProvider, "Orange Money");
  assert.equal(row.paymentReference, undefined);
  assert.equal(row.paymentDate, undefined);
  assert.equal(licenseStatus(b.saasLicense), "EXPIRED");
  response = await get("/saas/invoices", adminB);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data[0].paymentPayerPhone, "621000001");
  response = await get(`/saas/platform/clients/${b.id}`, adminA);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.invoices[0].paymentPayerPhone, "621000001");
  const confirmation = { revision: 1, reference: "OM-TEST-2026", paymentDate: "2026-01-01" };
  response = await post(`/saas/platform/invoices/${row._id}/confirm`, adminB, confirmation);
  assert.equal(response.status, 403); await response.text();
  response = await post(`/saas/platform/invoices/${row._id}/confirm`, adminA, { revision: 1 });
  assert.equal(response.status, 409); await response.text();
  response = await post(`/saas/platform/invoices/${row._id}/confirm`, adminA, { ...confirmation, reference: "+224 621 000 001" });
  assert.equal(response.status, 409); await response.text();
  const paymentExists = t.mock.method(SaasBillingModel, "exists", (filter: Record<string, unknown>) => query(filter.paymentKey ? { _id: oid("a") } : null));
  response = await post(`/saas/platform/invoices/${row._id}/confirm`, adminA, confirmation);
  assert.equal(response.status, 409); await response.text();
  assert.equal(row.status, "DECLARED");
  paymentExists.mock.restore();
  extensionPaymentUsed = true;
  response = await post(`/saas/platform/invoices/${row._id}/confirm`, adminA, confirmation);
  assert.equal(response.status, 409); await response.text();
  assert.equal(row.status, "DECLARED");
  extensionPaymentUsed = false;
  response = await post(`/saas/platform/invoices/${row._id}/confirm`, adminA, confirmation);
  assert.equal(response.status, 200); await response.text();
  assert.equal(row.paymentReference, "OM-TEST-2026");
  assert.equal(row.status, "PAID");
  assert.equal(licenseStatus(b.saasLicense), "ACTIVE");
  response = await get("/saas/subscription-options", adminB);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.firstEligible, false);
  response = await get(`/saas/invoices/${row._id}/receipt`, adminB);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  response = await get(`/saas/platform/invoices/${row._id}/receipt`, adminB);
  assert.equal(response.status, 403); await response.text();
  response = await get(`/saas/platform/invoices/${row._id}/receipt`, adminA);
  assert.equal(response.status, 200); await response.arrayBuffer();
  const expiry = new Date(b.saasLicense.endsAt).getTime();
  response = await post(`/saas/platform/invoices/${row._id}/confirm`, adminA, { revision: 1 });
  assert.equal(response.status, 409); await response.text();
  assert.equal(new Date(b.saasLicense.endsAt).getTime(), expiry);
  t.mock.method(TenantModel, "findOneAndUpdate", () => query(b));
  let operationCalled = false;
  await assert.rejects(withLicensedSeat(b as unknown as TenantDocument, true, null, async () => { operationCalled = true; }),
    (error: unknown) => (error as { code?: string }).code === "SAAS_SEAT_LIMIT");
  assert.equal(operationCalled, false);

  // A mid-term plan change is a distinct owner-only, audited adjustment.
  const changePath = `/saas/platform/clients/${b.id}/plan-change`;
  const target = { planId: String(oid("c")), expectedPlanName: "Essentiel", expectedMaxUsers: 8, expectedMonthlyPriceGnf: 200000,
    reason: "Accord commercial", confirmWithoutBilling: true, revision: b.saasRevision };
  const beforeInvoice = JSON.stringify(row);
  const beforeLicense = { ...b.saasLicense };
  const beforeIssuedCount = issued.length;
  response = await post(`/saas/platform/clients/${b.id}/invoices`, adminA, { planId: target.planId, months: 1 });
  assert.equal(response.status, 409); await response.text();
  response = await post("/saas/subscription", adminB, { planId: target.planId, months: 1, expectedTotalGnf: 236000 });
  assert.equal(response.status, 409); await response.text();
  for (const account of [adminB, agentB]) {
    response = await post(changePath, account, target); assert.equal(response.status, 403); await response.text();
  }
  try {
    process.env.SAAS_OPERATOR_ACCOUNTS = `${a._id}:${adminA._id},${b._id}:${adminB._id}`;
    response = await post(`/saas/platform/clients/${internal._id}/plan-change`, adminB, target);
    assert.equal(response.status, 403); await response.text();
  } finally { process.env.SAAS_OPERATOR_ACCOUNTS = originalOperators; }
  response = await post(`/saas/platform/clients/${a._id}/plan-change`, adminA, target);
  assert.equal(response.status, 403); await response.text();
  response = await post(`/saas/platform/clients/${internal._id}/plan-change`, adminA, target);
  assert.equal(response.status, 403); await response.text();
  response = await post(changePath, adminA, { ...target, confirmWithoutBilling: false });
  assert.equal(response.status, 400); await response.text();
  response = await post(changePath, adminA, { ...target, reason: "  " });
  assert.equal(response.status, 400); await response.text();
  response = await post(changePath, adminA, { ...target, revision: target.revision + 1 });
  assert.equal(response.status, 409); await response.text();
  response = await post(changePath, adminA, { ...target, expectedMonthlyPriceGnf: 1 });
  assert.equal(response.status, 409); await response.text();
  response = await post(changePath, adminA, { ...target, planId: String(oid("f")) });
  assert.equal(response.status, 409); await response.text();
  openPayment = true;
  response = await post(changePath, adminA, target); assert.equal(response.status, 409); await response.text();
  openPayment = false;
  usedSeats = 9;
  response = await post(changePath, adminA, target); assert.equal(response.status, 409); await response.text();
  usedSeats = 1;
  assert.deepEqual(b.saasLicense, beforeLicense);
  assert.equal(events.filter(event => event.action === "LICENSE_PLAN_CHANGED").length, 0);

  response = await post(changePath, adminA, target);
  assert.equal(response.status, 200); await response.text();
  assert.equal(b.saasLicense.planId, target.planId);
  assert.equal(b.saasLicense.maxUsers, 8);
  assert.equal(b.saasLicense.startsAt.getTime(), beforeLicense.startsAt.getTime());
  assert.equal(b.saasLicense.endsAt.getTime(), expiry);
  assert.equal(b.saasLicense.graceDays, beforeLicense.graceDays);
  assert.equal(b.saasLicense.suspended, beforeLicense.suspended);
  assert.equal(b.saasRevision, target.revision + 1);
  assert.equal(JSON.stringify(row), beforeInvoice);
  assert.equal(issued.length, beforeIssuedCount);
  const adjustment = events.filter(event => event.action === "LICENSE_PLAN_CHANGED");
  assert.equal(adjustment.length, 1);
  assert.equal(adjustment[0]!.tenantId, b.id);
  assert.equal(adjustment[0]!.actorUserId, String(adminA._id));
  assert.deepEqual((adjustment[0]!.details as Record<string, unknown>).previous, { planId: beforeLicense.planId, planName: beforeLicense.planName, maxUsers: 1 });
  response = await post(changePath, adminA, { ...target, revision: b.saasRevision });
  assert.equal(response.status, 409); await response.text();
  response = await get("/saas/me", adminB);
  assert.equal(response.status, 200);
  const updatedLicense = (await response.json()).data.license;
  assert.equal(updatedLicense.planId, target.planId);
  assert.equal(updatedLicense.maxUsers, 8);

  // Downgrades do not disable active accounts, and changing a suspended
  // licence never lifts the suspension.
  const downgrade = { ...target, planId: String(oid("a")), expectedPlanName: "Petite équipe", expectedMaxUsers: 1, expectedMonthlyPriceGnf: 100000, revision: b.saasRevision };
  usedSeats = 2;
  response = await post(changePath, adminA, downgrade); assert.equal(response.status, 409); await response.text();
  assert.equal(b.saasLicense.maxUsers, 8);
  usedSeats = 1;
  b.saasLicense.suspended = true;
  response = await post(changePath, adminA, downgrade); assert.equal(response.status, 200); await response.text();
  assert.equal(b.saasLicense.maxUsers, 1);
  assert.equal(b.saasLicense.suspended, true);
  assert.equal(b.saasLicense.endsAt.getTime(), expiry);
  response = await post(changePath, adminA, { ...target, revision: b.saasRevision });
  assert.equal(response.status, 200); await response.text();
  assert.equal(b.saasLicense.suspended, true);
  response = await post(`/saas/platform/clients/${b.id}/license`, adminA, { action: "resume", reason: "Reactivation validée" });
  assert.equal(response.status, 200); await response.text();
  assert.equal(b.saasLicense.suspended, false);
  const paidLicense = b.saasLicense;
  b.saasLicense = trialLicense(30, 10);
  response = await post(changePath, adminA, { ...target, revision: b.saasRevision });
  assert.equal(response.status, 409); await response.text();
  b.saasLicense = paidLicense;
  response = await post(`/saas/platform/clients/${b.id}/invoices`, adminA, { planId: target.planId, months: 1 });
  assert.equal(response.status, 201); await response.text();
  assert.equal(issued.at(-1)!.planId, target.planId);
  assert.equal(issued.at(-1)!.grossAmountGnf, 200000);

  // VIP is explicit, owner-only, quota-limited and independent from payments.
  const vipPath = `/saas/platform/clients/${b.id}/vip`;
  const grant = { action: "grant", revision: b.saasRevision, maxUsers: 10, reason: "Partenariat", confirmWithoutBilling: true };
  const vipInvoiceCount = issued.length;
  const preservedInvoice = JSON.stringify(row);
  for (const account of [adminB, agentB]) {
    response = await post(vipPath, account, grant); assert.equal(response.status, 403); await response.text();
  }
  response = await post(`/saas/platform/clients/${a._id}/vip`, adminA, grant); assert.equal(response.status, 403); await response.text();
  response = await post(vipPath, adminA, { ...grant, confirmWithoutBilling: false }); assert.equal(response.status, 400); await response.text();
  response = await post(vipPath, adminA, { ...grant, revision: grant.revision - 1 }); assert.equal(response.status, 409); await response.text();
  openPayment = true;
  response = await post(vipPath, adminA, grant); assert.equal(response.status, 409); await response.text();
  openPayment = false;
  usedSeats = 11;
  response = await post(vipPath, adminA, grant); assert.equal(response.status, 409); await response.text();
  usedSeats = 1;
  response = await post(vipPath, adminA, grant); assert.equal(response.status, 200); await response.text();
  assert.equal(licenseStatus(b.saasLicense), "VIP");
  assert.equal(b.saasLicense.endsAt, null);
  assert.equal(b.saasLicense.maxUsers, 10);
  assert.equal(issued.length, vipInvoiceCount);
  assert.equal(JSON.stringify(row), preservedInvoice);
  response = await get("/saas/me", adminB); assert.equal(response.status, 200);
  const vipAccount = (await response.json()).data;
  assert.equal(vipAccount.license.kind, "VIP"); assert.equal(vipAccount.license.blocked, false);
  assert.equal(vipAccount.license.endsAt, null); assert.equal(vipAccount.selfService, false); assert.equal(vipAccount.license.reminder, null);
  response = await get("/saas/subscription-options", adminB); assert.equal(response.status, 403); await response.text();
  response = await post("/saas/subscription", adminB, { planId: target.planId, months: 1, expectedTotalGnf: 236000 }); assert.equal(response.status, 403); await response.text();
  response = await post(`/saas/platform/clients/${b.id}/invoices`, adminA, { planId: target.planId, months: 1 }); assert.equal(response.status, 409); await response.text();
  response = await post(`/saas/platform/clients/${b.id}/license`, adminA, { action: "suspend", reason: "Test" }); assert.equal(response.status, 409); await response.text();
  const capacity = { action: "capacity", revision: b.saasRevision, maxUsers: 5, reason: "Ajustement du quota" };
  usedSeats = 6;
  response = await post(vipPath, adminA, capacity); assert.equal(response.status, 409); await response.text();
  usedSeats = 1;
  response = await post(vipPath, adminA, capacity); assert.equal(response.status, 200); await response.text();
  assert.equal(b.saasLicense.maxUsers, 5);
  const pause = { action: "pause", revision: b.saasRevision, reason: "Pause administrative" };
  response = await post(vipPath, adminB, pause); assert.equal(response.status, 403); await response.text();
  response = await post(vipPath, adminA, pause); assert.equal(response.status, 200); await response.text();
  assert.equal(licenseStatus(b.saasLicense), "SUSPENDED");
  response = await get("/organisation", adminB); assert.equal(response.status, 402); await response.text();
  response = await get("/saas/me", adminB); assert.equal(response.status, 200);
  const pausedAccount = (await response.json()).data;
  assert.equal(pausedAccount.license.kind, "VIP"); assert.equal(pausedAccount.license.blocked, true);
  await assert.rejects(withLicensedSeat(b as unknown as TenantDocument, true, null, async () => true),
    (error: unknown) => (error as { code?: string }).code === "SAAS_LICENSE_REQUIRED");
  response = await post(vipPath, adminA, { action: "resume", revision: b.saasRevision, reason: "Fin de pause" }); assert.equal(response.status, 200); await response.text();
  assert.equal(licenseStatus(b.saasLicense), "VIP"); assert.equal(b.saasLicense.maxUsers, 5); assert.equal(b.saasLicense.endsAt, null);
  assert.equal(await withLicensedSeat(b as unknown as TenantDocument, true, null, async () => true), true);
  assert.equal(JSON.stringify(row), preservedInvoice); assert.equal(issued.length, vipInvoiceCount);
  assert.deepEqual(events.filter(event => String(event.action).startsWith("VIP_")).map(event => event.action), ["VIP_GRANT", "VIP_CAPACITY", "VIP_PAUSE", "VIP_RESUME"]);

  // An owner may end VIP without issuing an invoice. The earlier confirmed
  // term includes the manual plan adjustment and its original expiry.
  const vipPreviewPath = `/saas/platform/clients/${b.id}/vip-exit-preview`;
  const endVip = { action: "end", revision: b.saasRevision, reason: "Fin du partenariat", confirmWithoutBilling: true };
  response = await get(vipPreviewPath, adminB); assert.equal(response.status, 403); await response.text();
  response = await post(vipPath, adminB, endVip); assert.equal(response.status, 403); await response.text();
  response = await post(vipPath, adminA, { ...endVip, confirmWithoutBilling: false }); assert.equal(response.status, 400); await response.text();
  response = await post(vipPath, adminA, { ...endVip, revision: endVip.revision - 1 }); assert.equal(response.status, 409); await response.text();
  response = await get(vipPreviewPath, adminA); assert.equal(response.status, 200);
  const vipPreview = (await response.json()).data;
  assert.equal(vipPreview.mode, "PREVIOUS_LICENSE"); assert.equal(vipPreview.license.planId, paidLicense.planId);
  assert.equal(vipPreview.license.endsAt, paidLicense.endsAt.toISOString()); assert.equal(vipPreview.capacityConflict, false);
  openPayment = true;
  response = await post(vipPath, adminA, endVip); assert.equal(response.status, 409); await response.text();
  openPayment = false; usedSeats = 9;
  response = await get(vipPreviewPath, adminA); assert.equal(response.status, 200); assert.equal((await response.json()).data.capacityConflict, true);
  response = await post(vipPath, adminA, endVip); assert.equal(response.status, 409); await response.text();
  usedSeats = 1;
  response = await post(vipPath, adminA, endVip); assert.equal(response.status, 200); await response.text();
  assert.deepEqual(b.saasLicense, paidLicense); assert.equal(JSON.stringify(row), preservedInvoice); assert.equal(issued.length, vipInvoiceCount);
  response = await post(vipPath, adminA, { ...endVip, revision: b.saasRevision }); assert.equal(response.status, 409); await response.text();
  response = await post(vipPath, adminA, { ...grant, maxUsers: 5, revision: b.saasRevision }); assert.equal(response.status, 200); await response.text();

  // Test reversals are owner-only, explicit, revision-checked and reversible
  // in the list only. An archive never changes the accounting or licence.
  const paymentPath = `/saas/platform/invoices/${row._id}`;
  const archivePath = `/saas/platform/clients/${b.id}/archived-invoices`;
  const reversal = { revision: row.revision, reason: "Simulation de paiement", confirmNoRealPayment: true };
  const archiveReason = { revision: row.revision, reason: "Nettoyage des tests" };
  assert.equal(row.status, "PAID"); assert.equal(row.licenseBeforePayment?.kind, "TRIAL");
  for (const account of [adminB, agentB]) {
    response = await post(`${paymentPath}/void-test`, account, reversal); assert.equal(response.status, 403); await response.text();
    response = await post(`${paymentPath}/archive`, account, archiveReason); assert.equal(response.status, 403); await response.text();
    response = await get(archivePath, account); assert.equal(response.status, 403); await response.text();
  }
  response = await post(`${paymentPath}/archive`, adminA, archiveReason); assert.equal(response.status, 409); await response.text();
  response = await post(`${paymentPath}/void-test`, adminA, { ...reversal, confirmNoRealPayment: false }); assert.equal(response.status, 400); await response.text();
  response = await post(`${paymentPath}/void-test`, adminA, { ...reversal, revision: reversal.revision - 1 }); assert.equal(response.status, 409); await response.text();
  openPayment = true;
  response = await post(`${paymentPath}/void-test`, adminA, reversal); assert.equal(response.status, 409); await response.text();
  openPayment = false; newerPaid = true;
  response = await post(`${paymentPath}/void-test`, adminA, reversal); assert.equal(response.status, 409); await response.text();
  newerPaid = false;
  assert.equal(JSON.stringify(row), preservedInvoice);
  const vipBefore = JSON.stringify(b.saasLicense), savedPaymentKey = row.paymentKey;
  response = await post(`${paymentPath}/void-test`, adminA, reversal); assert.equal(response.status, 200); await response.text();
  assert.equal(row.status, "CANCELLED"); assert.ok(row.cancelledAt instanceof Date); assert.equal(row.open, false);
  assert.equal(row.paymentKey, savedPaymentKey); assert.ok(savedPaymentKey); assert.equal(JSON.stringify(b.saasLicense), vipBefore);
  response = await post(`${paymentPath}/void-test`, adminA, { ...reversal, revision: row.revision }); assert.equal(response.status, 409); await response.text();
  response = await get(`/saas/platform/invoices/${row._id}/receipt`, adminA); assert.equal(response.status, 409); await response.text();
  response = await post(`${paymentPath}/archive`, adminA, { ...archiveReason, revision: row.revision }); assert.equal(response.status, 200); await response.text();
  assert.ok(row.archivedAt instanceof Date); assert.equal(row.status, "CANCELLED");
  response = await get(`/saas/platform/clients/${b.id}`, adminA); assert.equal(response.status, 200); assert.deepEqual((await response.json()).data.invoices, []);
  response = await get("/saas/invoices", adminB); assert.equal(response.status, 200); assert.deepEqual((await response.json()).data, []);
  response = await get(archivePath, adminA); assert.equal(response.status, 200); assert.equal((await response.json()).data[0].status, "CANCELLED");
  response = await post(`${paymentPath}/restore`, adminB, { ...archiveReason, revision: row.revision }); assert.equal(response.status, 403); await response.text();
  response = await post(`${paymentPath}/restore`, adminA, { ...archiveReason, revision: row.revision }); assert.equal(response.status, 200); await response.text();
  assert.equal(row.archivedAt, undefined); assert.equal(row.status, "CANCELLED"); assert.equal(row.paymentKey, savedPaymentKey);
  response = await get(archivePath, adminA); assert.equal(response.status, 200); assert.deepEqual((await response.json()).data, []);
  response = await get("/saas/invoices", adminB); assert.equal(response.status, 200); assert.equal((await response.json()).data[0].status, "CANCELLED");
  assert.equal(JSON.stringify(b.saasLicense), vipBefore);
  assert.deepEqual(events.filter(event => ["PAYMENT_TEST_VOIDED", "BILLING_ARCHIVED", "BILLING_RESTORED"].includes(String(event.action))).map(event => event.action), ["PAYMENT_TEST_VOIDED", "BILLING_ARCHIVED", "BILLING_RESTORED"]);

  // Once the earlier test has been voided, even its grant snapshot cannot
  // restore paid access. Exit the paused VIP into a blocked, non-trial licence.
  response = await post(vipPath, adminA, { action: "pause", revision: b.saasRevision, reason: "Pause avant clôture" }); assert.equal(response.status, 200); await response.text();
  response = await get(vipPreviewPath, adminA); assert.equal(response.status, 200);
  const cancelledPreview = (await response.json()).data;
  assert.equal(cancelledPreview.mode, "SUBSCRIPTION_REQUIRED"); assert.equal(cancelledPreview.license.blocked, true); assert.equal(cancelledPreview.license.canStartTrial, false);
  response = await post(vipPath, adminA, { ...endVip, revision: b.saasRevision }); assert.equal(response.status, 200); await response.text();
  assert.equal(licenseStatus(b.saasLicense), "SUSPENDED"); assert.equal(b.saasLicense.trialConsumed, true);
  assert.equal(issued.length, vipInvoiceCount); assert.equal(row.status, "CANCELLED");
  response = await get("/saas/me", adminB); assert.equal(response.status, 200);
  const exitedAccount = (await response.json()).data;
  assert.equal(exitedAccount.license.awaitingSubscription, true); assert.equal(exitedAccount.license.canStartTrial, false); assert.equal(exitedAccount.license.blocked, true);

  // Simulate a second invoice in this isolated fixture, this time with a
  // time-limited licence. Verify the actual HTTP route restores the snapshot.
  row._id = oid("d"); row.reference = "RH-TEST-SECOND"; row.status = "DECLARED"; row.open = true;
  row.revision = 1; row.paymentKey = undefined; row.cancelledAt = undefined; row.maxUsers = 8;
  const originalTrial = trialLicense(30, 1);
  b.saasLicense = originalTrial;
  const secondPath = `/saas/platform/invoices/${row._id}`;
  response = await post(`${secondPath}/confirm`, adminA, { ...confirmation, reference: "OM-TEST-SECOND" });
  assert.equal(response.status, 200); await response.text();
  assert.equal(licenseStatus(b.saasLicense), "ACTIVE"); assert.equal(b.saasLicense.maxUsers, 8);
  const secondReversal = { ...reversal, revision: row.revision };
  usedSeats = 2;
  response = await post(`${secondPath}/void-test`, adminA, secondReversal); assert.equal(response.status, 409); await response.text();
  usedSeats = 1;
  const originalPaid = b.saasLicense;
  b.saasLicense = { ...originalPaid, maxUsers: 20 };
  response = await post(`${secondPath}/void-test`, adminA, secondReversal); assert.equal(response.status, 409); await response.text();
  assert.equal(row.status, "PAID"); assert.equal(b.saasLicense.maxUsers, 20);
  b.saasLicense = originalPaid;
  const revisionBeforeUndo = b.saasRevision;
  response = await post(`${secondPath}/void-test`, adminA, secondReversal); assert.equal(response.status, 200); await response.text();
  assert.deepEqual(b.saasLicense, originalTrial); assert.equal(b.saasRevision, revisionBeforeUndo + 1);
  assert.equal(row.status, "CANCELLED");
  const lastReversal = events.filter(event => event.action === "PAYMENT_TEST_VOIDED").at(-1);
  assert.equal((lastReversal?.details as Record<string, unknown>).rollbackMode, "SNAPSHOT");

  // Explicit simulations are separate from the historical-payment reversal
  // flow: they do not issue a real invoice or update the tenant/ledger at all.
  const simulationPath = `/saas/platform/clients/${b.id}/payment-simulations`;
  response = await get("/saas/platform/commercial-policy", adminA); assert.equal(response.status, 200);
  const policy = (await response.json()).data;
  const expected = calculateSubscription(200000, 12, policy, true)!;
  const simulationInput = { planId: String(oid("c")), months: 12, method: "MOBILE_MONEY", firstSubscription: true, expectedTotalGnf: expected.amountGnf };
  const beforeSimulation = { license: JSON.stringify(b.saasLicense), revision: b.saasRevision, invoices: JSON.stringify(row), issued: issued.length, events: events.length };
  for (const account of [adminB, agentB]) {
    response = await get(simulationPath, account); assert.equal(response.status, 403); await response.text();
    response = await post(simulationPath, account, simulationInput); assert.equal(response.status, 403); await response.text();
  }
  response = await post(`/saas/platform/clients/${a._id}/payment-simulations`, adminA, simulationInput); assert.equal(response.status, 403); await response.text();
  response = await post(simulationPath, adminA, { ...simulationInput, expectedTotalGnf: 1 }); assert.equal(response.status, 409); await response.text();
  response = await post(simulationPath, adminA, { ...simulationInput, paymentReference: "REAL-TRANSACTION" }); assert.equal(response.status, 400); await response.text();
  response = await post(simulationPath, adminA, simulationInput); assert.equal(response.status, 201);
  let sim = (await response.json()).data;
  assert.match(sim.reference, /^TEST-/); assert.equal(sim.amounts.amountGnf, expected.amountGnf); assert.equal(sim.status, "PENDING");
  const simPath = `${simulationPath}/${sim.id}`;
  response = await post(simPath, adminB, { action: "declare", revision: 0 }); assert.equal(response.status, 403); await response.text();
  response = await post(simPath, adminA, { action: "confirm", revision: 0 }); assert.equal(response.status, 409); await response.text();
  for (const action of ["declare", "reject", "declare", "confirm", "cancel", "archive", "restore"]) {
    response = await post(simPath, adminA, { action, revision: sim.revision }); assert.equal(response.status, 200); sim = (await response.json()).data;
    response = await post(simPath, adminA, { action, revision: sim.revision - 1 }); assert.equal(response.status, 409); await response.text();
    if (action === "archive") {
      response = await get(simulationPath, adminA); assert.equal(response.status, 200); assert.equal((await response.json()).data.total, 0);
      response = await get(`${simulationPath}?archived=1`, adminA); assert.equal(response.status, 200); assert.equal((await response.json()).data.items[0].id, sim.id);
    }
    if (action === "confirm") {
      assert.equal(sim.status, "PAID");
      response = await get(`/saas/platform/invoices/${sim.id}/receipt`, adminA); assert.equal(response.status, 404); await response.text();
      response = await get("/saas/invoices", adminB); assert.equal(response.status, 200); assert.ok((await response.json()).data.every((invoice: { id: string }) => invoice.id !== sim.id));
    }
  }
  assert.equal(sim.status, "CANCELLED"); assert.equal(sim.history.length, 8);
  assert.deepEqual({ license: JSON.stringify(b.saasLicense), revision: b.saasRevision, invoices: JSON.stringify(row), issued: issued.length, events: events.length }, beforeSimulation);
  const historyPath = `/saas/platform/clients/${b.id}/contract-history`;
  response = await get(historyPath, adminB); assert.equal(response.status, 403); await response.text();
  response = await get(historyPath, adminA); assert.equal(response.status, 200);
  const history = (await response.json()).data;
  assert.ok(history.items.some((event: { action: string }) => event.action === "LICENSE_PLAN_CHANGED"));
  assert.ok(history.items.some((event: { action: string; details: Record<string, unknown> }) => event.action === "PAYMENT_CONFIRMED" && event.details.planName === row.planName));
});
