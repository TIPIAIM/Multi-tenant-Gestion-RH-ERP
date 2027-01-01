import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import type { TenantDocument } from "../src/modules/tenants/tenant.types.js";
import type { RoadmapActor } from "../src/modules/roadmaps/roadmap.access.js";
import type { TaskActor } from "../src/modules/tasks/task.access.js";

// Exercise the real access policy and service functions without a live database.
Object.assign(process.env, {
  NODE_ENV: "development",
  WEB_URL: "http://localhost:5173",
  MONGODB_URI: "mongodb://127.0.0.1:27017/isolated_service_tests",
  JWT_ACCESS_SECRET: "isolated-service-test-access-secret-only",
  JWT_REFRESH_SECRET: "isolated-service-test-refresh-secret-only",
  JWT_ACCESS_EXPIRES_IN: "1h",
  JWT_REFRESH_EXPIRES_IN: "1h",
  AGENT_CONTRACT_ALERT_SCHEDULER: "false",
});
mongoose.set("bufferCommands", false);

const { RoadmapModel } = await import("../src/modules/roadmaps/roadmap.model.js");
const { TaskModel, TaskSequenceModel, TaskActivityModel } = await import("../src/modules/tasks/task.models.js");
const roadmapService = await import("../src/modules/roadmaps/roadmap.service.js");
const taskService = await import("../src/modules/tasks/task.base.service.js");
const { listRoadmapsQuerySchema } = await import("../src/modules/roadmaps/roadmap.schema.js");
const { createTaskSchema, listTasksQuerySchema, taskBoardQuerySchema } = await import("../src/modules/tasks/task.schema.js");
const { resolveRoadmapActor, requireOwnRoadmapOwner, getRoadmapScopeFilter } = await import("../src/modules/roadmaps/roadmap.access.js");
const { noticeAudience } = await import("../src/modules/auth/workspace-notice-policy.js");
const { UserModel } = await import("../src/modules/users/user.model.js");
const { AgentModel } = await import("../src/modules/agents/agent.model.js");
const { OrganizationUnitModel } = await import("../src/modules/organisation/organization.model.js");

const oid = () => new Types.ObjectId();
const tenant = { _id: oid() } as TenantDocument;
const otherTenant = oid();
const directionId = oid();
const otherDirection = oid();
const [serviceA, serviceB, serviceC] = [oid(), oid(), oid()];
const departmentHead = { userId: oid(), fullName: "Chef de département", role: "DIRECTION", directionId, isConfigured: true } as const;
const manager = (serviceId: Types.ObjectId, agentId = oid()): TaskActor & RoadmapActor => ({
  userId: oid(), fullName: "Chef de service", role: "SERVICE_MANAGER",
  directionId, serviceId, agentId, isConfigured: true,
});
const a = manager(serviceA);
// Even a shared/stale personal Agent link must not override the service boundary.
const b = manager(serviceB, a.agentId);
const c = manager(serviceC);
const admin = { userId: oid(), fullName: "Admin", role: "TENANT_ADMIN", isConfigured: true } as const;
const fixtures = [
  { tenantId: tenant._id, directionId, serviceId: serviceA, agentId: a.agentId!, title: "Activité confidentielle A" },
  { tenantId: tenant._id, directionId, serviceId: serviceB, agentId: b.agentId!, title: "Activité confidentielle B" },
  { tenantId: tenant._id, directionId, serviceId: serviceC, agentId: c.agentId!, title: "Activité confidentielle C" },
  { tenantId: tenant._id, directionId: otherDirection, serviceId: oid(), agentId: oid(), title: "Activité autre département" },
  { tenantId: otherTenant, directionId, serviceId: serviceA, agentId: a.agentId!, title: "Activité autre entreprise" },
];
const roadmaps = fixtures.map((record, index) => new RoadmapModel({
  ...record, reference: "FDR-" + index, ownerRole: "SERVICE_MANAGER",
  calendarYear: 2027, createdByUserId: oid(), items: [],
}));
const tasks = fixtures.map((record, index) => new TaskModel({
  ...record, reference: "TASK-" + index, assignedToAgentId: record.agentId,
  createdByUserId: departmentHead.userId, status: "TODO", kpis: [],
}));

