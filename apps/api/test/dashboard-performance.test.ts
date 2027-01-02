import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { emptyWork, sumWork, sumEvaluations, performanceScope, taskPerformancePipeline, roadmapPerformancePipeline, evaluationPerformancePipeline, mergeDueItems, type WorkGroup, type DueItem } from "../src/modules/dashboard/performance.policy.js";
import type { RoadmapActor } from "../src/modules/roadmaps/roadmap.access.js";

const id = (char: string) => new Types.ObjectId(char.repeat(24));
const tenantId = id("a"), directionId = id("b"), serviceId = id("c"), agentId = id("d"), userId = id("e");
const actor: RoadmapActor = { role: "SERVICE_MANAGER", userId, agentId, directionId, serviceId, fullName: "Service A" };
const now = new Date("2027-01-02T12:00:00Z");
test("performance scopes preserve all five role boundaries and refuse unconfigured profiles", () => {
  assert.deepEqual(performanceScope(actor), { scope: "service", configured: true, tasks: { directionId, serviceId }, roadmaps: { directionId, serviceId }, evaluations: { directionId, serviceId } });
  const sibling = id("f");
  assert.deepEqual(performanceScope({ ...actor, serviceId: sibling }).tasks, { directionId, serviceId: sibling });
  assert.deepEqual(performanceScope({ ...actor, role: "DIRECTION", agentId: undefined }), { scope: "department", configured: true, tasks: { directionId }, roadmaps: { directionId }, evaluations: { directionId } });
  for (const role of ["TENANT_ADMIN", "RH_MANAGER"] as const) assert.deepEqual(performanceScope({ ...actor, role }), { scope: "company", configured: true, tasks: {}, roadmaps: {}, evaluations: {} });
  assert.deepEqual(performanceScope({ ...actor, role: "AGENT" }), { scope: "personal", configured: true, tasks: { assignedToAgentId: agentId }, roadmaps: { agentId, assignedToUserId: null, createdByUserId: userId }, evaluations: { agentId } });
  assert.deepEqual(performanceScope({ ...actor, serviceId: null }), { scope: "service", configured: false, tasks: null, roadmaps: null, evaluations: null });
  assert.equal(performanceScope({ ...actor, role: "AGENT", agentId: undefined }).configured, false);
});
test("aggregation predicates start with tenant and role scope, exclude ineligible statuses and calculate due windows", () => {
  const s = performanceScope(actor);
  const tasks = taskPerformancePipeline(tenantId, s.tasks!, s.scope, now);
  const roadmaps = roadmapPerformancePipeline(tenantId, s.roadmaps!, s.scope, now);
  const evaluations = evaluationPerformancePipeline(tenantId, s.evaluations!, s.scope);
  const match = (pipeline: any[]) => pipeline[0].$match;
  assert.deepEqual(match(tasks), { tenantId, directionId, serviceId, status: { $in: ["TODO", "IN_PROGRESS", "BLOCKED", "COMPLETED"] } });
  assert.deepEqual(match(roadmaps), { tenantId, directionId, serviceId, status: { $in: ["APPROVED", "CLOSED"] } });
  assert.deepEqual(match(evaluations), { tenantId, directionId, serviceId, status: { $in: ["DRAFT", "SELF_REVIEWED", "MANAGER_REVIEWED", "HR_VALIDATED"] } });
  const taskFacet = (tasks.at(-1) as any).$facet;
  const roadmapFacet = (roadmaps.at(-1) as any).$facet;
  for (const facet of [taskFacet, roadmapFacet]) {
    assert.deepEqual(facet.overdue[0].$match, { done: false, dueAt: { $ne: null, $lt: now } });
    assert.deepEqual(facet.upcoming[0].$match, { done: false, dueAt: { $ne: null, $gte: now, $lte: new Date(+now + 48 * 3_600_000) } });
    assert.equal(facet.upcoming[2].$limit, 6);
    assert.equal(facet.groups[0].$group._id.agentId.$ifNull[1], null);
    assert.equal(facet.overdue[3].$project.title, 1);
    assert.equal(facet.overdue[3].$project.kpis, undefined);
  }
  assert.equal((tasks[1] as any).$project.kpiDone.$size.$filter.cond.$switch.branches.length, 3);
  assert.equal((roadmaps[3] as any).$project.kpiDone.$cond[0].$eq[1], "VALIDATED");
  assert.equal((roadmaps[3] as any).$project.dueAt.$dateFromString.onError, null);
});
test("totals are weighted by item counts, not by averaging group percentages", () => {
  const rows = [{ ...emptyWork(), total: 2, completed: 2, kpiTotal: 1, kpiDone: 1 }, { ...emptyWork(), total: 8, completed: 2, overdue: 3, kpiTotal: 9, kpiDone: 3 }];
  assert.deepEqual(sumWork(rows), { ...emptyWork(), total: 10, completed: 4, overdue: 3, kpiTotal: 10, kpiDone: 4 });
  assert.deepEqual(sumEvaluations([{ total: 3, validated: 1 }, { total: 5, validated: 3 }]), { total: 8, validated: 4 });
  assert.deepEqual(sumWork([]), emptyWork());
});
test("due list merges scoped task and goal references, sorted and bounded", () => {
  const items: DueItem[] = Array.from({ length: 9 }, (_, i) => ({ kind: i % 2 ? "task" : "roadmap", resourceId: String(i), title: "Test", reference: "A", dueAt: new Date(+now + (9 - i) * 3_600_000) }));
  const top = mergeDueItems(items.slice(0, 4), items.slice(4));
  assert.equal(top.length, 6);
  assert.equal(top[0]?.resourceId, "8");
  assert.equal(top[5]?.resourceId, "3");
});
test("performance service isolates three services, omits unauthorized sources and preserves partial results", async t => {
  Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/performance_test", JWT_ACCESS_SECRET: "performance-test-access-secret-only", JWT_REFRESH_SECRET: "performance-test-refresh-secret-only", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h" });
  const { getDashboardPerformance } = await import("../src/modules/dashboard/performance.service.js");
  const { TaskModel } = await import("../src/modules/tasks/task.models.js");
  const { RoadmapModel } = await import("../src/modules/roadmaps/roadmap.model.js");
  const { EvaluationModel } = await import("../src/modules/evaluations/evaluation.model.js");
  const { UserModel } = await import("../src/modules/users/user.model.js");
  const { AgentModel } = await import("../src/modules/agents/agent.model.js");
  const { OrganizationUnitModel } = await import("../src/modules/organisation/organization.model.js");
  const { TenantSettingsModel } = await import("../src/modules/settings/settings.model.js");
  const { buildDefaultTenantSettings } = await import("../src/modules/settings/settings.defaults.js");
  const tenant = { _id: tenantId } as import("../src/modules/tenants/tenant.types.js").TenantDocument;
  const services = [serviceId, id("1"), id("2")], accounts = [userId, id("3"), id("4")], agents = [agentId, id("5"), id("6")];
  const settings = buildDefaultTenantSettings();
  let current = 0, failRoadmap = false, roadmapCalls = 0;
  function query<T>(value: T): any { return { select: () => query(value), lean: () => query(value), option: () => query(value), exec: async () => value }; }
  t.mock.method(TenantSettingsModel, "findOne", (filter: any) => { assert.equal(filter.tenantId, tenantId); return query({ active: settings }); });
  t.mock.method(UserModel, "findOne", (filter: any) => {
    assert.equal(filter.tenantId, tenantId); assert.equal(filter.isActive, true); assert.equal(String(filter._id), String(accounts[current]));
    return query({ _id: accounts[current], agentId: agents[current], role: "SERVICE_MANAGER", fullName: "Test" });
  });
  t.mock.method(AgentModel, "findOne", (filter: any) => {
    assert.equal(filter.tenantId, tenantId); assert.equal(filter.employmentStatus, "ACTIVE");
    return query({ _id: agents[current], directionId, serviceId: services[current] });
  });
  t.mock.method(OrganizationUnitModel, "findOne", (filter: any) => {
    assert.equal(filter.tenantId, tenantId); assert.equal(filter.managerUserId, accounts[current]);
    return query({ _id: services[current], parentId: directionId });
  });
  t.mock.method(AgentModel, "find", (filter: any) => {
    assert.equal(filter.tenantId, tenantId); assert.equal(filter.serviceId, services[current]); assert.deepEqual(filter._id.$in, [agents[current]]);
    return query([{ _id: agents[current], firstName: "Agent", lastName: String(current) }]);
  });
  function scoped(pipeline: any[]) {
    assert.equal(pipeline[0].$match.tenantId, tenantId); assert.equal(pipeline[0].$match.directionId, directionId); assert.equal(pipeline[0].$match.serviceId, services[current]);
    return { directionId, serviceId: services[current]!, agentId: agents[current]! };
  }
  t.mock.method(TaskModel, "aggregate", (pipeline: any[]) => {
    const group: WorkGroup = { _id: scoped(pipeline), ...emptyWork(), total: 2, completed: 1, overdue: 1, kpiTotal: 2, kpiDone: 1 };
    return query([{ groups: [group], overdue: [{ kind: "task", resourceId: String(agents[current]), title: "Tâche " + current, reference: "T", dueAt: new Date(+now - 1000) }], upcoming: [] }]);
  });
  t.mock.method(RoadmapModel, "aggregate", (pipeline: any[]) => {
    roadmapCalls++;
    const group: WorkGroup = { _id: scoped(pipeline), ...emptyWork(), total: 3, completed: 2, kpiTotal: 3, kpiDone: 1, kpiPending: 1 };
    if (failRoadmap) return { option: () => ({ exec: async () => { throw Error("mock unavailable"); } }) };
    return query([{ groups: [group], overdue: [], upcoming: [] }]);
  });
  t.mock.method(EvaluationModel, "aggregate", (pipeline: any[]) => query([{ _id: scoped(pipeline), total: 1, validated: 1 }]));
  for (current = 0; current < 3; current++) {
    const data = await getDashboardPerformance(tenant, String(accounts[current]), now);
    assert.equal(data.scope, "service"); assert.equal(data.rows.length, 1);
    assert.equal(data.rows[0]?.label, "Agent " + current);
    assert.equal(data.overdue[0]?.title, "Tâche " + current);
    assert.equal(data.tasks?.total, 2); assert.equal(data.roadmaps?.kpiPending, 1); assert.equal(data.evaluations?.validated, 1);
  }
  current = 0;
  failRoadmap = true;
  const partial = await getDashboardPerformance(tenant, String(accounts[current]), now);
  assert.deepEqual(partial.errors, ["roadmaps"]); assert.equal(partial.roadmaps, null); assert.equal(partial.tasks?.completed, 1);
  failRoadmap = false;
  const disabled = { ...tenant, saasModuleAccess: { roadmaps: false } } as typeof tenant;
  const calls = roadmapCalls;
  const data = await getDashboardPerformance(disabled, String(accounts[current]), now);
  assert.equal(data.enabled.roadmaps, false); assert.equal(data.roadmaps, null); assert.equal(roadmapCalls, calls);
});

