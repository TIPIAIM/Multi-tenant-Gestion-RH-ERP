import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import bcrypt from "bcryptjs";

// Isolated HTTP tests: no production credentials, database, or service calls.
Object.assign(process.env, {
  NODE_ENV: "development", WEB_URL: "http://localhost:5173",
  MONGODB_URI: "mongodb://127.0.0.1:27017/isolated_auth_tests",
  JWT_ACCESS_SECRET: "isolated-access-secret-for-auth-test-only",
  JWT_REFRESH_SECRET: "isolated-refresh-secret-for-auth-test-only",
  JWT_ACCESS_EXPIRES_IN: "24h", JWT_REFRESH_EXPIRES_IN: "24h",
  BCRYPT_SALT_ROUNDS: "4",
  AGENT_CONTRACT_ALERT_SCHEDULER: "false",
});

const { app } = await import("../src/app.js");
const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
const { UserModel } = await import("../src/modules/users/user.model.js");
const { AuthSessionModel } = await import("../src/modules/auth/auth-session.model.js");
const { authCookieNames } = await import("../src/modules/auth/auth.tokens.js");
const { isTrustedWebOrigin } = await import("../src/config/web-origin.js");

test("authentication, tenant isolation, refresh and logout (HTTP)", async (t) => {
  const tenant = { id: "111111111111111111111111", _id: "111111111111111111111111", slug: "test-company", status: "ACTIVE" };
  const user = {
    id: "222222222222222222222222", _id: "222222222222222222222222", tenantId: tenant.id,
    email: "test@example.invalid", fullName: "Test account", role: "TENANT_ADMIN",
    isActive: true, mustChangePassword: false, passwordHash: await bcrypt.hash("isolated-test-password", 4),
    async save() {},
  };
  const sessionId = "333333333333333333333333";
  let currentSession: any = null;
  let databaseUnavailable = false;
  const query = (value: any) => ({ select: () => query(value), lean: () => query(value), exec: async () => value });
  t.mock.method(TenantModel, "findOne", (filter: any) => query(
    (filter._id === tenant.id || filter.slug === tenant.slug) && filter.status === tenant.status ? tenant : null,
  ));
  t.mock.method(UserModel, "find", (filter: any) => query(filter.email === user.email ? [user] : []));
  t.mock.method(UserModel, "findOne", (filter: any) => query(
    filter.tenantId === tenant.id && (filter._id === user.id || filter.email === user.email) ? user : null,
  ));
  t.mock.method(AuthSessionModel, "create", async (data: any) => {
    currentSession = { ...data, id: sessionId, _id: sessionId, async save() {} };
    return currentSession;
  });
  const sessionMatches = (filter: any) => currentSession && currentSession._id === filter._id
    && (!filter.tenantId || filter.tenantId === currentSession.tenantId)
    && (!filter.userId || filter.userId === currentSession.userId);
  t.mock.method(AuthSessionModel, "exists", async (filter: any) => {
    if (databaseUnavailable) throw new Error("Simulated database failure");
    return sessionMatches(filter) ? { _id: sessionId } : null;
  });
  t.mock.method(AuthSessionModel, "findOne", (filter: any) => query(sessionMatches(filter) ? { ...currentSession } : null));
  t.mock.method(AuthSessionModel, "updateOne", (filter: any, update: any) => {
    const matched = sessionMatches(filter) && currentSession.refreshTokenHash === filter.refreshTokenHash;
    if (matched) Object.assign(currentSession, update.$set);
    return query({ modifiedCount: matched ? 1 : 0 });
  });
  t.mock.method(AuthSessionModel, "deleteOne", (filter: any) => {
    if (sessionMatches(filter)) currentSession = null;
    return query({ deletedCount: 1 });
  });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const apiBase = `http://127.0.0.1:${address.port}/api/v1`;
  const base = `${apiBase}/auth`;
  const post = (path: string, body: object, headers: Record<string, string> = {}) => fetch(`${base}${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
  });
  const cookies = (response: Response) => response.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const credentials = { email: user.email, password: "isolated-test-password" };

  const badJson = await fetch(`${base}/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error.code, "INVALID_JSON");

  assert.equal(isTrustedWebOrigin("http://127.0.0.1:5173"), true);
  assert.equal(isTrustedWebOrigin("https://untrusted.example"), false);
  const health = await fetch(`${apiBase}/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).database.status, "disconnected");
  const readiness = await fetch(`${apiBase}/ready`);
  assert.equal(readiness.status, 503);
  assert.equal(readiness.headers.get("cache-control"), "no-store");
  assert.ok(readiness.headers.get("x-request-id"));
  assert.equal((await readiness.json()).database.reachable, false);
  const preflight = await fetch(`${base}/login`, { method: "OPTIONS", headers: {
    Origin: "http://127.0.0.1:5173", "Access-Control-Request-Method": "POST",
    "Access-Control-Request-Headers": "content-type,x-tenant-slug,authorization",
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "http://127.0.0.1:5173");
  assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
  assert.equal((await post("/login", credentials, { Origin: "https://untrusted.example" })).status, 403);
  assert.equal((await post("/login", {})).status, 400);
  assert.equal((await post("/login", { ...credentials, password: "wrong" })).status, 401);
  assert.equal((await post("/login", credentials, { "x-tenant-slug": "wrong" })).status, 401);
  assert.equal((await fetch(`${base}/me`)).status, 401);
  const anonymous = await fetch(`${base}/session`);
  assert.equal((await anonymous.json()).data.authenticated, false);
  // The built frontend can also be served at the same address as the API.
  assert.equal((await post("/logout", {}, { Origin: new URL(apiBase).origin })).status, 204);

  const login = await post("/login", credentials, { Origin: "http://127.0.0.1:5173" });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).data.tenant.slug, tenant.slug);
  assert.equal(login.headers.get("cache-control"), "no-store");
  assert.ok(login.headers.getSetCookie().every(value => value.includes("HttpOnly")));
  assert.match(currentSession.refreshTokenHash, /^sha256:[a-f0-9]{64}$/);
  const initialCookies = cookies(login);
  const headers = { Cookie: initialCookies, "x-tenant-slug": "stale-other-tenant" };
  const profile = await fetch(`${base}/me`, { headers });
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).data.user.tenantId, tenant.id);
  const tenantProfile = await fetch(`${apiBase}/tenants/current`, { headers });
  assert.equal(tenantProfile.status, 200);
  assert.equal((await tenantProfile.json()).data.slug, tenant.slug);
  assert.equal((await (await fetch(`${base}/session`, { headers })).json()).data.authenticated, true);

  const previousHash = currentSession.refreshTokenHash;
  const refresh = await post("/refresh", {}, headers);
  assert.equal(refresh.status, 200);
  assert.notEqual(currentSession.refreshTokenHash, previousHash);
  const renewedCookies = cookies(refresh);
  const staleRefresh = await post("/refresh", {}, headers);
  assert.equal(staleRefresh.status, 409);
  assert.equal(staleRefresh.headers.getSetCookie().length, 0);
  assert.ok(currentSession, "a stale refresh must not delete the valid renewed session");

  const refreshOnly = renewedCookies.split("; ").find(value => value.startsWith(`${authCookieNames.refresh}=`))!;
  const restored = await fetch(`${base}/session`, { headers: { Cookie: refreshOnly } });
  assert.equal((await restored.json()).data.authenticated, true);
  const restoredCookies = cookies(restored);
  databaseUnavailable = true;
  const unavailable = await fetch(`${base}/session`, { headers: { Cookie: restoredCookies } });
  assert.equal(unavailable.status, 500);
  assert.equal(unavailable.headers.getSetCookie().length, 0, "temporary DB failure must not clear session cookies");
  databaseUnavailable = false;

  assert.equal((await post("/logout", {}, { Cookie: restoredCookies, "x-tenant-slug": "wrong" })).status, 204);
  assert.equal(currentSession, null);
  assert.equal((await fetch(`${base}/me`, { headers: { Cookie: restoredCookies } })).status, 401);
  assert.equal((await post("/logout", {}, { "x-tenant-slug": "wrong" })).status, 204);
});
