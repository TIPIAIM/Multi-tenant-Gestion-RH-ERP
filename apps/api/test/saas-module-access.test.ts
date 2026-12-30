import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import express from "express";
import mongoose, { Types, type ClientSession } from "mongoose";
import { effectiveModuleAccess, managedModules, managedModuleForApiPath, moduleAccessChange, isModuleAllowed, type ModuleAccessOverrides } from "../src/modules/saas/saas-module-access.policy.js";
import { trialLicense, type SaasLicense } from "../src/modules/saas/saas-policy.js";

test("manual backups are denied by default while existing business modules retain their access", () => {
  assert.equal(effectiveModuleAccess().backups, false);
  assert.equal(effectiveModuleAccess().payroll, true);
  assert.equal(effectiveModuleAccess({ backups: true }).backups, true);
  assert.equal(isModuleAllowed("recruitment", { recruitment: false }), false);
  assert.equal(isModuleAllowed("tasks", { backups: false }), true);
  assert.equal(managedModuleForApiPath("/api/v1/BACKUPS/id/download?x=1"), "backups");
  assert.equal(managedModuleForApiPath("/api/v1/saas/platform/supervision/backups"), undefined);
  assert.equal(managedModuleForApiPath("/api/v1/backups-other"), undefined);
  assert.equal(moduleAccessChange.safeParse({ module: "backups", enabled: true, revision: 0, reason: "Accord" }).success, true);
  assert.equal(managedModules.length, 21);
  assert.equal(effectiveModuleAccess().abonnement, true);
  assert.equal(managedModuleForApiPath("/api/v1/saas/invoices/123/receipt"), "abonnement");
  assert.equal(managedModuleForApiPath("/api/v1/saas/subscription-options"), "abonnement");
  assert.equal(managedModuleForApiPath("/api/v1/saas/subscription"), "abonnement");
  assert.equal(managedModuleForApiPath("/api/v1/saas/me"), undefined);
  assert.equal(managedModuleForApiPath("/api/v1/saas/support/tickets"), undefined);
  assert.equal(managedModuleForApiPath("/api/v1/saas/service/bulletin"), undefined);
  for (const module of managedModules) {
    assert.equal(moduleAccessChange.safeParse({ module, enabled: false, revision: 0, reason: "Accord" }).success, true);
    assert.equal(isModuleAllowed(module, { [module]: false }), false);
    assert.equal(isModuleAllowed(module, { [module]: true }), true);
  }
  assert.equal(managedModuleForApiPath("/api/v1/admin-users/options/agents"), "users");
  assert.equal(managedModuleForApiPath("/api/v1/settings/public?x=1"), undefined);
  assert.equal(managedModuleForApiPath("/api/v1/settings/draft/branding"), "settings");
  assert.equal(managedModuleForApiPath("/api/v1/auth/me"), undefined);
  assert.equal(moduleAccessChange.safeParse({ module: "backups", enabled: "true", revision: 0, reason: "Accord" }).success, false);
  assert.equal(moduleAccessChange.safeParse({ module: "backups", enabled: true, revision: 0, reason: "Accord", tenantId: "forged" }).success, false);
});

