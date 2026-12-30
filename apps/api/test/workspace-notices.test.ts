import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { Types } from "mongoose";
import { matchNoticeAction, noticeAudience, noticeTarget, resolveNoticeModule, isModuleEnabled } from "../src/modules/auth/workspace-notice-policy.js";
import { buildDefaultTenantSettings } from "../src/modules/settings/settings.defaults.js";

const id = (char: string) => new Types.ObjectId(char.repeat(24));
const agentId = id("a"), directionId = id("b"), serviceId = id("c");
const profile = { _id: agentId, directionId, serviceId, employmentStatus: "ACTIVE" };

test("business notifications cover additions, reviews and changes, but exclude reads and previews", () => {
  for (const [module, method, route] of [
    ["tasks", "POST", "/"], ["attendance", "POST", "/manual"], ["leaves", "POST", "/requests/:id/final-review"],
    ["evaluations", "POST", "/:id/hr-validation"], ["roadmaps", "PATCH", "/:id"], ["trainings", "POST", "/enrollments/:id/review"],
    ["reports", "POST", "/generate"], ["agents", "POST", "/"], ["organisation", "POST", "/"], ["users", "PATCH", "/:id/status"],
    ["payroll", "POST", "/:id/transition"], ["recruitment", "POST", "/applications"], ["employment-documents", "POST", "/"],
    ["settings", "POST", "/publish"], ["files", "DELETE", "/:key"], ["backups", "POST", "/:id/restore"],
  ] as const) assert.ok(matchNoticeAction(module, method, route), module);
  assert.equal(matchNoticeAction("reports", "POST", "/preview"), undefined);
  assert.equal(matchNoticeAction("employment-documents", "POST", "/preview"), undefined);
  assert.equal(matchNoticeAction("backups", "POST", "/:id/preview"), undefined);
  assert.equal(matchNoticeAction("tasks", "POST", "/task/:taskId/read"), undefined);
  assert.equal(matchNoticeAction("tasks", "GET", "/"), undefined);
  assert.equal(matchNoticeAction("settings", "POST", "/draft/validate"), undefined);
  assert.equal(matchNoticeAction("files", "POST", "/exports"), undefined);
});

test("notification recipients respect module roles, personal identity and actual managed unit", () => {
  assert.deepEqual(noticeAudience("reports", "TENANT_ADMIN"), {});
  assert.equal(noticeAudience("reports", "AGENT", profile), null);
  assert.equal(noticeAudience("users", "DIRECTION", profile), null);
  assert.equal(noticeAudience("backups", "RH_MANAGER", profile), null);
  assert.equal(noticeAudience("tasks", "AGENT", profile), null); // dedicated personal task source
  assert.deepEqual(noticeAudience("leaves", "AGENT", profile), { recipientAgentId: agentId });
  assert.deepEqual(noticeAudience("attestations", "SERVICE_MANAGER", profile), { recipientAgentId: agentId });
  assert.deepEqual(noticeAudience("tasks", "DIRECTION", { managedDirectionId: id("d") }), { directionId: id("d") });
  assert.deepEqual(noticeAudience("reports", "SERVICE_MANAGER", { ...profile, managedDirectionId: id("d"), managedServiceId: id("e") }), { directionId: id("d"), serviceId: id("e") });
  assert.deepEqual(noticeAudience("leaves", "SERVICE_MANAGER", { ...profile, managedDirectionId: id("d"), managedServiceId: id("e") }), { directionId, serviceId });
  assert.equal(noticeAudience("attendance", "SERVICE_MANAGER", { ...profile, serviceId: null }), null);
  assert.equal(noticeAudience("leaves", "AGENT", { ...profile, employmentStatus: "LEFT" }), null);
  assert.deepEqual(noticeAudience("certificats", "AGENT", { ...profile, employmentStatus: "LEFT" }), { recipientAgentId: agentId });
  assert.equal(noticeAudience("leaves", "AGENT", null), null);
});

test("scope is extracted only from authorized resource data and identifies the correct document category", () => {
  const result = noticeTarget("leaves", { data: { leaveRequest: { agentId, directionId, serviceId, reason: "secret HR data" } } });
  assert.equal(String(result.recipientAgentId), String(agentId));
  assert.equal(String(result.directionId), String(directionId));
  assert.equal(String(result.serviceId), String(serviceId));
  assert.equal(JSON.stringify(result).includes("secret HR data"), false);
  assert.equal(noticeTarget("leaves", { agentId: id("e") }).recipientAgentId, undefined);
  assert.equal(noticeTarget("payroll", { data: { payroll: { status: "DRAFT", agentId } } }).recipientAgentId, undefined);
  assert.equal(String(noticeTarget("payroll", { data: { payroll: { status: "APPROVED", agentId } } }).recipientAgentId), String(agentId));
  assert.equal(resolveNoticeModule("employment-documents", noticeTarget("employment-documents", { data: { kind: "certificat-stage" } })), undefined);
  assert.equal(resolveNoticeModule("employment-documents", noticeTarget("employment-documents", {}, { agentId, kind: "certificat-stage" })), "certificats");
  assert.equal(resolveNoticeModule("employment-documents", noticeTarget("employment-documents", {}, { agentId, kind: "attestation-travail" })), "attestations");
});

