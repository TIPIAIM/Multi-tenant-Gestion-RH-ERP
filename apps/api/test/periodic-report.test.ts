import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { reportQuerySchema, reportExportSchema, resolvePerformancePeriod } from "../src/modules/dashboard/periodic-report.policy.js";
import { emptyWork, taskPerformancePipeline, roadmapPerformancePipeline, evaluationPerformancePipeline, performanceScope } from "../src/modules/dashboard/performance.policy.js";
import type { RoadmapActor } from "../src/modules/roadmaps/roadmap.access.js";

const id = (char: string) => new Types.ObjectId(char.repeat(24));
const tenantId = id("a"), directionId = id("b"), serviceId = id("c"), agentId = id("d"), userId = id("e");
const actor: RoadmapActor = { role: "SERVICE_MANAGER", userId, agentId, directionId, serviceId, fullName: "Service A" };
const now = new Date("2027-01-02T12:00:00Z");
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);
test("calendar periods use Monday weeks, leap months, quarters and calendar years with exclusive upper bounds", () => {
  for (const [period, anchor, start, end] of [
    ["week", "2027-01-02", "2026-12-28", "2027-01-04"],
    ["week", "2027-01-04", "2027-01-04", "2027-01-11"],
    ["month", "2028-02-29", "2028-02-01", "2028-03-01"],
    ["quarter", "2027-12-31", "2027-10-01", "2028-01-01"],
    ["year", "2027-05-10", "2027-01-01", "2028-01-01"],
  ]) {
    const result = resolvePerformancePeriod(reportQuerySchema.parse({ period, anchor }), now);
    assert.equal(dateOnly(result.start), start); assert.equal(dateOnly(result.endExclusive), end);
    assert.equal(result.endInclusive, dateOnly(new Date(+result.endExclusive - 86400000)));
  }
  assert.equal(dateOnly(resolvePerformancePeriod(reportQuerySchema.parse({}), now).start), "2027-01-01");
  assert.throws(() => reportQuerySchema.parse({ anchor: "2027-02-29" }));
  assert.throws(() => reportQuerySchema.parse({ anchor: "2027-13-01" }));
  assert.throws(() => reportExportSchema.parse({ format: "html" }));
  assert.throws(() => reportQuerySchema.parse({ tenantId: "another" }));
  assert.throws(() => reportExportSchema.parse({ format: "pdf", serviceId: "another" }));
});
test("period limits apply alongside tenant/service scope, with individual roadmap item dates and evaluation end dates", () => {
  const scope = performanceScope(actor), period = resolvePerformancePeriod(reportQuerySchema.parse({ period: "month", anchor: "2027-01-02" }));
  const tasks = taskPerformancePipeline(tenantId, scope.tasks!, scope.scope, now, period);
  const roadmaps = roadmapPerformancePipeline(tenantId, scope.roadmaps!, scope.scope, now, period);
  const evaluations = evaluationPerformancePipeline(tenantId, scope.evaluations!, scope.scope, period);
  for (const pipeline of [tasks, roadmaps, evaluations]) {
    const match = (pipeline[0] as any).$match;
    assert.equal(match.tenantId, tenantId); assert.equal(match.directionId, directionId); assert.equal(match.serviceId, serviceId);
  }
  const range = { $gte: period.start, $lt: period.endExclusive };
  assert.deepEqual((tasks[0] as any).$match.dueDate, range);
  assert.deepEqual((evaluations[0] as any).$match.periodEndDate, range);
  assert.deepEqual((roadmaps[0] as any).$match.items.$elemMatch.dueDate, { $gte: "2027-01-01", $lt: "2027-02-01" });
  assert.deepEqual((roadmaps[4] as any).$match.dueAt, range);
});
function setupEnv() {
  Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/periodic_report_test", JWT_ACCESS_SECRET: "periodic-test-access-secret-only", JWT_REFRESH_SECRET: "periodic-test-refresh-secret-only", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h" });
}
test("department rollup weighs counts instead of averaging rates; PDF and Excel-compatible CSV contain scoped summary", async () => {
  setupEnv();
  const { departmentRollup } = await import("../src/modules/dashboard/periodic-report.service.js");
  const { renderPeriodicReportPdf, renderPeriodicReportCsv, csvCell } = await import("../src/modules/dashboard/periodic-report.export.js");
  const rows = [
    { id: "a:s1:-", label: "=1+1", detail: "Département A", tasks: { ...emptyWork(), total: 2, completed: 2, kpiTotal: 1, kpiDone: 1 }, roadmaps: null, evaluations: null },
    { id: "a:s2:-", label: "Service B", detail: "Département A", tasks: { ...emptyWork(), total: 8, completed: 2, overdue: 3, kpiTotal: 9, kpiDone: 3 }, roadmaps: null, evaluations: null },
    { id: "b:s3:-", label: "Service C", detail: "Département A", tasks: { ...emptyWork(), total: 5, completed: 5 }, roadmaps: null, evaluations: null },
  ];
  const departments = departmentRollup(rows);
  assert.equal(departments.length, 2); assert.equal(departments[0]?.tasks?.total, 10); assert.equal(departments[0]?.tasks?.completed, 4); assert.equal(departments[0]?.roadmaps, null);
  const report = { organization: "Entreprise fictive", period: { kind: "month" as const, start: "2027-01-01", end: "2027-01-31" }, generatedAt: now.toISOString(), basis: "États constatés à la génération.", scope: "company" as const, configured: true, enabled: { tasks: true, roadmaps: true, evaluations: false }, errors: ["roadmaps" as const], tasks: { ...emptyWork(), total: 15, completed: 9 }, roadmaps: null, evaluations: null, departments, rows };
  const csv = renderPeriodicReportCsv(report);
  assert.ok(csv.startsWith("\uFEFF")); assert.match(csv, /Par département/); assert.match(csv, /Par service/); assert.match(csv, /Objectifs/); assert.match(csv, /"'=1\+1"/);
  assert.equal(csvCell('  +formula'), '"\'  +formula"'); assert.equal(csvCell('A"B'), '"A""B"');
  assert.equal(csv.split("\r\n").filter(Boolean).length, 7);
  const pdf = await renderPeriodicReportPdf({ ...report, rows: Array.from({ length: 85 }, (_, i) => ({ ...rows[1]!, id: "row" + i, label: "Service " + i })) }, "#15375f");
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 8000);
  assert.ok((pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length > 1);
});
test("periodic reports and downloads use current authenticated service, report permission and module entitlement", async t => {
  setupEnv();
  const { getPeriodicPerformanceReport } = await import("../src/modules/dashboard/periodic-report.service.js");
  const { renderPeriodicReportCsv } = await import("../src/modules/dashboard/periodic-report.export.js");
  const { TaskModel } = await import("../src/modules/tasks/task.models.js");
  const { RoadmapModel } = await import("../src/modules/roadmaps/roadmap.model.js");
  const { EvaluationModel } = await import("../src/modules/evaluations/evaluation.model.js");
  const { UserModel } = await import("../src/modules/users/user.model.js");
  const { AgentModel } = await import("../src/modules/agents/agent.model.js");
  const { OrganizationUnitModel } = await import("../src/modules/organisation/organization.model.js");
  const { TenantSettingsModel } = await import("../src/modules/settings/settings.model.js");
  const { buildDefaultTenantSettings } = await import("../src/modules/settings/settings.defaults.js");
  const tenant = { _id: tenantId, name: "Entreprise fictive" } as import("../src/modules/tenants/tenant.types.js").TenantDocument;
  const services = [serviceId, id("1"), id("2")], accounts = [userId, id("3"), id("4")], agents = [agentId, id("5"), id("6")];
  let current = 0, calls = 0, role: "SERVICE_MANAGER" | "AGENT" = "SERVICE_MANAGER", reportsEnabled = true;
  const query = <T>(value: T): any => ({ select: () => query(value), lean: () => query(value), option: () => query(value), exec: async () => value });
  t.mock.method(TenantSettingsModel, "findOne", () => { const settings = buildDefaultTenantSettings(); settings.featureFlags.reports = reportsEnabled; return query({ active: settings }); });
  t.mock.method(UserModel, "findOne", (filter: any) => { assert.equal(filter.tenantId, tenantId); return query({ _id: accounts[current], agentId: agents[current], role, fullName: "Test" }); });
  t.mock.method(AgentModel, "findOne", () => query({ _id: agents[current], directionId, serviceId: services[current] }));
  t.mock.method(OrganizationUnitModel, "findOne", () => query({ _id: services[current], parentId: directionId }));
  t.mock.method(AgentModel, "find", (filter: any) => { assert.equal(filter.tenantId, tenantId); assert.equal(filter.serviceId, services[current]); return query([{ _id: agents[current], firstName: "Agent", lastName: String(current) }]); });
  function group(pipeline: any[]) { calls++; const match = pipeline[0].$match; assert.equal(match.tenantId, tenantId); assert.equal(match.directionId, directionId); assert.equal(match.serviceId, services[current]); return { directionId, serviceId: services[current], agentId: agents[current] }; }
  t.mock.method(TaskModel, "aggregate", (pipeline: any[]) => query([{ groups: [{ _id: group(pipeline), ...emptyWork(), total: 3, completed: 1 }], overdue: [], upcoming: [] }]));
  t.mock.method(RoadmapModel, "aggregate", (pipeline: any[]) => query([{ groups: [{ _id: group(pipeline), ...emptyWork(), total: 2, completed: 1 }], overdue: [], upcoming: [] }]));
  t.mock.method(EvaluationModel, "aggregate", (pipeline: any[]) => query([{ _id: group(pipeline), total: 1, validated: 1 }]));
  const params = reportQuerySchema.parse({ period: "quarter", anchor: "2027-01-02" });
  for (current = 0; current < 3; current++) {
    const report = await getPeriodicPerformanceReport(tenant, String(accounts[current]), params, now);
    assert.equal(report.scope, "service"); assert.deepEqual(report.departments, []); assert.equal(report.rows.length, 1);
    const csv = renderPeriodicReportCsv(report);
    assert.match(csv, new RegExp("Agent " + current));
    for (let other = 0; other < 3; other++) if (other !== current) assert.doesNotMatch(csv, new RegExp("Agent " + other));
  }
  current = 0; const before = calls;
  role = "AGENT";
  await assert.rejects(getPeriodicPerformanceReport(tenant, String(accounts[current]), params, now), /pas accès/);
  role = "SERVICE_MANAGER"; reportsEnabled = false;
  await assert.rejects(getPeriodicPerformanceReport(tenant, String(accounts[current]), params, now), /pas accès/);
  reportsEnabled = true;
  await assert.rejects(getPeriodicPerformanceReport({ ...tenant, saasModuleAccess: { reports: false } } as typeof tenant, String(accounts[current]), params, now), /pas accès/);
  assert.equal(calls, before);
});
