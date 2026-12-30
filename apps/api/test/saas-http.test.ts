import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import type { ClientSession } from "mongoose";
import type { TenantDocument } from "../src/modules/tenants/tenant.types.js";
import { licenseStatus, trialLicense } from "../src/modules/saas/saas-policy.js";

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
const { SaasCommercialSettingsModel } = await import("../src/modules/saas/saas-commercial-settings.js");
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
  process.env.SAAS_OPERATOR_ACCOUNTS = `${a._id}:${adminA._id}`;
  process.env.SAAS_ENABLE_SELF_SERVICE = "true";
  t.after(() => { if (oldOperators === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = oldOperators; });
  t.after(() => { if (oldSelfService === undefined) delete process.env.SAAS_ENABLE_SELF_SERVICE; else process.env.SAAS_ENABLE_SELF_SERVICE = oldSelfService; });
  let rulesRow: { annualRebateBps: number; firstRebateBps: number; promotionBps: number; revision: number } | null = null;
  t.mock.method(SaasCommercialSettingsModel, "findById", () => query(rulesRow));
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
    save: async () => {},
  };
  t.mock.method(SaasBillingModel, "find", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), b.id);
    return query([row]);
  });
  t.mock.method(SaasBillingModel, "findOne", (filter: Record<string, unknown>) => query(
    String(filter._id) === String(row._id) && (filter.tenantId === undefined || String(filter.tenantId) === b.id) ? row : null));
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
  t.mock.method(SaasEventModel, "find", (filter: Record<string, unknown>) => { assert.equal(String(filter.tenantId), b.id); return query([]); });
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
  try {
    process.env.SAAS_OPERATOR_ACCOUNTS = `${a._id}:${adminA._id},${b._id}:${adminB._id}`;
    response = await get("/saas/platform/strategy", adminB, "customer"); assert.equal(response.status, 403); await response.text(); response = await get("/saas/platform/supervision", adminB, "customer"); assert.equal(response.status, 403); await response.text();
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
});