test("published settings govern notification delivery", () => {
  const settings = buildDefaultTenantSettings();
  assert.equal(isModuleEnabled("tasks", settings), true);
  assert.equal(isModuleEnabled("payroll", settings), false);
  settings.featureFlags.tasks = false;
  assert.equal(isModuleEnabled("tasks", settings), false);
  settings.notifications.inAppEnabled = false;
  assert.equal(isModuleEnabled("agents", settings), false);
});

test("HTTP middleware records one authorized successful action only, not rejected or passive requests", async t => {
  Object.assign(process.env, {
    NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/notice_test",
    JWT_ACCESS_SECRET: "test-notice-access-secret-only-32chars", JWT_REFRESH_SECRET: "test-notice-refresh-secret-only-32chars",
    JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h",
  });
  const { createWorkspaceNoticeMiddleware } = await import("../src/modules/auth/workspace-notices.js");
  const app = express();
  app.use(express.json());
  const events: Array<{ tenantId: Types.ObjectId; actorId: string; module: string; title: string; recipientAgentId?: Types.ObjectId }> = [];
  app.use("/api/v1", createWorkspaceNoticeMiddleware(async event => { events.push(event); }));
  const router = express.Router();
  router.use((req, _res, next) => {
    if (req.headers.authorization) {
      Object.assign(req, { auth: { userId: String(id("1")), role: "RH_MANAGER", fullName: "Test actor" }, tenant: { _id: id("2") } });
    }
    next();
  });
  router.post("/", (_req, res) => res.status(201).json({ data: { leaveRequest: { agentId, directionId, serviceId } } }));
  router.post("/requests", (req, res) => {
    if (!req.auth) return res.sendStatus(401);
    if (req.body.reject) return res.status(403).json({ success: false });
    if (req.body.failure) return res.json({ success: false });
    return res.status(201).json({ success: true, data: { leaveRequest: { agentId, directionId, serviceId, reason: "secret" } } });
  });
  router.post("/requests/:id/final-review", (_req, res) => res.status(200).json({ data: { leaveRequest: { agentId, directionId, serviceId } } }));
  router.post("/preview", (_req, res) => res.json({ success: true }));
  router.get("/requests", (_req, res) => res.json({ data: [] }));
  app.use("/api/v1/leaves", router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api/v1/leaves`;
  const headers = { Authorization: "test", "Content-Type": "application/json" };
  const request = async (path: string, body: unknown, authorized = true) => {
    const response = await fetch(base + path, { method: "POST", headers: authorized ? headers : { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    await response.text();
    return response.status;
  };
  assert.equal(await request("/requests", { agentId: String(id("f")), tenantId: String(id("f")) }), 201);
  assert.equal(await request(`/requests/${id("5")}/final-review`, {}), 200);
  assert.equal(await request("/requests", { reject: true }), 403);
  assert.equal(await request("/requests", { failure: true }), 200);
  assert.equal(await request("/requests", {}, false), 401);
  assert.equal(await request("/preview", {}), 200);
  await (await fetch(base + "/requests", { headers })).text();
  assert.equal(events.length, 2);
  assert.ok(events.every(event => String(event.tenantId) === String(id("2")) && event.actorId === String(id("1")) && event.module === "leaves"));
  assert.ok(events.every(event => String(event.recipientAgentId) === String(agentId)));
  assert.ok(!JSON.stringify(events).includes("secret"));
});

test("notice resource identification comes exclusively from the authorized response", () => {
  const version = "2026-12-30T12:00:00.000Z";
  const target = noticeTarget("leaves", { data: { leaveRequest: { id: String(id("8")), updatedAt: version, agentId } } });
  assert.equal(String(target.resourceId), String(id("8")));
  assert.equal(target.resourceVersion?.toISOString(), version);
  assert.equal(noticeTarget("leaves", { id: String(id("9")), updatedAt: version }).resourceId, undefined);
  assert.equal(noticeTarget("leaves", { data: { leaveRequest: { id: String(id("9")), updatedAt: "invalid" } } }).resourceVersion, undefined);
});


test("notification targets identify authorized records, not unrelated resource kinds or deleted items", () => {
  const recordId = String(id("8"));
  const action = (method: string, route: string) => ({ method, route, params: { id: recordId } });
  assert.equal(String(noticeTarget("users", { data: { user: { id: recordId } } }).resourceId), recordId);
  const session = noticeTarget("trainings", { data: { id: recordId } }, undefined, action("POST", "/sessions"));
  assert.equal(session.resourceKind, "session");
  assert.equal(String(session.resourceId), recordId);
  const application = noticeTarget("recruitment", { data: { id: recordId } }, undefined, action("POST", "/applications"));
  assert.equal(application.resourceKind, "application");
  assert.equal(String(application.resourceId), recordId);
  assert.equal(noticeTarget("reports", { data: { report: { id: recordId } } }, undefined, action("DELETE", "/:id")).resourceId, undefined);
  assert.equal(noticeTarget("reports", {}, undefined, action("POST", "/preview")).resourceId, undefined);
  const document = noticeTarget("employment-documents", {}, { id: recordId, agentId, kind: "certificat-stage" });
  assert.equal(String(document.resourceId), recordId);
  assert.equal(resolveNoticeModule("employment-documents", document), "certificats");
});