type Filter = Record<string, any>;
// Minimal query evaluator for the Mongo predicates issued by these endpoints.
function matches(record: any, filter: Filter): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === "$and") return expected.every((part: Filter) => matches(record, part));
    if (key === "$or") return expected.some((part: Filter) => matches(record, part));
    const actual = record[key];
    if (expected instanceof RegExp) return expected.test(String(actual ?? ""));
    if (expected instanceof Types.ObjectId) return String(actual) === String(expected);
    if (expected && typeof expected === "object") {
      return Object.entries(expected).every(([operator, operand]) => {
        if (operator === "$nin") return !(operand as unknown[]).includes(actual);
        if (operator === "$lt") return actual != null && actual < (operand as Date);
        if (operator === "$gte") return actual != null && actual >= (operand as Date);
        if (operator === "$lte") return actual != null && actual <= (operand as Date);
        throw new Error("Unsupported query predicate: " + operator);
      });
    }
    return String(actual) === String(expected);
  });
}
function query<T>(value: T) {
  return {
    select: () => query(value), sort: () => query(value), skip: () => query(value),
    limit: () => query(value), lean: () => query(value), exec: async () => value,
  };
}
const forbidden = { statusCode: 403 };

test("department head creates a task in the actual assignee's service, not a client-selected scope", async (t) => {
  t.mock.method(AgentModel, "findOne", (filter: Filter) => {
    assert.deepEqual(filter, { _id: String(a.agentId), tenantId: tenant._id, employmentStatus: "ACTIVE" });
    return query({ _id: a.agentId, directionId, serviceId: serviceA });
  });
  t.mock.method(OrganizationUnitModel, "exists", async (filter: Filter) => {
    assert.equal(String(filter.tenantId), String(tenant._id));
    assert.equal(filter.status, "ACTIVE");
    return String(filter._id) === String(directionId) ||
      (String(filter._id) === String(serviceA) && String(filter.parentId) === String(directionId));
  });
  t.mock.method(TaskSequenceModel, "findOneAndUpdate", () => query({ value: 1 }));
  let created: InstanceType<typeof TaskModel> | undefined;
  t.mock.method(TaskModel, "create", async (data: Filter) => (created = new TaskModel(data)));
  t.mock.method(TaskActivityModel, "create", async () => ({}));
  const result = await taskService.createTask(tenant, departmentHead, createTaskSchema.parse({
    title: "Tâche du département destinée au service A",
    directionId: String(directionId), serviceId: String(serviceB),
    assignedToAgentId: String(a.agentId),
  }));
  assert.equal(result.serviceId, String(serviceA));
  assert.equal(result.createdByUserId, String(departmentHead.userId));
  t.mock.method(TaskModel, "findOne", (filter: Filter) => query(created && matches(created, filter) ? created : null));
  assert.equal((await taskService.getTaskById(tenant, a, result.id)).id, result.id);
  await assert.rejects(taskService.getTaskById(tenant, b, result.id), forbidden);
  await assert.rejects(taskService.getTaskById(tenant, c, result.id), forbidden);
});

