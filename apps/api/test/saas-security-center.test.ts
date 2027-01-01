import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import mongoose, { Types } from "mongoose";
import bcrypt from "bcryptjs";
import { encodeBase32, decodeBase32, totpAtCounter, matchTotp, createMfaMaterial, recoveryHash, sealMfa, openMfa } from "../src/modules/auth/auth-mfa.policy.js";
import { deviceLabel, isUnusualDevice } from "../src/modules/auth/auth-security.policy.js";
import { sessionQuery, eventQuery, sessionPipeline, eventPipeline, eventKindFilter, allowedSessionTarget, revokeSessionInput } from "../src/modules/saas/saas-security.policy.js";
import { UserModel } from "../src/modules/users/user.model.js";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";
import { AuthSessionModel } from "../src/modules/auth/auth-session.model.js";
import { AuthSecurityEventModel } from "../src/modules/auth/auth-security.model.js";

// All persistence is mocked; the production database is never contacted.
Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/security_center_mock_only", JWT_ACCESS_SECRET: "security-center-test-access-only-000000", JWT_REFRESH_SECRET: "security-center-test-refresh-only-00000", AUTH_MFA_ENCRYPTION_KEY: "a".repeat(64), JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h", BCRYPT_SALT_ROUNDS: "4" });
const { beginMfa, confirmMfa, mfaProof, requireSecondFactor, mfaStatus } = await import("../src/modules/auth/auth-mfa.service.js");
const { loginUserFromCredentials } = await import("../src/modules/auth/auth.service.js");
const { saasSecurityRouter } = await import("../src/modules/saas/saas-security.routes.js");
const oid = (c: string) => new Types.ObjectId(c.repeat(24));
const ownerTenant = oid("a"), ownerUser = oid("b"), ownerSession = oid("c"), clientTenant = oid("d"), clientUser = oid("e"), clientSession = oid("f"), otherTenant = oid("1"), otherUser = oid("2"), otherSession = oid("3");
const scope = { ownerTenantId: String(ownerTenant), ownerUserId: String(ownerUser), excludedTenantIds: [String(ownerTenant), String(otherTenant)] };
const query = <T,>(value: T) => { const q = { select: () => q, session: () => q, lean: () => q, exec: async () => value }; return q; };

test("TOTP standard vectors, clock tolerance, replay prevention and authenticated encryption", () => {
  const bytes = Buffer.from("12345678901234567890"), secret = encodeBase32(bytes);
  assert.deepEqual(decodeBase32(secret), bytes);
  assert.equal(totpAtCounter(secret, 1), "287082"); // RFC 6238 SHA-1 vector truncated to six digits.
  assert.equal(totpAtCounter(secret, Math.floor(1111111109 / 30)), "081804");
  assert.equal(matchTotp(secret, "287082", 59_000), 1);
  assert.equal(matchTotp(secret, "287082", 60_000, 1), null);
  assert.equal(matchTotp(secret, "287082", 120_000), null);
  const material = createMfaMaterial();
  assert.equal(material.secret.length, 32); assert.equal(new Set(material.recoveryCodes).size, 8);
  assert.equal(recoveryHash(material.recoveryCodes[0]!.toUpperCase()), material.hashes[0]);
  const protectedValue = sealMfa(material.secret, "root-for-test-only", "account-a");
  assert.ok(!protectedValue.includes(material.secret));
  assert.equal(openMfa(protectedValue, "root-for-test-only", "account-a"), material.secret);
  assert.throws(() => openMfa(protectedValue, "root-for-test-only", "account-b"));
  assert.throws(() => openMfa(protectedValue, "wrong-key", "account-a"));
});

test("setup is session/account/revision bound; recovery codes are stored hashed", () => {
  const subject = { id: String(ownerUser), tenantId: ownerTenant, authVersion: 3 };
  const setup = beginMfa(subject, String(ownerSession));
  const code = totpAtCounter(setup.secret, Math.floor(Date.now() / 30_000));
  assert.throws(() => confirmMfa({ ...subject, authVersion: 4 }, String(ownerSession), setup.setupToken, code), { code: "AUTH_MFA_SETUP_INVALID" });
  assert.throws(() => confirmMfa(subject, String(otherSession), setup.setupToken, code), { code: "AUTH_MFA_SETUP_INVALID" });
  const authMfa = confirmMfa(subject, String(ownerSession), setup.setupToken, code);
  assert.ok(!JSON.stringify(authMfa).includes(setup.secret));
  assert.ok(!JSON.stringify(authMfa).includes(setup.recoveryCodes[0]!));
  assert.equal(mfaStatus({ ...subject, authMfa }).remainingRecoveryCodes, 8);
  assert.throws(() => mfaProof({ ...subject, authMfa }, code), { code: "AUTH_SECOND_FACTOR_INVALID" });
  assert.equal(mfaProof({ ...subject, authMfa }, setup.recoveryCodes[0]!).recoveryHash, authMfa.recoveryHashes[0]);
});

