import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import express from "express";
import { buildAuditRecord, type AuditRecord } from "../src/modules/audit/audit.policy.js";
import { createAuditMiddleware } from "../src/modules/audit/audit.middleware.js";

const actor = { tenantId: "a".repeat(24), userId: "b".repeat(24), role: "TENANT_ADMIN" };
const resource = "c".repeat(24);
const otherTenant = "d".repeat(24);
const record = (url: string, method = "GET", status = 200, route: unknown = "/:id") =>
  buildAuditRecord({ actor, url: "/api/v1/" + url, method, status, route });

test("audit contains minimal data and always selects the authenticated tenant", () => {
  const event = record(`payroll/${resource}?tenantId=${otherTenant}&password=private&token=secret`, "PATCH", 200);
  assert.ok(event);
  assert.equal(event.tenantId, actor.tenantId);
  assert.equal(event.actorId, actor.userId);
  assert.equal(event.route, "/:id");
  assert.deepEqual(event.resourceIds, [resource]);
  assert.equal(event.outcome, "SUCCESS");
  assert.doesNotMatch(JSON.stringify(event), /private|secret|password|token|tenantId=/);
  assert.equal(record("payroll", "GET", 200, "/?secret")?.route, "(non résolue)");
});

test("logs selected sensitive reads, changes, denial and errors, not ordinary polling", () => {
  for (const url of ["agents", "payroll", "reports", "evaluations", "employment-documents", "recruitment/dashboard", "backups", "files", "admin-users", "audit", `employment-documents/${resource}/file`, `piece-transfers/${resource}`, "piece-transfers/admin", `piece-transfers/${resource}/messages/${resource}/file`]) {
    assert.equal(record(url)?.outcome, "SUCCESS", url);
  }
  assert.equal(record("piece-transfers/recipients"), null);
  assert.equal(record(`piece-transfers/${resource}/messages`), null);
  assert.equal(record("tasks"), null);
  assert.equal(record("tasks", "GET", 403)?.outcome, "DENIED");
  assert.equal(record("tasks", "POST", 500)?.outcome, "ERROR");
  assert.equal(record("tasks", "DELETE", 204)?.outcome, "SUCCESS");
  const hash = "a".repeat(64);
  assert.deepEqual(record(`files/exports/${hash}/${resource}`)?.resourceIds, [hash, resource]);
});

test("does not attribute anonymous or invalid credentials, and handles authenticated login", () => {
  const input = { url: "/api/v1/auth/login", method: "POST", status: 200 };
  assert.equal(buildAuditRecord(input), null);
  assert.equal(buildAuditRecord({ ...input, actor: { ...actor, role: "INVALID" } }), null);
  assert.equal(buildAuditRecord({ ...input, actor: { ...actor, tenantId: "bad" } }), null);
  assert.equal(buildAuditRecord({ ...input, actor })?.module, "auth");
  assert.equal(record("auth/refresh", "POST"), null);
});

test("HTTP middleware records the final response and trusted actor exactly once without sensitive input", async (t) => {
  const app = express();
  const events: AuditRecord[] = [];
  app.use(express.json());
  app.use("/api/v1", createAuditMiddleware(event => events.push(event)));
  app.patch("/api/v1/tasks/:id", (_req, res) => {
    // The authenticated actor is set by the server, not by the request.
    res.locals.auditActor = actor;
    res.setHeader("X-Request-ID", "11111111-1111-1111-1111-111111111111");
    res.status(403).json({ success: false });
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const endpoint = server.address();
  assert.ok(endpoint && typeof endpoint !== "string");
  const response = await fetch(`http://127.0.0.1:${endpoint.port}/api/v1/tasks/${resource}?token=secret-query`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "x-tenant-slug": otherTenant },
    body: JSON.stringify({ tenantId: otherTenant, password: "secret-body" }),
  });
  assert.equal(response.status, 403);
  await response.json();
  assert.equal(events.length, 1);
  assert.equal(events[0]?.tenantId, actor.tenantId);
  assert.equal(events[0]?.outcome, "DENIED");
  assert.equal(events[0]?.requestId, "11111111-1111-1111-1111-111111111111");
  assert.deepEqual(events[0]?.resourceIds, [resource]);
  assert.doesNotMatch(JSON.stringify(events), /secret-query|secret-body|password/);
});
