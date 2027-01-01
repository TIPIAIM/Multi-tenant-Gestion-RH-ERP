import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import mongoose, { Types, type ClientSession } from "mongoose";
import bcrypt from "bcryptjs";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";
import { UserModel } from "../src/modules/users/user.model.js";
import { AuthSessionModel } from "../src/modules/auth/auth-session.model.js";
import { SaasEventModel } from "../src/modules/saas/saas.models.js";
import { accessChangeSchema, accessRevisionFilter, accessUsersSchema, assertTenantPlatformAccess, assertUserPlatformAccess } from "../src/modules/saas/saas-access.policy.js";

Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/platform_access_mock_only", JWT_ACCESS_SECRET: "owner-access-test-access-key-only", JWT_REFRESH_SECRET: "owner-access-test-refresh-key-only", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h" });
const { saasAccessRouter } = await import("../src/modules/saas/saas-access.routes.js");
const { requireAuth } = await import("../src/middlewares/auth.middleware.js");
const { tenantContextMiddleware } = await import("../src/middlewares/tenant-context.middleware.js");
const { issueAuthTokens } = await import("../src/modules/auth/auth.tokens.js");
const { loginUserFromCredentials, getAuthenticatedUser, refreshUserSession } = await import("../src/modules/auth/auth.service.js");
const oid = (v: string) => new Types.ObjectId(v.repeat(24));
const ownerId = oid("1"), aId = oid("2"), bId = oid("3"), ownerUser = oid("4"), aUser = oid("5"), bUser = oid("6"), agent = oid("7"), ownerSession = oid("8"), aSession = oid("9"), bSession = oid("a"), agentSession = oid("b"), racedSession = oid("c");
const query = <T,>(value: T) => { const x = { select: () => x, session: () => x, lean: () => x, sort: () => x, skip: () => x, limit: () => x, exec: async () => value }; return x; };

test("owner restrictions are independent from role, billing and RH activity, with strict revision and confirmation", () => {
  assert.equal(accessChangeSchema.safeParse({ blocked: true, revision: 0, reason: "Test", confirm: true }).success, true);
  assert.equal(accessChangeSchema.safeParse({ blocked: true, revision: 0, reason: "Test", confirm: false }).success, false);
  assert.equal(accessChangeSchema.safeParse({ blocked: true, revision: 0, reason: "Test", confirm: true, role: "TENANT_ADMIN" }).success, false);
  assert.equal(accessUsersSchema.safeParse({ tenantId: String(bId) }).success, false);
  assert.deepEqual(accessRevisionFilter(0), { $or: [{ saasAccessRevision: 0 }, { saasAccessRevision: { $exists: false } }] });
  assert.throws(() => assertTenantPlatformAccess({ saasAccessBlocked: true }), { code: "AUTH_PLATFORM_TENANT_BLOCKED" });
  assert.throws(() => assertTenantPlatformAccess({ saasAccessRevision: 2 }, 0), { code: "AUTH_SESSION_REVOKED" });
  assert.throws(() => assertUserPlatformAccess({ saasAccessBlocked: true }), { code: "AUTH_PLATFORM_USER_BLOCKED" });
  assert.doesNotThrow(() => assertTenantPlatformAccess({}, 0));
});