test("HTTP owner-only permissions are isolated, revision-checked, audited, and applied to tenant API requests", async t => {
  Object.assign(process.env, {
    NODE_ENV: "development", WEB_URL: "http://localhost:5173",
    MONGODB_URI: "mongodb://127.0.0.1:27017/saas_module_access_mock_only",
    JWT_ACCESS_SECRET: "module-access-test-key-only-32ch", JWT_REFRESH_SECRET: "module-access-test-refresh-key-32chars-only",
    JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h",
  });
  mongoose.set("bufferCommands", false);
  const { saasModuleAccessRouter } = await import("../src/modules/saas/saas-module-access.routes.js");
  const { tenantContextMiddleware } = await import("../src/middlewares/tenant-context.middleware.js");
  const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
  const { SaasEventModel } = await import("../src/modules/saas/saas.models.js");
  const oid = (c: string) => new Types.ObjectId(c.repeat(24));
  type Row = { _id: Types.ObjectId; name: string; slug: string; status: string; saasInternal?: boolean; saasModuleRevision?: number; saasModuleAccess?: ModuleAccessOverrides; saasLicense?: SaasLicense };
  const owner: Row = { _id: oid("1"), name: "Owner", slug: "owner", status: "ACTIVE", saasInternal: true };
  const delegate: Row = { _id: oid("2"), name: "Delegate", slug: "delegate", status: "ACTIVE" };
  const a: Row = { _id: oid("3"), name: "Client A", slug: "a", status: "ACTIVE" };
  const b: Row = { _id: oid("4"), name: "Client B", slug: "b", status: "ACTIVE" };
  const archived: Row = { _id: oid("5"), name: "Archived", slug: "archived", status: "ARCHIVED" };
  const ownerUser = oid("6"), delegateUser = oid("7"), userA = oid("8");
  process.env.SAAS_OPERATOR_ACCOUNTS = `${owner._id}:${ownerUser},${delegate._id}:${delegateUser}`;
  const rows = [owner, delegate, a, b, archived];
  function query<T>(value: T) {
    return { select: () => query(value), lean: () => query(value), session: () => query(value), sort: () => query(value),
      skip: () => query(value), limit: () => query(value), maxTimeMS: () => query(value), exec: async () => value };
  }
  const audit: Record<string, unknown>[] = [];
  t.mock.method(TenantModel, "find", (filter: Record<string, unknown>) => {
    assert.deepEqual(filter.saasInternal, { $ne: true }); assert.ok(JSON.stringify(filter._id).includes(String(owner._id)));
    return query([a, b]);
  });
  t.mock.method(TenantModel, "countDocuments", () => query(2));
  t.mock.method(TenantModel, "findOne", (filter: Record<string, unknown>) => query(rows.find(row => String(row._id) === String(filter._id) &&
    (filter.status === "ACTIVE" ? row.status === "ACTIVE" : row.status !== "ARCHIVED" && !row.saasInternal)) ?? null));
  t.mock.method(TenantModel, "updateOne", (filter: Record<string, unknown>, update: { $set: { saasModuleAccess: ModuleAccessOverrides }; $inc: { saasModuleRevision: number } }) => {
    assert.equal(String(filter._id), String(a._id)); assert.deepEqual(filter.saasInternal, { $ne: true });
    a.saasModuleAccess = update.$set.saasModuleAccess;
    a.saasModuleRevision = (a.saasModuleRevision ?? 0) + update.$inc.saasModuleRevision;
    return query({ modifiedCount: 1 });
  });
  t.mock.method(SaasEventModel, "find", (filter: Record<string, unknown>) => {
    assert.equal(filter.action, "MODULE_ACCESS_CHANGED");
    return query(audit.filter(event => String(event.tenantId) === String(filter.tenantId)).map((event, i) => ({ ...event, _id: oid(String(i + 1)), createdAt: new Date() })));
  });
  t.mock.method(SaasEventModel, "create", async (events: Record<string, unknown>[]) => { audit.push(...events); return events; });
  t.mock.method(mongoose.connection, "transaction", async (callback: (session: ClientSession) => Promise<unknown>) => callback({} as ClientSession));

  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const identity = req.get("x-test-identity");
    const [tenant, userId] = identity === "owner" ? [owner, ownerUser] : identity === "delegate" ? [delegate, delegateUser] : identity === "b" ? [b, userA] : [a, userA];
    Object.assign(req, { auth: { tenantId: String(tenant._id), userId: String(userId), role: "TENANT_ADMIN" } });
    next();
  });
  app.use("/api/v1/saas/platform/module-access", tenantContextMiddleware, saasModuleAccessRouter);
  for (const path of ["/api/v1/backups", "/api/v1/payroll", "/api/v1/tasks", "/api/v1/saas/invoices", "/api/v1/saas/subscription-options", "/api/v1/saas/subscription", "/api/v1/saas/me", "/api/v1/saas/support/tickets"]) app.use(path, tenantContextMiddleware, (_req, res) => res.json({ success: true }));
  app.use((error: { statusCode?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error.statusCode ?? 400).json({ error: { code: error.code } });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const route = "/saas/platform/module-access";
  const call = (path: string, identity: string, method = "GET", body?: unknown, origin?: string) =>
    fetch(base + path, { method, headers: { "x-test-identity": identity, "Content-Type": "application/json", ...(origin ? { origin } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const patch = (id: Types.ObjectId, enabled: boolean, revision: number, module = "backups", identity = "owner", origin?: string) =>
    call(route + "/" + id, identity, "PATCH", { module, enabled, revision, reason: "Test autorisation" }, origin);
  assert.equal((await call(route, "a")).status, 403);
  assert.equal((await call(route, "delegate")).status, 403);
  const list = await call(route, "owner"); assert.equal(list.status, 200);
  const data = (await list.json()).data;
  assert.equal(data.items.length, 2); assert.equal(data.items[0].modules.backups, false);
  assert.equal((await call("/backups", "a")).status, 403);
  assert.equal((await call("/backups/example/download", "b")).status, 403);
  assert.equal((await call("/payroll", "a")).status, 200);
  assert.equal((await patch(a._id, true, 0, "backups", "a")).status, 403);
  assert.equal((await patch(a._id, true, 0, "backups", "owner", "https://untrusted.example")).status, 403);
  assert.equal((await patch(owner._id, true, 0)).status, 403);
  assert.equal((await patch(archived._id, true, 0)).status, 404);
  const granted = await patch(a._id, true, 0); assert.equal(granted.status, 200);
  assert.equal((await granted.json()).data.revision, 1);
  assert.equal((await call("/backups", "a")).status, 200);
  assert.equal((await call("/backups", "b")).status, 403);
  assert.equal((await patch(a._id, false, 0)).status, 409);
  assert.equal((await patch(a._id, true, 1)).status, 200); // unchanged request is not an audit event
  assert.equal((await patch(a._id, false, 1)).status, 200);
  assert.equal((await call("/backups", "a")).status, 403);
  assert.equal((await patch(a._id, false, 2, "payroll")).status, 200);
  assert.equal((await call("/payroll", "a")).status, 403);
  assert.equal((await call("/tasks", "a")).status, 200);
  assert.equal((await patch(a._id, false, 3, "tasks")).status, 200);
  assert.equal((await call("/tasks", "a")).status, 403);
  assert.equal((await call("/tasks", "b")).status, 200);
  assert.equal((await patch(a._id, true, 4, "tasks")).status, 200);
  assert.equal((await call("/tasks", "a")).status, 200);
  assert.equal((await call("/saas/invoices", "a")).status, 200);
  assert.equal((await patch(a._id, false, 5, "abonnement")).status, 200);
  assert.equal((await call("/saas/invoices", "a")).status, 403);
  assert.equal((await call("/saas/invoices/example/receipt", "a")).status, 403);
  assert.equal((await call("/saas/subscription-options", "a")).status, 403);
  assert.equal((await call("/saas/subscription", "a", "POST", {})).status, 403);
  assert.equal((await call("/saas/invoices", "b")).status, 200);
  assert.equal((await call("/saas/invoices", "owner")).status, 200);
  assert.equal((await call("/saas/me", "a")).status, 200);
  assert.equal((await call("/saas/support/tickets", "a")).status, 200);
  assert.equal((await call("/tasks", "a")).status, 200);
  a.saasLicense = trialLicense(0, 1, new Date("2024-01-01"));
  assert.equal((await call("/tasks", "a")).status, 402);
  assert.equal((await call("/saas/invoices", "a")).status, 200);
  assert.equal((await call("/saas/subscription-options", "a")).status, 200);
  assert.equal((await call("/saas/subscription", "a", "POST", {})).status, 200);
  delete a.saasLicense;
  assert.equal((await call("/saas/invoices", "a")).status, 403);
  assert.equal((await patch(a._id, true, 6, "abonnement")).status, 200);
  assert.equal((await call("/saas/invoices", "a")).status, 200);
  assert.equal(audit.length, 7);
  assert.equal((await call(route + "/" + a._id + "/history", "a")).status, 403);
  const history = await call(route + "/" + a._id + "/history", "owner");
  assert.equal(history.status, 200);
  assert.equal((await history.json()).data.length, 7);
  const otherHistory = await call(route + "/" + b._id + "/history", "owner");
  assert.equal(otherHistory.status, 200);
  assert.equal((await otherHistory.json()).data.length, 0);
  assert.ok(audit.every(event => event.action === "MODULE_ACCESS_CHANGED" && String(event.tenantId) === String(a._id) && String(event.actorUserId) === String(ownerUser)));
});