test("enrollment requires an explicitly configured encryption key even in development", () => {
  const old = process.env.AUTH_MFA_ENCRYPTION_KEY;
  try {
    delete process.env.AUTH_MFA_ENCRYPTION_KEY;
    const subject = { id: String(ownerUser), tenantId: ownerTenant, authVersion: 0 };
    assert.equal(mfaStatus(subject).configured, false);
    assert.throws(() => beginMfa(subject, String(ownerSession)), { code: "AUTH_MFA_CONFIGURATION" });
    process.env.AUTH_MFA_ENCRYPTION_KEY = "too-short";
    assert.equal(mfaStatus(subject).configured, false);
  } finally { if (old === undefined) delete process.env.AUTH_MFA_ENCRYPTION_KEY; else process.env.AUTH_MFA_ENCRYPTION_KEY = old; }
});

test("ordinary logins remain compatible; MFA is mandatory before creating a session in explicit and automatic tenant modes", async t => {
  const tenant = { id: String(clientTenant), _id: clientTenant, slug: "client", status: "ACTIVE" };
  const password = "isolated-test-password", material = createMfaMaterial();
  const account: any = { id: String(clientUser), _id: clientUser, tenantId: clientTenant, email: "client@example.invalid", role: "TENANT_ADMIN", isActive: true, fullName: "Test client", mustChangePassword: false, authVersion: 0, passwordHash: await bcrypt.hash(password, 4), async save() {} };
  let created = 0;
  t.mock.method(TenantModel, "findOne", () => query(tenant));
  t.mock.method(UserModel, "findOne", () => query(account));
  t.mock.method(UserModel, "find", () => query([account]));
  t.mock.method(AuthSessionModel, "create", async (data: any) => ({ ...data, id: (++created).toString(16).padStart(24, "0"), async save() {} }));
  t.mock.method(UserModel, "updateOne", (filter: any, update: any) => {
    const mfa = account.authMfa;
    if (!mfa || filter["authMfa.secret"] !== mfa.secret) return query({ modifiedCount: 0 });
    if (update.$pull) { const value = update.$pull["authMfa.recoveryHashes"]; if (!mfa.recoveryHashes.includes(value)) return query({ modifiedCount: 0 }); mfa.recoveryHashes = mfa.recoveryHashes.filter((h: string) => h !== value); }
    else { const value = update.$set["authMfa.lastCounter"]; if (mfa.lastCounter >= value) return query({ modifiedCount: 0 }); mfa.lastCounter = value; }
    return query({ modifiedCount: 1 });
  });
  const credentials = { email: account.email, password };
  await loginUserFromCredentials({ credentials }); assert.equal(created, 1);
  const setup = beginMfa(account, String(ownerSession));
  account.authMfa = confirmMfa(account, String(ownerSession), setup.setupToken, totpAtCounter(setup.secret, Math.floor(Date.now() / 30_000)));
  await assert.rejects(loginUserFromCredentials({ credentials }), { code: "AUTH_SECOND_FACTOR_REQUIRED" });
  await assert.rejects(loginUserFromCredentials({ credentials, tenantSlug: "client" }), { code: "AUTH_SECOND_FACTOR_REQUIRED" });
  assert.equal(created, 1);
  await loginUserFromCredentials({ credentials: { ...credentials, verificationCode: setup.recoveryCodes[0] }, tenantSlug: "client" });
  await assert.rejects(loginUserFromCredentials({ credentials: { ...credentials, verificationCode: setup.recoveryCodes[0] } }), { code: "AUTH_SECOND_FACTOR_INVALID" });
  assert.equal(created, 2);
  // A fresh TOTP is single-use, including the atomic persistence guard.
  account.authMfa.lastCounter = -1;
  const code = totpAtCounter(setup.secret, Math.floor(Date.now() / 30_000));
  await requireSecondFactor(account, code);
  await assert.rejects(requireSecondFactor(account, code), { code: "AUTH_SECOND_FACTOR_INVALID" });
  assert.equal(account.authMfa.recoveryHashes.length, material.hashes.length - 1);
});