test("HTTP owner blocks company/user, revokes only scoped sessions, cannot reactivate RH account and denies old tokens", async t => {
  const old = process.env.SAAS_OPERATOR_ACCOUNTS; process.env.SAAS_OPERATOR_ACCOUNTS = `${ownerId}:${ownerUser}`;
  t.after(() => { if (old === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = old; });
  const company = (id: Types.ObjectId, slug: string, internal = false) => ({ _id: id, id: String(id), slug, name: slug, status: "ACTIVE", saasInternal: internal, saasAccessBlocked: false, saasAccessRevision: 0, saasLicense: internal ? undefined : { kind: "VIP", planName: "VIP", maxUsers: 8, startsAt: new Date(), endsAt: null, suspended: false, graceDays: 0 } });
  const owner = company(ownerId, "owner", true), a = company(aId, "company-a"), b = company(bId, "company-b");
  const hash = await bcrypt.hash("mock-test-password", 4);
  const user = (id: Types.ObjectId, tenantId: Types.ObjectId, role = "TENANT_ADMIN", isActive = true) => ({ _id: id, id: String(id), tenantId, role, fullName: String(id), email: `${id}@example.test`, passwordHash: hash, isActive, mustChangePassword: false, saasAccessBlocked: false, saasAccessRevision: 0, authVersion: 0 });
  const uOwner = user(ownerUser, ownerId), uA = user(aUser, aId), uB = user(bUser, bId), uAgent = user(agent, aId, "AGENT"), users = [uOwner,uA,uB,uAgent];
  const sessions = [{ _id: ownerSession, tenantId: ownerId, userId: ownerUser, revokedAt: null as Date | null }, { _id: aSession, tenantId: aId, userId: aUser, revokedAt: null as Date | null }, { _id: bSession, tenantId: bId, userId: bUser, revokedAt: null as Date | null }, { _id: agentSession, tenantId: aId, userId: agent, revokedAt: null as Date | null }];
  const tenantRows = [owner,a,b], events: Record<string, unknown>[] = [];
  const matches = (row: { _id: Types.ObjectId; tenantId?: Types.ObjectId }, f: Record<string, unknown>) => (!f._id || String(row._id) === String(f._id)) && (!f.tenantId || String(row.tenantId) === String(f.tenantId));
  t.mock.method(TenantModel, "findOne", (f: Record<string, unknown>) => query(tenantRows.find(row => matches(row, f) && (!f.slug || f.slug === row.slug) && (!f.saasInternal || !row.saasInternal) && (typeof f.status !== "string" || row.status === f.status)) ?? null));
  t.mock.method(UserModel, "findOne", (f: Record<string, unknown>) => query(users.find(row => matches(row, f) && (!f.email || f.email === row.email) && (f.isActive !== true || row.isActive)) ?? null));
  t.mock.method(UserModel, "find", (f: Record<string, unknown>) => query(users.filter(row => matches(row, f) && (!f.email || f.email === row.email) && (f.isActive !== true || row.isActive))));
  t.mock.method(UserModel, "countDocuments", (f: Record<string, unknown>) => query(users.filter(row => matches(row, f)).length));
  t.mock.method(AuthSessionModel, "exists", async (f: Record<string, unknown>) => sessions.find(row => matches(row, f) && String(row.userId) === String(f.userId) && !row.revokedAt) ?? null);
  t.mock.method(AuthSessionModel, "create", () => { throw new Error("Unexpected session created for a blocked account"); });
  t.mock.method(AuthSessionModel, "updateMany", (f: Record<string, unknown>, update: { $set: { revokedAt: Date } }) => {
    assert.ok(f.tenantId); assert.equal(f.revokedAt, null); let modifiedCount = 0;
    for (const row of sessions) if (String(row.tenantId) === String(f.tenantId) && (!f.userId || String(row.userId) === String(f.userId)) && !row.revokedAt) { row.revokedAt = update.$set.revokedAt; modifiedCount++; }
    return query({ modifiedCount });
  });
  t.mock.method(TenantModel, "updateOne", (f: Record<string, unknown>, update: { $set: { saasAccessBlocked: boolean }; $inc: { saasAccessRevision: number } }) => {
    const row = tenantRows.find(item => matches(item, f) && !item.saasInternal); if (!row) return query({ modifiedCount: 0 });
    assert.deepEqual(Object.keys(update.$set), ["saasAccessBlocked"]); Object.assign(row, update.$set); row.saasAccessRevision += update.$inc.saasAccessRevision; return query({ modifiedCount: 1 });
  });
  t.mock.method(UserModel, "updateOne", (f: Record<string, unknown>, update: { $set: { saasAccessBlocked: boolean }; $inc: { saasAccessRevision: number; authVersion: number } }) => {
    assert.ok(f.tenantId); const row = users.find(item => matches(item, f)); if (!row) return query({ modifiedCount: 0 });
    assert.deepEqual(Object.keys(update.$set), ["saasAccessBlocked"]); Object.assign(row, update.$set); row.saasAccessRevision += update.$inc.saasAccessRevision; row.authVersion += update.$inc.authVersion; return query({ modifiedCount: 1 });
  });
  t.mock.method(SaasEventModel, "create", async (rows: Record<string, unknown>[]) => { events.push(...rows); return rows; });
  t.mock.method(mongoose.connection, "transaction", async (callback: (session: ClientSession) => Promise<unknown>) => callback({} as ClientSession));
  const app = express(); app.use(express.json()); app.use("/api/v1/saas/platform/access", requireAuth, tenantContextMiddleware, saasAccessRouter);
  app.get("/api/v1/saas/probe", requireAuth, tenantContextMiddleware, (_req,res) => res.json({ ok: true }));
  app.use((err: { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(err.statusCode ?? 500).json({ code: err.code }));
  const server = app.listen(0,"127.0.0.1"); t.after(() => server.close()); await once(server,"listening"); const address = server.address(); assert.ok(address && typeof address !== "string");
  const makeTokens = (u: typeof uA, session: Types.ObjectId, version = 0) => issueAuthTokens({ userId: u.id, tenantId: String(u.tenantId), sessionId: String(session), role: u.role as "TENANT_ADMIN" | "AGENT", authVersion: u.authVersion, tenantAccessVersion: version });
  const ot = makeTokens(uOwner, ownerSession), at = makeTokens(uA,aSession), bt = makeTokens(uB,bSession), agt = makeTokens(uAgent,agentSession);
  const call = (route: string, token = ot.accessToken, body?: unknown) => fetch(`http://127.0.0.1:${address.port}/api/v1/saas${route}`, { method: body === undefined ? "GET" : "POST", headers: { "authorization": `Bearer ${token}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const path = `/platform/access/${aId}`, change = (blocked: boolean, revision: number) => ({ blocked, revision, reason: "Contrôle propriétaire", confirm: true });
  assert.equal((await call(path,at.accessToken)).status,403);
  assert.equal((await call(`/platform/access/${ownerId}/company`,ot.accessToken,change(true,0))).status,404);
  assert.equal((await call(`${path}/users/${bUser}`,ot.accessToken,change(true,0))).status,404);
  assert.equal((await call(`${path}/company`,ot.accessToken,change(true,0))).status,200);
  assert.equal(a.saasAccessBlocked,true); assert.equal(a.status,"ACTIVE"); assert.equal(a.saasLicense?.kind,"VIP"); assert.equal(a.saasLicense?.suspended,false);
  assert.equal((await call("/probe",at.accessToken)).status,401); assert.equal((await call("/probe",agt.accessToken)).status,401); assert.equal((await call("/probe",bt.accessToken)).status,200);
  await assert.rejects(loginUserFromCredentials({ credentials: { email: uA.email, password: "mock-test-password" }, tenantSlug: a.slug }), { code: "AUTH_PLATFORM_TENANT_BLOCKED" });
  await assert.rejects(refreshUserSession({ tenant: a as never, refreshToken: at.refreshToken }), { code: "AUTH_PLATFORM_TENANT_BLOCKED" });
  assert.equal((await call(`${path}/company`,ot.accessToken,change(false,0))).status,409);
  assert.equal((await call(`${path}/company`,ot.accessToken,change(false,1))).status,200);
  // Simulate a login that was already in progress before the company restriction changed.
  sessions.push({ _id: racedSession, tenantId: aId,userId:aUser,revokedAt:null });
  const oldEpoch = makeTokens(uA,racedSession,0), newEpoch = makeTokens(uA,racedSession,2);
  assert.equal((await call("/probe",oldEpoch.accessToken)).status,401); assert.equal((await call("/probe",newEpoch.accessToken)).status,200);
  assert.equal((await call(`${path}/users/${aUser}`,ot.accessToken,change(true,0))).status,200); assert.equal(uA.isActive,true);
  await assert.rejects(loginUserFromCredentials({ credentials: { email: uA.email, password: "mock-test-password" } }), { code: "AUTH_PLATFORM_USER_BLOCKED" });
  await assert.rejects(getAuthenticatedUser({ tenant:a as never,userId:String(aUser) }), { code: "AUTH_PLATFORM_USER_BLOCKED" });
  assert.equal((await call("/probe",newEpoch.accessToken)).status,401);
  uA.isActive = false; // Tenant's own administrative restriction is independent.
  assert.equal((await call(`${path}/users/${aUser}`,ot.accessToken,change(false,1))).status,200); assert.equal(uA.isActive,false); assert.equal(uA.saasAccessBlocked,false);
  assert.equal(uA.authVersion,2); assert.equal(uB.saasAccessBlocked,false); assert.equal(events.length,4); assert.equal(sessions.find(row => String(row._id) === String(bSession))?.revokedAt,null);
});
