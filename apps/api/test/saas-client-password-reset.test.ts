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
import { clientPasswordResetSchema } from "../src/modules/saas/saas-access.policy.js";
import { createMfaMaterial, sealMfa } from "../src/modules/auth/auth-mfa.policy.js";

Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/password_reset_mock_only", JWT_ACCESS_SECRET: "reset-test-access-key-only-123456", JWT_REFRESH_SECRET: "reset-test-refresh-key-only-123456", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h" });
const { saasAccessRouter } = await import("../src/modules/saas/saas-access.routes.js");
const { requireAuth } = await import("../src/middlewares/auth.middleware.js");
const { tenantContextMiddleware } = await import("../src/middlewares/tenant-context.middleware.js");
const { issueAuthTokens } = await import("../src/modules/auth/auth.tokens.js");
const { errorMiddleware } = await import("../src/middlewares/error.middleware.js");
const oid = () => new Types.ObjectId();
const query = <T,>(value: T) => { const q = { select: () => q, session: () => q, lean: () => q, exec: async () => value }; return q; };

test("owner password reset accepts only verified, explicitly confirmed support requests", () => {
  const body = { password: "mock-only", confirm: true, reason: "Oubli confirmé" };
  assert.ok(clientPasswordResetSchema.safeParse(body).success);
  for (const input of [{ ...body, confirm: false }, { ...body, password: "" }, { ...body, reason: " " }, { ...body, newPassword: "chosen-by-owner" }, { ...body, mustChangePassword: false }]) assert.equal(clientPasswordResetSchema.safeParse(input).success, false);
});