test("security filters are bounded; owner scope excludes other operators and sensitive fields", () => {
  assert.equal(allowedSessionTarget(scope, String(otherTenant).toUpperCase(), String(otherUser)), false);
  assert.equal(allowedSessionTarget(scope, String(ownerTenant).toUpperCase(), String(otherUser)), false);
  assert.equal(allowedSessionTarget(scope, String(ownerTenant), String(ownerUser)), true);
  assert.equal(revokeSessionInput.safeParse({ tenantId: String(clientTenant), userId: String(clientUser), confirm: false, reason: "Test" }).success, false);
  assert.equal(sessionQuery.safeParse({ page: 1001 }).success, false);
  assert.equal(eventQuery.safeParse({ days: 365 }).success, false);
  const p = sessionPipeline(sessionQuery.parse({ q: ".*", page: 2 }), scope);
  assert.ok(JSON.stringify(p).includes("\\\\.\\\\*"));
  assert.equal((p[1] as any).$project.refreshTokenHash, undefined);
  assert.ok(!JSON.stringify(p).includes("passwordHash"));
  assert.ok(!JSON.stringify(p).includes("ipAddress"));
  const events = eventPipeline(eventQuery.parse({ kind: "ALERTS" }), scope);
  assert.ok(JSON.stringify(events).includes("$limit"));
  assert.deepEqual(eventKindFilter("ALERTS"), { $or: [{ kind: "LOGIN_LIMITED" }, { unusualDevice: true }] });
  assert.equal(deviceLabel("Mozilla Android Chrome/100.0"), "Android · Chrome");
  assert.equal(isUnusualDevice("Windows · Chrome", "Android · Chrome"), true);
  assert.equal(isUnusualDevice("Appareil inconnu", "Android · Chrome"), false);
});

test("HTTP remote revoke is owner-only, scope-bound and leaves other sessions unchanged", async t => {
  const old = process.env.SAAS_OPERATOR_ACCOUNTS; process.env.SAAS_OPERATOR_ACCOUNTS = `${ownerTenant}:${ownerUser},${otherTenant}:${otherUser}`;
  t.after(() => { if (old === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = old; });
  const sessions = [{ _id: clientSession, tenantId: clientTenant, userId: clientUser, revokedAt: null as Date | null, userAgent: "Windows Chrome/100.0" }, { _id: otherSession, tenantId: otherTenant, userId: otherUser, revokedAt: null as Date | null, userAgent: "Android Chrome/100.0" }];
  const events: any[] = [];
  t.mock.method(mongoose.connection, "transaction", async (fn: any) => fn({}));
  t.mock.method(TenantModel, "findOne", (filter: any) => query({ saasInternal: String(filter._id) === String(ownerTenant) }));
  t.mock.method(AuthSessionModel, "findOneAndUpdate", (filter: any, update: any) => { const row = sessions.find(s => String(s._id) === String(filter._id) && String(s.tenantId) === String(filter.tenantId) && String(s.userId) === String(filter.userId) && !s.revokedAt); if (row) row.revokedAt = update.$set.revokedAt; return query(row ?? null); });
  t.mock.method(AuthSecurityEventModel, "create", async (rows: any[]) => { events.push(...rows); return rows; });
  const app = express(); app.use(express.json()); app.use((req, _res, next) => { req.auth = { tenantId: String(ownerTenant), userId: String(ownerUser), role: "TENANT_ADMIN", sessionId: String(ownerSession) }; req.tenant = { saasInternal: req.get("x-client") !== "yes" } as never; next(); }); app.use(saasSecurityRouter);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err.statusCode ?? (err.name === "ZodError" ? 400 : 500)).json({ code: err.code }));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening"); t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const call = (id: Types.ObjectId, tenantId: Types.ObjectId, userId: Types.ObjectId, headers: Record<string, string> = {}) => fetch(`http://127.0.0.1:${address.port}/sessions/${id}/revoke`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:5173", ...headers }, body: JSON.stringify({ tenantId, userId, confirm: true, reason: "Test de sécurité" }) });
  assert.equal((await call(clientSession, clientTenant, clientUser, { "x-client": "yes" })).status, 403);
  assert.equal((await call(clientSession, clientTenant, clientUser, { Origin: "https://untrusted.invalid" })).status, 403);
  assert.equal((await call(ownerSession, ownerTenant, ownerUser)).status, 409);
  assert.equal((await call(otherSession, otherTenant, otherUser)).status, 404);
  assert.equal((await call(clientSession, clientTenant, otherUser)).status, 404);
  assert.equal((await call(clientSession, clientTenant, clientUser)).status, 200);
  assert.equal((await call(clientSession, clientTenant, clientUser)).status, 404);
  assert.ok(sessions[0]!.revokedAt); assert.equal(sessions[1]!.revokedAt, null); assert.equal(events.length, 1); assert.equal(events[0].kind, "SESSION_REVOKED");
});

