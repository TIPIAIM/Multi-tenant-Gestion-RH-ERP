import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { performanceScope, taskKpiEvidenceExpression } from "../src/modules/dashboard/performance.policy.js";
import { taskTrackingPipeline, roadmapTrackingPipeline, trackingResultPipeline, trackingQuerySchema, escapeTrackingSearch } from "../src/modules/dashboard/kpi-tracking.policy.js";
import type { RoadmapActor } from "../src/modules/roadmaps/roadmap.access.js";

const id = (char: string) => new Types.ObjectId(char.repeat(24));
const tenantId = id("a"), directionId = id("b"), serviceId = id("c"), agentId = id("d"), userId = id("e");
const actor: RoadmapActor = { role: "SERVICE_MANAGER", userId, agentId, directionId, serviceId, fullName: "Service A" };
const now = new Date("2027-01-02T12:00:00Z");
test("KPI aggregation restricts all sources to authorized tenant and organizational scope", () => {
  for (const role of ["TENANT_ADMIN", "RH_MANAGER", "DIRECTION", "SERVICE_MANAGER", "AGENT"] as const) {
    const scope = performanceScope({ ...actor, role });
    for (const [pipeline, filter] of [[taskTrackingPipeline(tenantId, scope.tasks!), scope.tasks], [roadmapTrackingPipeline(tenantId, scope.roadmaps!), scope.roadmaps]] as const) {
      const match = (pipeline[0] as any).$match;
      assert.equal(match.tenantId, tenantId);
      for (const [key, value] of Object.entries(filter!)) assert.deepEqual(match[key], value);
      if (role === "SERVICE_MANAGER") assert.equal(match.serviceId, serviceId);
      if (role === "AGENT") assert.ok(match.assignedToAgentId || match.createdByUserId);
    }
  }
  assert.equal(performanceScope({ ...actor, serviceId: null }).tasks, null);
});
test("task evidence distinguishes optional, absent, submitted; numeric zero is valid; raw values are not projected", () => {
  const projection = (taskTrackingPipeline(tenantId, {})[2] as any).$project;
  const rules = projection.state.$switch;
  assert.equal(rules.branches[0].then, "NO_KPI");
  assert.deepEqual(rules.branches[1].case, taskKpiEvidenceExpression("$kpis"));
  assert.equal(rules.branches[1].then, "SUBMITTED");
  assert.deepEqual(rules.branches[1].case.$switch.branches[1].then, { $isNumber: "$kpis.resultNumber" });
  assert.equal(rules.branches[2].then, "MISSING");
  assert.equal(rules.default, "OPTIONAL_MISSING");
  for (const field of ["kpis", "resultNumber", "resultText", "file", "storagePath", "submittedByUserId"]) assert.equal(projection[field], undefined);
});
test("roadmap objective review statuses are authoritative and evidence remains private", () => {
  const pipeline = roadmapTrackingPipeline(tenantId, {});
  assert.deepEqual((pipeline[0] as any).$match.status.$in, ["APPROVED", "CLOSED"]);
  const projection = (pipeline[3] as any).$project;
  assert.deepEqual(projection.state.$switch.branches.map((branch: any) => branch.then), ["VALIDATED", "PENDING_REVIEW", "NEEDS_DISCUSSION"]);
  assert.equal(projection.state.$switch.default, "MISSING");
  assert.deepEqual(projection.done, { $eq: ["$items.status", "DONE"] });
  for (const field of ["items", "review", "kpiText", "kpiFile", "storagePath"]) assert.equal(projection[field], undefined);
});
test("server filtering, bounded pagination, literal search and deadline states", () => {
  assert.throws(() => trackingQuerySchema.parse({ tenantId: "elsewhere" }));
  assert.throws(() => trackingQuerySchema.parse({ limit: 51 }));
  assert.throws(() => trackingQuerySchema.parse({ page: 0 }));
  assert.throws(() => trackingQuerySchema.parse({ q: "a".repeat(101) }));
  const query = trackingQuerySchema.parse({ q: "(a.*)", state: "ACTION", deadline: "SOON", page: "2", limit: "20" });
  const pipeline = trackingResultPipeline(query, now);
  const rules = (pipeline[0] as any).$addFields.dueState.$switch.branches;
  assert.equal(rules[0].then, "DONE");
  assert.equal(rules[2].then, "OVERDUE");
  assert.deepEqual(rules[3].case.$lte, ["$dueAt", new Date(+now + 48 * 3600000)]);
  const match = (pipeline[1] as any).$match;
  assert.equal(match.dueState, "SOON");
  const escaped = escapeTrackingSearch(query.q);
  assert.equal(new RegExp(escaped).test("(a.*)"), true);
  assert.equal(new RegExp(escaped).test("aaaa"), false);
  assert.deepEqual(match.$or[0].title, { $regex: escaped, $options: "i" });
  const facet = (pipeline[2] as any).$facet;
  assert.deepEqual(facet.items[0].$match.state.$in, ["MISSING", "PENDING_REVIEW", "NEEDS_DISCUSSION"]);
  assert.deepEqual(facet.items.find((stage: any) => stage.$skip), { $skip: 20 });
  assert.deepEqual(facet.items.find((stage: any) => stage.$limit), { $limit: 20 });
  assert.equal(facet.counts[0].$group._id, "$state");
});