test("three sibling services: list, search, counters and direct task/roadmap access are isolated", async (t) => {
  for (const [model, records] of [[RoadmapModel, roadmaps], [TaskModel, tasks]] as const) {
    t.mock.method(model, "find", (filter: Filter) => query(records.filter((record) => matches(record, filter))));
    t.mock.method(model, "findOne", (filter: Filter) => query(records.find((record) => matches(record, filter)) ?? null));
    t.mock.method(model, "countDocuments", (filter: Filter) => query(records.filter((record) => matches(record, filter)).length));
  }
  t.mock.method(RoadmapModel, "aggregate", (pipeline: { $match: Filter }[]) => {
    const total = roadmaps.filter((record) => matches(record, pipeline[0]!.$match)).length;
    return query([{ rows: [{ _id: "DRAFT", count: total }], summary: [{ total, averageProgress: 0 }] }]);
  });

  for (const [index, actor] of [a, b, c].entries()) {
    for (const search of [undefined, "Activité"]) {
      const listedTasks = await taskService.listTasks(tenant, actor, listTasksQuerySchema.parse({ search }));
      const listedRoadmaps = await roadmapService.listRoadmaps(tenant, actor, listRoadmapsQuerySchema.parse({ search }));
      assert.deepEqual(listedTasks.items.map((task) => task.id), [tasks[index]!.id]);
      assert.deepEqual(listedRoadmaps.items.map((roadmap) => roadmap.id), [roadmaps[index]!.id]);
      assert.equal(listedTasks.pagination.total, 1);
      assert.equal(listedRoadmaps.pagination.total, 1);
    }
    assert.equal((await taskService.getTaskStats(tenant, actor)).total, 1);
    assert.equal((await roadmapService.getRoadmapStats(tenant, actor)).total, 1);
    const board = await taskService.getTaskBoard(tenant, actor, taskBoardQuerySchema.parse({ search: "Activité" }));
    assert.deepEqual(board.columns.TODO.map((task) => task.id), [tasks[index]!.id]);
    assert.equal((await taskService.getTaskById(tenant, actor, tasks[index]!.id)).id, tasks[index]!.id);
    assert.equal((await roadmapService.getRoadmapById(tenant, actor, roadmaps[index]!.id)).id, roadmaps[index]!.id);

    for (const other of [0, 1, 2, 3].filter((other) => other !== index)) {
      const taskId = tasks[other]!.id;
      const roadmapId = roadmaps[other]!.id;
      await assert.rejects(taskService.getTaskById(tenant, actor, taskId), forbidden);
      await assert.rejects(taskService.listTaskActivities(tenant, actor, taskId, 10), forbidden);
      await assert.rejects(taskService.listTaskComments(tenant, actor, taskId), forbidden);
      await assert.rejects(taskService.getTaskKpiFileForDownload(tenant, actor, taskId, String(oid())), forbidden);
      await assert.rejects(roadmapService.getRoadmapById(tenant, actor, roadmapId), forbidden);
      await assert.rejects(roadmapService.listRoadmapActivities(tenant, actor, roadmapId, 10), forbidden);
      await assert.rejects(roadmapService.getKpiFile(tenant, actor, roadmapId, String(oid())), forbidden);
    }
    await assert.rejects(taskService.getTaskById(tenant, actor, tasks[4]!.id), { statusCode: 404 });
    await assert.rejects(roadmapService.getRoadmapById(tenant, actor, roadmaps[4]!.id), { statusCode: 404 });
  }
  for (const actor of [departmentHead, admin]) {
    const expected = actor.role === "DIRECTION" ? 3 : 4;
    assert.equal((await taskService.listTasks(tenant, actor, listTasksQuerySchema.parse({ search: "Activité" }))).pagination.total, expected);
    assert.equal((await roadmapService.listRoadmaps(tenant, actor, listRoadmapsQuerySchema.parse({ search: "Activité" }))).pagination.total, expected);
  }
});

test("roadmap scope and notifications prioritize actual managed service; missing scope is denied", async (t) => {
  t.mock.method(UserModel, "findOne", () => query({ _id: a.userId, role: a.role, agentId: a.agentId }));
  t.mock.method(AgentModel, "findOne", () => query({ _id: a.agentId, directionId: otherDirection, serviceId: serviceB }));
  t.mock.method(OrganizationUnitModel, "findOne", (filter: Filter) => {
    assert.deepEqual(filter, { tenantId: tenant._id, managerUserId: a.userId, type: "SERVICE", status: "ACTIVE" });
    return query({ _id: serviceA, parentId: directionId });
  });
  const resolved = await resolveRoadmapActor(tenant, String(a.userId));
  assert.deepEqual(getRoadmapScopeFilter(resolved), { directionId, serviceId: serviceA });
  const profile = { _id: a.agentId, employmentStatus: "ACTIVE", directionId: otherDirection,
    serviceId: serviceB, managedDirectionId: directionId, managedServiceId: serviceA };
  for (const module of ["tasks", "roadmaps"] as const) {
    assert.deepEqual(noticeAudience(module, "SERVICE_MANAGER", profile), { directionId, serviceId: serviceA });
    assert.equal(noticeAudience(module, "SERVICE_MANAGER", { ...profile, managedServiceId: undefined }), null);
  }
  assert.throws(() => getRoadmapScopeFilter({ ...resolved, serviceId: null }), forbidden);
  assert.throws(() => requireOwnRoadmapOwner({ ...resolved, serviceId: null }), { statusCode: 400 });
});