test("HTTP owner enrollment and removal require the password and factor, revoke sessions and audit without exposing secrets", async t => {
  const old = process.env.SAAS_OPERATOR_ACCOUNTS; process.env.SAAS_OPERATOR_ACCOUNTS = `${ownerTenant}:${ownerUser}`;
  t.after(() => { if (old === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = old; });
  const password = "mock-owner-password", account: any = { _id: ownerUser, id: String(ownerUser), tenantId: ownerTenant, authVersion: 0, isActive: true, passwordHash: await bcrypt.hash(password, 4) };
  let revoked = 0; const events: any[] = [];
  t.mock.method(UserModel, "findOne", () => query(account));
  t.mock.method(AuthSessionModel, "findOne", () => query({ _id: ownerSession }));
  t.mock.method(mongoose.connection, "transaction", async (fn: any) => fn({}));
  t.mock.method(UserModel, "updateOne", (filter: any, update: any) => {
    if (String(filter._id) !== account.id || String(filter.tenantId) !== String(ownerTenant) || filter.passwordHash !== account.passwordHash) return query({ modifiedCount: 0 });
    if (update.$set) { if (account.authMfa) return query({ modifiedCount: 0 }); account.authMfa = update.$set.authMfa; }
    else { if (!account.authMfa || !account.authMfa.recoveryHashes.includes(filter["authMfa.recoveryHashes"])) return query({ modifiedCount: 0 }); delete account.authMfa; }
    account.authVersion += update.$inc.authVersion; return query({ modifiedCount: 1 });
  });
  t.mock.method(AuthSessionModel, "updateMany", (filter: any) => { assert.equal(String(filter.tenantId), String(ownerTenant)); assert.equal(String(filter.userId), String(ownerUser)); revoked++; return query({ modifiedCount: 1 }); });
  t.mock.method(AuthSecurityEventModel, "create", async (rows: any[]) => { events.push(...rows); return rows; });
  const app = express(); app.use(express.json()); app.use((req, _res, next) => { req.auth = { tenantId: String(ownerTenant), userId: String(ownerUser), sessionId: String(ownerSession), role: "TENANT_ADMIN" }; req.tenant = { saasInternal: true } as never; next(); }); app.use(saasSecurityRouter);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err.statusCode ?? (err.name === "ZodError" ? 400 : 500)).json({ code: err.code }));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening"); t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address(); assert.ok(address && typeof address !== "string"); const base = `http://127.0.0.1:${address.port}/mfa`;
  const post = (path: string, body: object) => fetch(`${base}/${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" }, body: JSON.stringify(body) });
  const setupResponse = await post("setup", {}); assert.equal(setupResponse.status, 200); const setup = (await setupResponse.json()).data;
  const body = { setupToken: setup.setupToken, code: totpAtCounter(setup.secret, Math.floor(Date.now() / 30_000)), password, savedRecoveryCodes: true };
  assert.equal((await post("enable", { ...body, password: "wrong" })).status, 400);
  assert.equal((await post("enable", { ...body, savedRecoveryCodes: false })).status, 400);
  assert.equal((await post("enable", body)).status, 200); assert.equal(account.authVersion, 1); assert.equal(revoked, 1);
  const status = (await (await fetch(base)).json()).data;
  assert.deepEqual(Object.keys(status).sort(), ["configured", "enabled", "enabledAt", "remainingRecoveryCodes"]); assert.equal(status.remainingRecoveryCodes, 8);
  assert.equal((await post("disable", { password, code: "invalid", confirm: true })).status, 401);
  assert.equal((await post("disable", { password, code: setup.recoveryCodes[0], confirm: true })).status, 200);
  assert.equal(account.authMfa, undefined); assert.equal(account.authVersion, 2); assert.equal(revoked, 2); assert.deepEqual(events.map(e => e.kind), ["MFA_ENABLED", "MFA_DISABLED"]);
  assert.ok(!JSON.stringify(events).includes(setup.secret)); assert.ok(!JSON.stringify(events).includes(password));
});
