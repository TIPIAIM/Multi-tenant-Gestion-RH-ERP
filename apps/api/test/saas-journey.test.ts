import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import mongoose, { Types, type ClientSession } from "mongoose";
import { addCalendarMonths, isAwaitingSubscription, licenseStatus } from "../src/modules/saas/saas-policy.js";

Object.assign(process.env, {
  NODE_ENV: "development", WEB_URL: "http://localhost:5173",
  MONGODB_URI: "mongodb://127.0.0.1:27017/saas_journey_mock_only",
  JWT_ACCESS_SECRET: "journey-test-only-access-key-fictional", JWT_REFRESH_SECRET: "journey-test-only-refresh-key-fictional",
  JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h", BCRYPT_SALT_ROUNDS: "4",
  AGENT_CONTRACT_ALERT_SCHEDULER: "false",
});
mongoose.set("bufferCommands", false);
// Import after the test-only environment is configured. Never connect to MongoDB.
const { app } = await import("../src/app.js");
const { AppError } = await import("../src/core/errors/app-error.js");
const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
const { TenantRegistrationAuditModel } = await import("../src/modules/tenants/tenant-registration.model.js");
const { UserModel } = await import("../src/modules/users/user.model.js");
const { UserAdminActivityModel } = await import("../src/modules/users/user-admin-activity.model.js");
const { AgentModel } = await import("../src/modules/agents/agent.model.js");
const { AuthSessionModel } = await import("../src/modules/auth/auth-session.model.js");
const { authCookieNames, issueAuthTokens } = await import("../src/modules/auth/auth.tokens.js");
const { SaasBillingModel, SaasPlanModel, SaasEventModel } = await import("../src/modules/saas/saas.models.js");
const { SaasCommercialSettingsModel } = await import("../src/modules/saas/saas-commercial-settings.js");
const { SaasPlatformSettingsModel } = await import("../src/modules/saas/saas-platform-settings.model.js");
const { SaasSupportTicketModel, SaasSupportMessageModel } = await import("../src/modules/saas/saas-crm.models.js");
const { withLicensedSeat } = await import("../src/modules/saas/saas-seats.js");

type Row = Record<string, any>; // Deliberately small, test-only model doubles.
const oid = (ch: string) => new Types.ObjectId(ch.repeat(24));
function clone(value: any): any {
  if (value instanceof Date) return new Date(value);
  if (value instanceof Types.ObjectId) return new Types.ObjectId(value);
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  return value;
}
function equal(actual: any, expected: any) {
  if (expected === null) return actual == null;
  if (actual instanceof Types.ObjectId || expected instanceof Types.ObjectId) return String(actual) === String(expected);
  if (actual instanceof Date && expected instanceof Date) return actual.getTime() === expected.getTime();
  return actual === expected;
}
function matches(row: Row, filter: Row) {
  return Object.entries(filter).every(([key, value]) => {
    const actual = row[key];
    if (key === "$or") return (value as Row[]).some(part => matches(row, part));
    if (value && typeof value === "object" && !(value instanceof Types.ObjectId) && !(value instanceof Date)) {
      if ("$nin" in value) return !value.$nin.some((item: any) => equal(actual, item));
      if ("$in" in value) return value.$in.some((item: any) => equal(actual, item));
      if ("$ne" in value) return !equal(actual, value.$ne);
      if ("$gt" in value) return actual > value.$gt;
      if ("$exists" in value) return (actual !== undefined) === value.$exists;
      throw new Error("Unexpected fixture query operator: " + key);
    }
    return equal(actual, value);
  });
}
function record(data: Row) {
  const row: Row = { _id: new Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...clone(data) };
  row.id = String(row._id);
  if (typeof row.tenantId === "string") row.tenantId = new Types.ObjectId(row.tenantId);
  Object.defineProperties(row, {
    save: { value: async () => row, enumerable: false },
    toObject: { value: () => clone(row), enumerable: false },
  });
  return row;
}
function query<T>(run: () => T) {
  const q = {
    select: () => q, populate: () => q, lean: () => q, session: () => q, sort: () => q, skip: () => q, limit: () => q,
    exec: async () => run(), then: <R>(resolve: (value: T) => R, reject?: (error: unknown) => R) => Promise.resolve().then(run).then(resolve, reject),
  };
  return q;
}
function applyUpdate(row: Row, update: Row) {
  Object.assign(row, update.$set ?? {});
  for (const [key, value] of Object.entries(update.$inc ?? {})) row[key] = (row[key] ?? 0) + Number(value);
  return row;
}