test("three sibling services receive separately scoped task and roadmap branches; disabled modules are not queried", async t => {
  Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/kpi_tracking_test", JWT_ACCESS_SECRET: "tracking-test-access-secret-only", JWT_REFRESH_SECRET: "tracking-test-refresh-secret-only", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h" });
  const { getKpiTracking } = await import("../src/modules/dashboard/kpi-tracking.service.js");
  const { TaskModel } = await import("../src/modules/tasks/task.models.js");
  const { RoadmapModel } = await import("../src/modules/roadmaps/roadmap.model.js");
  const { UserModel } = await import("../src/modules/users/user.model.js");
  const { AgentModel } = await import("../src/modules/agents/agent.model.js");
  const { OrganizationUnitModel } = await import("../src/modules/organisation/organization.model.js");
  const { TenantSettingsModel } = await import("../src/modules/settings/settings.model.js");
  const { buildDefaultTenantSettings } = await import("../src/modules/settings/settings.defaults.js");
  const tenant = { _id: tenantId } as import("../src/modules/tenants/tenant.types.js").TenantDocument;
  const services = [serviceId, id("1"), id("2")], accounts = [userId, id("3"), id("4")], agents = [agentId, id("5"), id("6")];
  let current = 0, taskCalls = 0, roadmapCalls = 0, expectUnion = true;
  const query = <T>(value: T): any => ({ select: () => query(value), lean: () => query(value), option: () => query(value), maxTimeMS: () => query(value), exec: async () => value });
  t.mock.method(TenantSettingsModel, "findOne", () => query({ active: buildDefaultTenantSettings() }));
  t.mock.method(UserModel, "findOne", (filter: any) => { assert.equal(filter.tenantId, tenantId); return query({ _id: accounts[current], agentId: agents[current], role: "SERVICE_MANAGER", fullName: "Test" }); });
  t.mock.method(AgentModel, "findOne", () => query({ _id: agents[current], directionId, serviceId: services[current] }));
  t.mock.method(OrganizationUnitModel, "findOne", () => query({ _id: services[current], parentId: directionId }));
  t.mock.method(AgentModel, "find", (filter: any) => { assert.equal(filter.tenantId, tenantId); assert.equal(filter.serviceId, services[current]); assert.deepEqual(filter._id.$in, [agents[current]]); return query([{ _id: agents[current], firstName: "Service", lastName: String(current) }]); });
  function assertScope(pipeline: any[]) {
    assert.equal(pipeline[0].$match.tenantId, tenantId);
    assert.equal(pipeline[0].$match.directionId, directionId);
    assert.equal(pipeline[0].$match.serviceId, services[current]);
  }
  const result = () => query([{ counts: [{ _id: "MISSING", count: 1 }], total: [{ count: 1 }], items: [{ title: "Objectif " + current, ownerAgentId: agents[current], ownerName: null }] }]);
  t.mock.method(TaskModel, "aggregate", (pipeline: any[]) => {
    taskCalls++; assertScope(pipeline);
    const union = pipeline.find(stage => stage.$unionWith)?.$unionWith;
    if (expectUnion) { assert.equal(union.coll, RoadmapModel.collection.name); assertScope(union.pipeline); }
    else assert.equal(union, undefined);
    return result();
  });
  t.mock.method(RoadmapModel, "aggregate", (pipeline: any[]) => { roadmapCalls++; assertScope(pipeline); return result(); });
  for (current = 0; current < 3; current++) {
    const data = await getKpiTracking(tenant, String(accounts[current]), trackingQuerySchema.parse({}), now);
    assert.equal(data.scope, "service"); assert.equal(data.counts.MISSING, 1); assert.equal(data.total, 1);
    assert.equal(data.items[0]?.title, "Objectif " + current); assert.equal(data.items[0]?.ownerName, "Service " + current);
    assert.equal("ownerAgentId" in data.items[0]!, false);
  }
  current = 0; expectUnion = false;
  const disabled = { ...tenant, saasModuleAccess: { roadmaps: false } } as typeof tenant;
  const data = await getKpiTracking(disabled, String(accounts[current]), trackingQuerySchema.parse({}), now);
  assert.equal(data.enabled.roadmaps, false);
  const before = taskCalls;
  const forbidden = await getKpiTracking(disabled, String(accounts[current]), trackingQuerySchema.parse({ source: "ROADMAP" }), now);
  assert.equal(forbidden.total, 0); assert.equal(taskCalls, before); assert.equal(roadmapCalls, 0);
  await getKpiTracking(tenant, String(accounts[current]), trackingQuerySchema.parse({ source: "ROADMAP" }), now);
  assert.equal(roadmapCalls, 1);
});