test("owner-only recovery respects tenant and role boundaries, requires MFA and revokes only the affected admin's sessions", async t => {
  const company = (slug: string, saasInternal = false) => { const _id = oid(); return { _id, id: String(_id), name: slug, slug, status: "ACTIVE", saasInternal, saasAccessBlocked: false, saasAccessRevision: 0 }; };
  const ownerTenant = company("owner", true), a = company("client-a"), b = company("client-b"), delegated = company("delegated");
  const tenants = [ownerTenant, a, b, delegated];
  const oldPassword = "fake-original-password", ownerPassword = "fake-owner-password";
  const oldHash = await bcrypt.hash(oldPassword, 4), ownerHash = await bcrypt.hash(ownerPassword, 4);
  const user = (tenantId: Types.ObjectId, role: "TENANT_ADMIN" | "AGENT" = "TENANT_ADMIN") => { const _id = oid(); return { _id, id: String(_id), tenantId, role, fullName: String(_id), email: `${_id}@example.test`, passwordHash: oldHash, isActive: true, mustChangePassword: false, authVersion: 0, saasAccessBlocked: false, authMfa: undefined as undefined | { secret: string; recoveryHashes: string[]; lastCounter: number; enabledAt: Date } }; };
  const owner = user(ownerTenant._id), ownerNoMfa = user(ownerTenant._id), admin = user(a._id), other = user(b._id), agent = user(a._id,"AGENT"), delegate = user(delegated._id);
  const users = [owner, ownerNoMfa, admin, other, agent, delegate];
  const material = createMfaMaterial(); owner.passwordHash = ownerHash; ownerNoMfa.passwordHash = ownerHash;
  const oldMfaKey = process.env.AUTH_MFA_ENCRYPTION_KEY, fakeKey = "ab".repeat(32);
  process.env.AUTH_MFA_ENCRYPTION_KEY = fakeKey;
  t.after(() => { if (oldMfaKey === undefined) delete process.env.AUTH_MFA_ENCRYPTION_KEY; else process.env.AUTH_MFA_ENCRYPTION_KEY = oldMfaKey; });
  owner.authMfa = { secret: sealMfa(material.secret, fakeKey, `totp:${ownerTenant.id}:${owner.id}`), recoveryHashes: material.hashes, lastCounter: 0, enabledAt: new Date() };
  admin.authMfa = { secret: "mock-client-encrypted-secret", recoveryHashes: ["mock-client-hash"], lastCounter: 1, enabledAt: new Date() };
  const targetMfa = structuredClone(admin.authMfa);
  const sessions = users.map(u => ({ _id: oid(), tenantId: u.tenantId, userId: u._id, revokedAt: null as Date | null }));
  const oldOperators = process.env.SAAS_OPERATOR_ACCOUNTS;
  process.env.SAAS_OPERATOR_ACCOUNTS = `${ownerTenant.id}:${owner.id},${ownerTenant.id}:${ownerNoMfa.id},${delegated.id}:${delegate.id}`;
  t.after(() => { if (oldOperators === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = oldOperators; });
  const same = (x: unknown, y: unknown) => String(x) === String(y);
  const matches = (row: { _id: Types.ObjectId; tenantId?: Types.ObjectId }, f: Record<string, unknown>) => (!f._id || same(row._id,f._id)) && (!f.tenantId || same(row.tenantId,f.tenantId));
  const userMatch = (row: typeof admin, f: Record<string, unknown>) => matches(row,f) && (!f.role || row.role === f.role) && (f.isActive !== true || row.isActive) && (!f.saasAccessBlocked || !row.saasAccessBlocked) && (!f.passwordHash || row.passwordHash === f.passwordHash) && (typeof f.authVersion !== "number" || row.authVersion === f.authVersion);
  t.mock.method(TenantModel, "findOne", (f: Record<string, unknown>) => query(tenants.find(row => matches(row,f) && (!f.slug || row.slug === f.slug) && (!f.saasInternal || !row.saasInternal) && (typeof f.status !== "string" || row.status === f.status)) ?? null));
  t.mock.method(UserModel, "findOne", (f: Record<string, unknown>) => query(users.find(row => userMatch(row,f)) ?? null));
  const sessionMatch = (row: typeof sessions[number], f: Record<string, unknown>) => matches(row,f) && same(row.userId,f.userId) && !row.revokedAt;
  t.mock.method(AuthSessionModel, "exists", async (f: Record<string, unknown>) => sessions.find(row => sessionMatch(row,f)) ?? null);
  t.mock.method(AuthSessionModel, "findOne", (f: Record<string, unknown>) => query(sessions.find(row => sessionMatch(row,f)) ?? null));
  t.mock.method(UserModel, "updateOne", (f: Record<string, unknown>, u: { $set?: { passwordHash: string; mustChangePassword: boolean }; $inc?: { authVersion: number }; $pull?: { "authMfa.recoveryHashes": string } }) => {
    const row = users.find(item => userMatch(item,f)); if (!row) return query({ modifiedCount: 0 });
    if (u.$pull) {
      assert.equal(row, owner); const hash = u.$pull["authMfa.recoveryHashes"];
      assert.equal(f["authMfa.recoveryHashes"],hash); assert.ok(row.authMfa?.recoveryHashes.includes(hash));
      row.authMfa!.recoveryHashes = row.authMfa!.recoveryHashes.filter(item => item !== hash);
    } else {
      assert.equal(row,admin); assert.equal(f.role,"TENANT_ADMIN"); assert.equal(f.isActive,true); assert.ok(f.tenantId);
      assert.deepEqual(Object.keys(u.$set!).sort(),["mustChangePassword","passwordHash"]); Object.assign(row,u.$set); row.authVersion += u.$inc!.authVersion;
    }
    return query({ modifiedCount: 1 });
  });
  t.mock.method(AuthSessionModel, "updateMany", (f: Record<string, unknown>, u: { $set: { revokedAt: Date } }) => { let modifiedCount = 0; for (const row of sessions) if (sessionMatch(row,f)) { row.revokedAt = u.$set.revokedAt; modifiedCount++; } return query({ modifiedCount }); });
  const events: Record<string, unknown>[] = [];
  t.mock.method(SaasEventModel, "create", async (rows: Record<string, unknown>[]) => { events.push(...rows); return rows; });
  t.mock.method(mongoose.connection, "transaction", async (callback: (session: ClientSession) => Promise<unknown>) => callback({} as ClientSession));
  const app = express(); app.use(express.json()); app.use("/api/v1/saas/platform/access", requireAuth, tenantContextMiddleware, saasAccessRouter);
  app.get("/api/v1/saas/probe",requireAuth,tenantContextMiddleware,(_req,res) => res.json({ ok: true })); app.use(errorMiddleware);
  const server = app.listen(0,"127.0.0.1"); t.after(() => server.close()); await once(server,"listening"); const address = server.address(); assert.ok(address && typeof address !== "string");
  const token = (u: typeof admin) => issueAuthTokens({ userId: u.id, tenantId: String(u.tenantId), sessionId: String(sessions.find(s => same(s.userId,u._id))!._id), role: u.role, authVersion: u.authVersion, tenantAccessVersion: 0 }).accessToken;
  const ownerToken = token(owner), clientToken = token(admin), delegateToken = token(delegate), otherToken = token(other);
  const reset = (tenant = a, account = admin) => `/platform/access/${tenant.id}/users/${account.id}/reset-password`;
  const call = (path: string, auth = ownerToken, body?: unknown, origin?: string) => fetch(`http://127.0.0.1:${address.port}/api/v1/saas${path}`, { method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json", ...(origin ? { origin } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const body = { password: ownerPassword, code: material.recoveryCodes[0], confirm: true, reason: "Demande client vérifiée" };
  assert.equal((await call(reset(),clientToken,body)).status,403);
  assert.equal((await call(reset(),delegateToken,body)).status,403);
  assert.equal((await call(reset(),ownerToken,body,"https://untrusted.example.test")).status,403);
  assert.equal((await call(reset(a,other),ownerToken,body)).status,404);
  assert.equal((await call(reset(a,agent),ownerToken,body)).status,404);
  admin.isActive = false; assert.equal((await call(reset(),ownerToken,body)).status,404); admin.isActive = true;
  a.saasAccessBlocked = true; assert.equal((await call(reset(),ownerToken,body)).status,409); a.saasAccessBlocked = false;
  assert.equal((await call(reset(),ownerToken,{ ...body,password:"wrong-password" })).status,400);
  assert.equal((await call(reset(),ownerToken,{ ...body,code:undefined })).status,428);
  assert.equal(admin.passwordHash,oldHash); assert.equal(events.length,0);
  const response = await call(reset(),ownerToken,body);
  assert.equal(response.status,200); assert.match(response.headers.get("cache-control") ?? "",/no-store/);
  const result = await response.json() as { data: { temporaryPassword: string; revokedSessions: number } };
  const temporary = result.data.temporaryPassword;
  assert.equal(temporary.length,20); assert.equal(await bcrypt.compare(temporary,admin.passwordHash),true); assert.equal(await bcrypt.compare(oldPassword,admin.passwordHash),false);
  assert.equal(admin.mustChangePassword,true); assert.equal(admin.authVersion,1); assert.deepEqual(admin.authMfa,targetMfa);
  assert.equal(result.data.revokedSessions,1); assert.equal((await call("/probe",clientToken)).status,401); assert.equal((await call("/probe",otherToken)).status,200);
  // Even a session that races revocation cannot use an old credential version;
  // the replacement credential must be changed before using normal protected routes.
  sessions.find(s => same(s.userId,admin.id))!.revokedAt = null;
  assert.equal((await call("/probe",clientToken)).status,401); assert.equal((await call("/probe",token(admin))).status,403);
  assert.equal(events.length,1); assert.equal(events[0]?.action,"CLIENT_ADMIN_PASSWORD_RESET"); assert.equal(events[0]?.targetId,admin.id);
  const audit = JSON.stringify(events); for (const secret of [temporary,ownerPassword,oldPassword,body.code,admin.passwordHash]) assert.ok(!audit.includes(secret!));
  assert.equal(other.passwordHash,oldHash); assert.equal(agent.passwordHash,oldHash); assert.equal(owner.passwordHash,ownerHash);
  assert.equal(owner.authMfa.recoveryHashes.length,7);
  // The same verification code cannot authorize a second reset.
  const replay = await call(reset(),ownerToken,body); assert.equal(replay.status,401); assert.equal(events.length,1);
  // A separately authorized owner without MFA can assist with their current password,
  // but must not bypass a customer's account restriction or reset an internal account.
  const noMfaToken = token(ownerNoMfa), noMfaBody = { ...body, code: undefined };
  admin.saasAccessBlocked = true; assert.equal((await call(reset(),noMfaToken,noMfaBody)).status,404); admin.saasAccessBlocked = false;
  assert.equal((await call(reset(ownerTenant,owner),noMfaToken,noMfaBody)).status,404);
  const second = await call(reset(),noMfaToken,noMfaBody); assert.equal(second.status,200);
  const secondResult = await second.json() as { data: { temporaryPassword: string } };
  assert.equal(await bcrypt.compare(secondResult.data.temporaryPassword,admin.passwordHash),true);
  assert.equal(await bcrypt.compare(temporary,admin.passwordHash),false); assert.equal(events.length,2); assert.deepEqual(admin.authMfa,targetMfa);
});