test("SaaS full HTTP journey: registration, controlled trial, first payment, renewal, seat capacity, support, suspension and two-tenant isolation", async t => {
  const tenants: Row[] = [], users: Row[] = [], registrationAudits: Row[] = [], sessions: Row[] = [], invoices: Row[] = [], events: Row[] = [], tickets: Row[] = [], messages: Row[] = [], userActivities: Row[] = [];
  const collections = [tenants, users, registrationAudits, sessions, invoices, events, tickets, messages, userActivities];
  const ownerTenant = record({ _id: oid("1"), slug: "recette-owner", name: "Propriétaire fictif", legalName: "Propriétaire fictif", status: "ACTIVE", saasInternal: true, branding: {} });
  const ownerUser = record({ _id: oid("2"), tenantId: ownerTenant._id, role: "TENANT_ADMIN", isActive: true, mustChangePassword: false, fullName: "Opérateur fictif", email: "owner@example.invalid" });
  const ownerSession = record({ _id: oid("3"), tenantId: ownerTenant._id, userId: ownerUser._id, revokedAt: null, expiresAt: new Date(Date.now() + 3600000) });
  tenants.push(ownerTenant); users.push(ownerUser); sessions.push(ownerSession);
  const originalOperators = process.env.SAAS_OPERATOR_ACCOUNTS;
  const originalSelf = process.env.SAAS_ENABLE_SELF_SERVICE;
  const originalTrials = process.env.SAAS_ENABLE_NEW_TRIALS;
  t.after(() => {
    for (const [key, value] of [["SAAS_OPERATOR_ACCOUNTS", originalOperators], ["SAAS_ENABLE_SELF_SERVICE", originalSelf], ["SAAS_ENABLE_NEW_TRIALS", originalTrials]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  process.env.SAAS_OPERATOR_ACCOUNTS = String(ownerTenant._id) + ":" + String(ownerUser._id);
  process.env.SAAS_ENABLE_SELF_SERVICE = "false";
  process.env.SAAS_ENABLE_NEW_TRIALS = "false";
  let activeTransaction: ClientSession | undefined;
  let rolledBack = 0;
  t.mock.method(mongoose.connection, "transaction", async (callback: (session: ClientSession) => Promise<unknown>) => {
    assert.equal(activeTransaction, undefined, "fixture uses sequential transactions");
    const snapshots = collections.map(rows => rows.map(row => ({ row, data: clone(row) })));
    const session = {} as ClientSession;
    activeTransaction = session;
    try { return await callback(session); }
    catch (error) {
      rolledBack++;
      collections.forEach((rows, index) => {
        const saved = snapshots[index]!;
        for (const { row, data } of saved) {
          for (const key of Object.keys(row)) delete row[key];
          Object.assign(row, data);
        }
        rows.splice(0, rows.length, ...saved.map(item => item.row));
      });
      throw error;
    } finally { activeTransaction = undefined; }
  });
  function mockRecords(model: any, rows: Row[], transactionalCreate = false) {
    t.mock.method(model, "findOne", (filter: Row) => query(() => rows.find(row => matches(row, filter)) ?? null));
    t.mock.method(model, "findById", (id: string | Types.ObjectId) => query(() => rows.find(row => equal(row._id, id)) ?? null));
    t.mock.method(model, "exists", (filter: Row) => query(() => rows.find(row => matches(row, filter)) ?? null));
    t.mock.method(model, "find", (filter: Row = {}) => query(() => rows.filter(row => matches(row, filter))));
    t.mock.method(model, "countDocuments", (filter: Row = {}) => query(() => rows.filter(row => matches(row, filter)).length));
    t.mock.method(model, "findOneAndUpdate", (filter: Row, update: Row) => query(() => {
      const row = rows.find(item => matches(item, filter));
      return row ? applyUpdate(row, update) : null;
    }));
    t.mock.method(model, "create", async (data: Row | Row[], options?: { session?: ClientSession }) => {
      if (transactionalCreate && Array.isArray(data)) assert.ok(options?.session && options.session === activeTransaction);
      const created = (Array.isArray(data) ? data : [data]).map(record);
      rows.push(...created);
      return Array.isArray(data) ? created : created[0];
    });
  }
  mockRecords(TenantModel, tenants, true);
  mockRecords(UserModel, users, true);
  mockRecords(AuthSessionModel, sessions);
  mockRecords(SaasBillingModel, invoices, true);
  mockRecords(SaasEventModel, events, true);
  mockRecords(SaasSupportTicketModel, tickets, true);
  mockRecords(SaasSupportMessageModel, messages, true);
  mockRecords(UserAdminActivityModel, userActivities);
  t.mock.method(TenantModel, "distinct", () => query(() => tenants.filter(row => row.saasInternal).map(row => row._id)));
  t.mock.method(AgentModel, "find", () => query(() => []));
  t.mock.method(AuthSessionModel, "updateMany", (filter: Row, update: Row) => query(() => {
    const selected = sessions.filter(row => matches(row, filter)); selected.forEach(row => applyUpdate(row, update));
    return { modifiedCount: selected.length };
  }));
  let failRegistrationAudit = false;
  t.mock.method(TenantRegistrationAuditModel, "create", async (data: Row[], options: { session: ClientSession }) => {
    assert.ok(options.session && options.session === activeTransaction);
    if (failRegistrationAudit) throw new AppError("Fictional registration write interruption", 503, "TEST_REGISTRATION_INTERRUPTED");
    const inserted = data.map(record); registrationAudits.push(...inserted); return inserted;
  });
  const essential = record({ _id: oid("a"), name: "Essentiel", description: "Offre fictive", monthlyPriceGnf: 200000, maxUsers: 8, active: true });
  const professional = record({ _id: oid("b"), name: "Professionnel", description: "Offre fictive", monthlyPriceGnf: 500000, maxUsers: 20, active: true });
  const plans = [essential, professional];
  t.mock.method(SaasPlanModel, "find", (filter: Row = {}) => query(() => plans.filter(row => matches(row, filter))));
  t.mock.method(SaasPlanModel, "findOne", (filter: Row) => query(() => plans.find(row => matches(row, filter)) ?? null));
  t.mock.method(SaasCommercialSettingsModel, "findById", () => query(() => null));
  t.mock.method(SaasPlatformSettingsModel, "findById", () => query(() => null));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port + "/api/v1";
  const ownerAccess = issueAuthTokens({ userId: ownerUser.id, tenantId: ownerTenant.id, sessionId: ownerSession.id, role: "TENANT_ADMIN" }).accessToken;
  type Credentials = { cookie?: string; bearer?: string; slug?: string };
  const owner: Credentials = { bearer: ownerAccess };
  async function call(method: string, path: string, expectedStatus: number, credential: Credentials = {}, body?: unknown) {
    const headers: Record<string, string> = { Origin: "http://localhost:5173", "Content-Type": "application/json" };
    if (credential.bearer) headers.Authorization = "Bearer " + credential.bearer;
    if (credential.cookie) headers.Cookie = credential.cookie;
    if (credential.slug) headers["x-tenant-slug"] = credential.slug;
    const response = await fetch(base + path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (response.headers.get("content-type")?.includes("application/pdf")) {
      assert.equal(response.status, expectedStatus, method + " " + path);
      const pdf = Buffer.from(await response.arrayBuffer());
      assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
      return { response, data: undefined, error: undefined };
    }
    const raw = await response.text();
    const json = JSON.parse(raw);
    assert.equal(response.status, expectedStatus, method + " " + path + ": " + JSON.stringify(json.error ?? {}));
    return { response, data: json.data, error: json.error };
  }
  const get = (path: string, status: number, creds: Credentials = {}) => call("GET", path, status, creds);
  const post = (path: string, status: number, creds: Credentials = {}, body?: unknown) => call("POST", path, status, creds, body);
  const patch = (path: string, status: number, creds: Credentials, body: unknown) => call("PATCH", path, status, creds, body);
  const password = "RecetteFictive!2026";
  const registration = (slug: string) => ({
    organization: { name: "Société fictive " + slug, legalName: "Société fictive " + slug, slug, saasInternal: true, saasLicense: null },
    administrator: { fullName: "Admin de recette", email: slug + "@example.invalid", password, confirmPassword: password, role: "PLATFORM_OWNER" },
    termsAccepted: true, website: "",
  });
  const cookie = (response: Response) => {
    const value = response.headers.getSetCookie().find(item => item.startsWith(authCookieNames.access + "="));
    assert.ok(value, "registration/login must return the access session cookie");
    assert.match(value, /HttpOnly/i);
    return value.split(";")[0]!;
  };

  process.env.SAAS_OPERATOR_ACCOUNTS = "invalid-owner-setting";
  assert.equal((await post("/tenants/register", 503, {}, registration("misconfigured"))).error.code, "SAAS_REGISTRATION_UNAVAILABLE");
  process.env.SAAS_OPERATOR_ACCOUNTS = ownerTenant.id + ":" + ownerUser.id;
  await post("/tenants/register", 409, {}, registration("saas-proprietaire"));
  assert.equal(tenants.length, 1);
  failRegistrationAudit = true;
  await post("/tenants/register", 503, {}, registration("rolled-back"));
  failRegistrationAudit = false;
  assert.equal(tenants.length, 1); assert.equal(users.length, 1); assert.equal(registrationAudits.length, 0); assert.equal(rolledBack, 1);

  const aReg = await post("/tenants/register", 201, {}, registration("recette-alpha"));
  const a: Credentials = { cookie: cookie(aReg.response), slug: "recette-alpha" };
  const aId = aReg.data.tenant.id, aUser = aReg.data.administrator.id;
  const aTenant = tenants.find(row => row.id === aId)!;
  assert.equal(aReg.data.onboarding.nextStep, "SUBSCRIPTION");
  assert.equal(aReg.data.authentication.authenticated, true);
  assert.equal(aReg.data.administrator.role, "TENANT_ADMIN");
  assert.equal(aTenant.saasInternal, undefined);
  assert.equal(isAwaitingSubscription(aTenant.saasLicense), true);
  assert.ok(!JSON.stringify(aReg.data).includes(password));
  assert.equal(registrationAudits.length, 1);
  await post("/tenants/register", 409, {}, registration("recette-alpha"));
  const aAccount = (await get("/saas/me", 200, a)).data;
  assert.equal(aAccount.license.awaitingSubscription, true); assert.equal(aAccount.selfService, false); assert.equal(aAccount.supportEnabled, true);
  await get("/admin-users/" + aUser, 402, a);
  await post("/saas/subscription", 403, a, { planId: essential.id, months: 12, expectedTotalGnf: 2747040 });
  await post("/saas/platform/clients/" + aId + "/invoices", 201, owner, { planId: essential.id, months: 12, expectedTotalGnf: 2747040 });
  const first = (await get("/saas/invoices", 200, a)).data[0];
  assert.equal(first.amountGnf, 2747040); assert.equal(first.discountGnf, 72000); assert.equal(first.vatGnf, 419040);
  await get("/saas/invoices/" + first.id + "/document", 200, a);
  await get("/saas/invoices/" + first.id + "/receipt", 409, a);
  await post("/saas/platform/clients/" + aId + "/invoices", 409, owner, { planId: essential.id, months: 12 });

  // The second company receives the explicitly enabled trial, never the first company's records.
  process.env.SAAS_ENABLE_SELF_SERVICE = "true";
  process.env.SAAS_ENABLE_NEW_TRIALS = "true";
  const bReg = await post("/tenants/register", 201, {}, registration("recette-beta"));
  const b: Credentials = { cookie: cookie(bReg.response), slug: "recette-beta" };
  const bId = bReg.data.tenant.id, bUser = bReg.data.administrator.id;
  const bTenant = tenants.find(row => row.id === bId)!;
  process.env.SAAS_ENABLE_NEW_TRIALS = "false";
  assert.notEqual(aId, bId);
  assert.equal(licenseStatus(bTenant.saasLicense), "TRIAL"); assert.equal(bTenant.saasLicense.maxUsers, 10);
  assert.equal(registrationAudits.length, 2);
  assert.deepEqual((await get("/saas/invoices", 200, { ...b, slug: "recette-alpha" })).data, []);
  await get("/saas/invoices/" + first.id + "/document", 404, b);
  await get("/saas/platform/clients/" + aId, 403, b);
  await get("/admin-users/" + aUser, 404, b);
  const login = await post("/auth/login", 200, { slug: "recette-alpha" }, { email: "recette-alpha@example.invalid", password });
  a.cookie = cookie(login.response);
  await post("/auth/login", 401, { slug: "recette-beta" }, { email: "recette-alpha@example.invalid", password });

  // A ticket can be opened while the license is blocked, but never read by another company.
  const ticket = (await post("/saas/support/tickets", 201, a, { subject: "Activation de test", category: "SUBSCRIPTION", priority: "NORMAL", body: "Merci de vérifier notre abonnement fictif." })).data;
  await get("/saas/support/tickets/" + ticket.id, 404, b);
  await get("/saas/platform/crm/tickets/" + ticket.id, 200, owner);
  await post("/saas/platform/crm/tickets/" + ticket.id + "/messages", 201, owner, { revision: 0, body: "Votre demande fictive est en cours." });
  await patch("/saas/platform/crm/tickets/" + ticket.id, 200, owner, { revision: 1, status: "RESOLVED", priority: "NORMAL" });
  await post("/saas/support/tickets/" + ticket.id + "/rating", 404, b, { revision: 2, rating: 5 });
  await post("/saas/support/tickets/" + ticket.id + "/rating", 200, a, { revision: 2, rating: 5 });
  await post("/saas/support/tickets/" + ticket.id + "/rating", 409, a, { revision: 3, rating: 4 });
  assert.equal(messages.length, 2);

  const paymentDate = new Date().toISOString().slice(0, 10);
  const declaration = (revision: number, amountGnf: number, reference: string, method = "MOBILE_MONEY") => ({
    revision, amountGnf, reference, method, provider: "Opérateur fictif", paymentDate,
  });
  await post("/saas/invoices/" + first.id + "/declare", 404, b, declaration(0, first.amountGnf, "TEST-PAIEMENT-1"));
  await post("/saas/invoices/" + first.id + "/declare", 409, a, declaration(0, 10, "TEST-PAIEMENT-1"));
  await post("/saas/invoices/" + first.id + "/declare", 200, a, declaration(0, first.amountGnf, "TEST-PAIEMENT-1"));
  assert.equal(licenseStatus(aTenant.saasLicense), "EXPIRED");
  await post("/saas/platform/invoices/" + first.id + "/confirm", 403, a, { revision: 1 });
  await post("/saas/platform/invoices/" + first.id + "/reject", 200, owner, { revision: 1, reason: "Référence à vérifier (recette)" });
  assert.equal(invoices.find(row => row.id === first.id)!.status, "PENDING");
  await post("/saas/invoices/" + first.id + "/declare", 200, a, declaration(2, first.amountGnf, "TEST-PAIEMENT-1"));
  await post("/saas/platform/invoices/" + first.id + "/confirm", 200, owner, { revision: 3 });
  assert.equal(licenseStatus(aTenant.saasLicense), "ACTIVE"); assert.equal(aTenant.saasLicense.maxUsers, 8);
  const firstEnd = new Date(aTenant.saasLicense.endsAt);
  await post("/saas/platform/invoices/" + first.id + "/confirm", 409, owner, { revision: 3 });
  assert.equal(new Date(aTenant.saasLicense.endsAt).getTime(), firstEnd.getTime());
  await get("/saas/invoices/" + first.id + "/receipt", 200, a);
  await get("/saas/invoices/" + first.id + "/receipt", 404, b);
  assert.equal((await get("/saas/subscription-options", 200, a)).data.firstEligible, false);

  // The second tenant cannot reuse the already confirmed payment reference.
  await post("/saas/subscription", 201, b, { planId: professional.id, months: 1, expectedTotalGnf: 578200 });
  const bInvoice = (await get("/saas/invoices", 200, b)).data[0];
  await post("/saas/invoices/" + bInvoice.id + "/declare", 200, b, declaration(0, bInvoice.amountGnf, "test-paiement-1"));
  await post("/saas/platform/invoices/" + bInvoice.id + "/confirm", 409, owner, { revision: 1 });
  assert.equal(licenseStatus(bTenant.saasLicense), "TRIAL");
  await post("/saas/platform/invoices/" + bInvoice.id + "/reject", 200, owner, { revision: 1, reason: "Référence déjà utilisée (recette)" });
  await post("/saas/invoices/" + bInvoice.id + "/declare", 200, b, declaration(2, bInvoice.amountGnf, "VIREMENT-RECETTE-B", "BANK_TRANSFER"));
  await post("/saas/platform/invoices/" + bInvoice.id + "/confirm", 200, owner, { revision: 3 });
  assert.equal(bTenant.saasLicense.maxUsers, 20);
  assert.equal(licenseStatus(bTenant.saasLicense), "ACTIVE");
  await get("/admin-users/" + bUser, 404, a);

  // Fill six fictional seats, then test creation, over-capacity denial and a stale legacy snapshot.
  for (let index = 0; index < 6; index++) users.push(record({ tenantId: aTenant._id, fullName: "Agent fictif " + index, email: "seat-" + index + "@example.invalid", role: "AGENT", isActive: true, mustChangePassword: false }));
  const userInput = (index: number) => ({ fullName: "Agent de recette " + index, email: "agent-" + index + "@example.invalid", role: "AGENT", agentId: null, password, isActive: true });
  await post("/admin-users", 201, a, userInput(8));
  const denied = await post("/admin-users", 409, a, userInput(9));
  assert.equal(denied.error.code, "SAAS_SEAT_LIMIT");
  assert.equal((await get("/saas/me", 200, a)).data.activeUsers, 8);
  let staleOperation = false;
  await assert.rejects(withLicensedSeat({ ...aTenant, saasLicense: undefined } as any, true, null, async () => { staleOperation = true; }),
    (error: unknown) => (error as { code?: string }).code === "SAAS_SEAT_LIMIT");
  assert.equal(staleOperation, false);
  const disabled = users.find(row => row.email === "seat-0@example.invalid")!;
  await patch("/admin-users/" + disabled.id + "/status", 200, a, { isActive: false });
  await post("/admin-users", 201, a, userInput(9));
  await patch("/admin-users/" + disabled.id + "/status", 409, a, { isActive: true });
  assert.equal((await get("/saas/me", 200, a)).data.activeUsers, 8);

  // Early renewal preserves the paid period and applies only the annual rebate.
  await post("/saas/subscription", 409, a, { planId: professional.id, months: 12, expectedTotalGnf: 7009200 });
  await post("/saas/subscription", 201, a, { planId: essential.id, months: 12, expectedTotalGnf: 2803680 });
  const renewal = (await get("/saas/invoices", 200, a)).data.find((row: Row) => row.status === "PENDING");
  assert.ok(renewal);
  assert.equal(renewal.firstRebateBps, 0); assert.equal(renewal.discountGnf, 24000); assert.equal(renewal.vatGnf, 427680);
  await post("/saas/invoices/" + renewal.id + "/declare", 200, a, declaration(0, renewal.amountGnf, "RENOUVELLEMENT-RECETTE", "BANK_TRANSFER"));
  await post("/saas/platform/invoices/" + renewal.id + "/confirm", 200, owner, { revision: 1 });
  assert.equal(new Date(aTenant.saasLicense.endsAt).toISOString(), addCalendarMonths(firstEnd, 12).toISOString());
  assert.equal(invoices.find(row => row.id === renewal.id)!.periodStart.toISOString(), firstEnd.toISOString());

  await post("/saas/platform/clients/" + aId + "/license", 200, owner, { action: "suspend", reason: "Recette de suspension" });
  assert.equal((await get("/saas/me", 200, a)).data.license.status, "SUSPENDED");
  await get("/admin-users/" + aUser, 402, a);
  await get("/saas/support/tickets/" + ticket.id, 200, a);
  await post("/saas/platform/clients/" + aId + "/license", 200, owner, { action: "resume", reason: "Recette de réactivation" });
  assert.equal((await get("/saas/me", 200, a)).data.license.status, "ACTIVE");

  // Simulate time passing only in the fixture (never change a real license).
  bTenant.saasLicense.endsAt = new Date(Date.now() - 8 * 86400000);
  await get("/admin-users/" + bUser, 402, b);
  assert.equal((await get("/saas/me", 200, b)).data.license.status, "EXPIRED");
  assert.equal((await get("/saas/invoices", 200, b)).data.length, 1);
  assert.equal((await get("/saas/invoices", 200, a)).data.length, 2);
  assert.equal(events.filter(row => row.action === "PAYMENT_CONFIRMED").length, 3);
  assert.equal(invoices.filter(row => row.status === "PAID").length, 3);
  assert.equal(tenants.filter(row => !row.saasInternal).length, 2);
});
