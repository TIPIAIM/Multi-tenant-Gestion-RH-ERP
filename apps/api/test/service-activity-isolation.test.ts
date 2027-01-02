import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import { Writable } from "node:stream";
import { v2 as cloudinary } from "cloudinary";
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
  CLOUDINARY_CLOUD_NAME: "roadmap-mock-only", CLOUDINARY_API_KEY: "mock-key", CLOUDINARY_API_SECRET: "mock-secret",
});
mongoose.set("bufferCommands", false);

const { RoadmapModel, RoadmapActivityModel } = await import("../src/modules/roadmaps/roadmap.model.js");
const { TaskModel, TaskSequenceModel, TaskActivityModel } = await import("../src/modules/tasks/task.models.js");
const roadmapService = await import("../src/modules/roadmaps/roadmap.service.js");
const taskService = await import("../src/modules/tasks/task.base.service.js");
const { listRoadmapsQuerySchema, createRoadmapSchema, updateRoadmapSchema } = await import("../src/modules/roadmaps/roadmap.schema.js");
const { createTaskSchema, listTasksQuerySchema, taskBoardQuerySchema } = await import("../src/modules/tasks/task.schema.js");
const { resolveRoadmapActor, requireOwnRoadmapOwner, getRoadmapScopeFilter, canSubmitRoadmap, canSubmitRoadmapKpi, canReviewRoadmap, canReviewRoadmapKpi, getRequiredApprovalTypes, toPublicRoadmapScope } = await import("../src/modules/roadmaps/roadmap.access.js");
const { noticeAudience, noticeTarget } = await import("../src/modules/auth/workspace-notice-policy.js");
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

test("previously delegated roadmaps remain readable and their KPI lifecycle is preserved", async (t) => {
  // A pre-existing record, not a new delegation through the application.
  const created = new RoadmapModel({
    tenantId: tenant._id, agentId: a.agentId, directionId, serviceId: serviceA,
    ownerRole: "SERVICE_MANAGER", assignedToUserId: a.userId,
    assignedToName: a.fullName, assignedServiceName: "Service A",
    assignedDirectionName: "Département A", createdByUserId: departmentHead.userId,
    reference: "FDR-2027-0001", title: "Plan du service A", calendarYear: 2027,
    status: "DRAFT", itemCount: 2, items: [
      { title: "Mettre à jour le registre", kpiLabel: "Registre validé" },
      { title: "Publier le bilan", kpiLabel: "Bilan joint" },
    ],
  });
  t.mock.method(RoadmapModel.prototype, "save", async function () { return this; });
  const activities: Filter[] = [];
  t.mock.method(RoadmapActivityModel, "create", async (record: Filter) => { activities.push(record); return {}; });
  t.mock.method(RoadmapModel, "findOne", (filter: Filter) => query(matches(created, filter) ? created : null));
  const draft = await roadmapService.getRoadmapById(tenant, departmentHead, created.id);
  assert.equal(draft.createdByUserId, String(departmentHead.userId));
  assert.equal(draft.assignedToUserId, String(a.userId));
  assert.equal(draft.serviceId, String(serviceA));
  assert.equal(draft.ownerRole, "SERVICE_MANAGER");
  assert.equal(draft.permissions.canEdit, true);
  assert.equal((await roadmapService.getRoadmapById(tenant, a, draft.id)).permissions.canEdit, false);
  await assert.rejects(roadmapService.getRoadmapById(tenant, b, draft.id), forbidden);
  await assert.rejects(roadmapService.getRoadmapById(tenant, c, draft.id), forbidden);
  const linkedAgent = { ...a, role: "AGENT" } as const;
  await assert.rejects(roadmapService.getRoadmapById(tenant, linkedAgent, draft.id), forbidden);
  assert.equal(noticeTarget("roadmaps", { data: { roadmap: draft } }).recipientAgentId, undefined);
  assert.equal(String(noticeTarget("roadmaps", { data: { roadmap: draft } }).serviceId), String(serviceA));

  const itemId = draft.items[0]!.id;
  await assert.rejects(roadmapService.submitItemKpi(tenant, a, draft.id, itemId, { kpiText: "Test" }), {statusCode: 400});
  await roadmapService.submitRoadmap(tenant, departmentHead, draft.id);
  assert.equal(canReviewRoadmap(departmentHead, created!), true);
  assert.equal(canReviewRoadmap(a, created!), false);
  await roadmapService.approveRoadmap(tenant, departmentHead, draft.id, {});
  assert.equal(canSubmitRoadmapKpi(departmentHead, created!), false);
  assert.equal(canSubmitRoadmapKpi(a, created!), true);
  assert.equal(canSubmitRoadmapKpi({ ...a, userId: oid() }, created!), false);
  await assert.rejects(roadmapService.submitItemKpi(tenant, departmentHead, draft.id, itemId, { kpiText: "Usurpation" }), forbidden);
  await assert.rejects(roadmapService.submitItemKpi(tenant, b, draft.id, itemId, { kpiText: "Usurpation" }), forbidden);
  await assert.rejects(roadmapService.submitItemKpi(tenant, a, draft.id, itemId, { kpiText: undefined }), {statusCode:400});
  const submitted = await roadmapService.submitItemKpi(tenant, a, draft.id, itemId, { kpiText: "Registre terminé et contrôlé" });
  assert.equal(submitted.items[0]!.kpiText, "Registre terminé et contrôlé");
  assert.equal(submitted.items[0]!.kpiSubmittedByUserId, String(a.userId));
  assert.equal(submitted.items[0]!.reviewStatus, "PENDING_REVIEW");
  assert.equal(submitted.progressPercentage, 50);
  await assert.rejects(roadmapService.submitItemKpi(tenant, a, draft.id, itemId, { kpiText: "Modification interdite" }), {statusCode:409});
  await roadmapService.reviewItemKpi(tenant, departmentHead, draft.id, itemId, { decision: "NEEDS_DISCUSSION", comment: "Préciser" });
  const corrected = await roadmapService.submitItemKpi(tenant, a, draft.id, itemId, { kpiText: "Registre contrôlé et signé" });
  assert.equal(corrected.items[0]!.reviewStatus, "PENDING_REVIEW");
  const validated = await roadmapService.reviewItemKpi(tenant, departmentHead, draft.id, itemId, { decision: "VALIDATED", comment: undefined });
  assert.equal(validated.items[0]!.reviewStatus, "VALIDATED");
  assert.equal(validated.items[0]!.permissions.isLocked, true);
  const fileItemId = draft.items[1]!.id;
  const buffer = Buffer.from("%PDF-synthetic fixture");
  let uploads = 0;
  t.mock.method(cloudinary.uploader, "upload_stream", (options: { public_id: string; type: string; resource_type: string }, callback: (error: unknown, result: unknown) => void) => {
    uploads++;
    assert.equal(options.type, "private");
    assert.equal(options.resource_type, "raw");
    assert.ok(options.public_id.startsWith(`rh-platform/tenants/${tenant._id}/roadmaps/${draft.id}/kpi/`));
    return new Writable({ write(chunk, _encoding, done) {
      assert.deepEqual(chunk, buffer);
      done();
    }, final(done) {
      callback(null, { public_id: options.public_id, bytes: buffer.length });
      done();
    } });
  });
  const file = { originalname: "bilan.pdf", mimetype: "application/pdf", size: buffer.length, buffer } as Express.Multer.File;
  await assert.rejects(roadmapService.submitItemKpi(tenant, b, draft.id, fileItemId, { kpiText: undefined }, file), forbidden);
  assert.equal(uploads, 0);
  const fileOnly = await roadmapService.submitItemKpi(tenant, a, draft.id, fileItemId, { kpiText: undefined }, file);
  assert.equal(uploads, 1);
  assert.equal(fileOnly.items[1]!.kpiText, undefined);
  assert.equal(fileOnly.items[1]!.kpiFile?.originalFileName, "bilan.pdf");
  assert.equal(fileOnly.items[1]!.reviewStatus, "PENDING_REVIEW");
  assert.equal(fileOnly.progressPercentage, 100);
  assert.equal((await roadmapService.getKpiFile(tenant, a, draft.id, fileItemId)).originalName, "bilan.pdf");
  await assert.rejects(roadmapService.getKpiFile(tenant, b, draft.id, fileItemId), forbidden);
  assert.equal(activities.filter(event => event.action === "ITEM_COMPLETED").length, 3);
});

test("all five roles can create only for their own active profile; forged owner fields are rejected", async (t) => {
  const hr = { userId: oid(), role: "RH_MANAGER", fullName: "RH" } as const;
  for (const unconfigured of [admin, hr, { ...departmentHead, directionId: undefined }]) {
    assert.equal(toPublicRoadmapScope(unconfigured).canCreate, false);
    assert.equal("canAssignService" in toPublicRoadmapScope(unconfigured), false);
  }
  const roles: RoadmapActor[] = [
    { ...admin, agentId: oid(), directionId, serviceId: serviceA },
    { ...hr, agentId: oid(), directionId, serviceId: serviceA },
    { ...departmentHead, serviceId: null },
    a,
    { userId: oid(), fullName: "Agent", role: "AGENT", agentId: oid(), directionId, serviceId: serviceA },
  ];
  const input = createRoadmapSchema.parse({
    title: "Plan personnel annuel", calendarYear: 2027,
    items: [{ title: "Préparer le bilan", kpiLabel: "Bilan validé" }],
  });
  const created: InstanceType<typeof RoadmapModel>[] = [];
  t.mock.method(RoadmapModel, "countDocuments", () => query(created.length));
  t.mock.method(RoadmapModel.prototype, "save", async function () { return this; });
  t.mock.method(RoadmapModel, "create", async (data: Filter) => {
    const record = new RoadmapModel(data);
    await record.validate();
    created.push(record);
    return record;
  });
  t.mock.method(RoadmapActivityModel, "create", async () => ({}));
  const forbiddenInputs = [
    { targetServiceId: String(serviceB) },
    { assignedToUserId: String(b.userId) },
    { agentId: String(b.agentId), serviceId: String(serviceB) },
    { directionId: String(otherDirection) },
    { createdByUserId: String(b.userId), ownerRole: "SERVICE_MANAGER" },
  ];
  for (const actor of roles) {
    assert.equal(toPublicRoadmapScope(actor).canCreate, true);
    for (const foreign of forbiddenInputs) {
      const request = { ...input, ...foreign };
      const count = created.length;
      assert.equal(createRoadmapSchema.safeParse(request).success, false);
      assert.equal(updateRoadmapSchema.safeParse({ title: input.title, ...foreign }).success, false);
      // Even direct service calls that bypass HTTP validation fail closed.
      await assert.rejects(roadmapService.createRoadmap(tenant, actor, request as never), { statusCode: 403, code: "ROADMAP_PERSONAL_ONLY" });
      await assert.rejects(roadmapService.updateRoadmap(tenant, actor, String(oid()), { title: input.title, ...foreign } as never), { statusCode: 403, code: "ROADMAP_PERSONAL_ONLY" });
      assert.equal(created.length, count);
    }
    const own = await roadmapService.createRoadmap(tenant, actor, input);
    assert.equal(own.agentId, actor.agentId ? String(actor.agentId) : null);
    assert.equal(own.directionId, String(actor.directionId));
    assert.equal(own.serviceId, actor.serviceId ? String(actor.serviceId) : null);
    assert.equal(own.ownerRole, actor.role);
    assert.equal(own.createdByUserId, String(actor.userId));
    assert.equal(own.assignedToUserId, undefined);
  }
  for (const unconfigured of [admin, hr, { ...departmentHead, directionId: undefined }]) {
    await assert.rejects(roadmapService.createRoadmap(tenant, unconfigured, input), { statusCode: 400 });
  }
  assert.equal(created.length, roles.length);
});

test("an authenticated Direction mandate permits a personal plan without an Agent record", async (t) => {
  t.mock.method(UserModel, "findOne", (filter: Filter) => {
    assert.equal(String(filter.tenantId), String(tenant._id));
    assert.equal(filter.isActive, true);
    return query({ _id: departmentHead.userId, fullName: departmentHead.fullName, role: "DIRECTION" });
  });
  t.mock.method(AgentModel, "findOne", () => query(null));
  t.mock.method(OrganizationUnitModel, "findOne", (filter: Filter) => {
    assert.equal(String(filter.tenantId), String(tenant._id));
    assert.equal(String(filter.managerUserId), String(departmentHead.userId));
    assert.equal(filter.type, "DIRECTION");
    assert.equal(filter.status, "ACTIVE");
    return query({ _id: directionId });
  });
  const resolved = await resolveRoadmapActor(tenant, String(departmentHead.userId));
  assert.equal(toPublicRoadmapScope(resolved).canCreate, true);
  assert.equal(requireOwnRoadmapOwner(resolved).agentId, null);
  assert.equal(String(requireOwnRoadmapOwner(resolved).directionId), String(directionId));
  assert.equal(requireOwnRoadmapOwner(resolved).serviceId, null);
  assert.equal(toPublicRoadmapScope({ ...resolved, directionId: undefined }).canCreate, false);
});

test("only a personal RH roadmap is automatically approved on the author's explicit confirmation", async (t) => {
  const hr: RoadmapActor = { userId: oid(), fullName: "RH", role: "RH_MANAGER", agentId: oid(), directionId };
  const anotherRh = { ...hr, userId: oid() };
  const roles: RoadmapActor[] = [
    hr, departmentHead,
    { ...admin, agentId: oid(), directionId },
    a,
    { userId: oid(), fullName: "Agent", role: "AGENT", agentId: oid(), directionId, serviceId: serviceA },
  ];
  const input = createRoadmapSchema.parse({
    calendarYear: 2027, title: "Plan personnel annuel",
    items: [{ title: "Préparer le rapport", kpiLabel: "Rapport validé" }],
  });
  const records: InstanceType<typeof RoadmapModel>[] = [];
  const activities: Filter[] = [];
  t.mock.method(RoadmapModel, "countDocuments", () => query(records.length));
  t.mock.method(RoadmapModel.prototype, "save", async function () { await this.validate(); return this; });
  t.mock.method(RoadmapModel, "create", async (data: Filter) => {
    const record = new RoadmapModel(data);
    await record.validate();
    records.push(record);
    return record;
  });
  t.mock.method(RoadmapModel, "findOne", (filter: Filter) => query(records.find(record => matches(record, filter)) ?? null));
  t.mock.method(RoadmapActivityModel, "create", async (event: Filter) => { activities.push(event); return {}; });

  for (const actor of roles) {
    const draft = await roadmapService.createRoadmap(tenant, actor, input);
    const record = records.at(-1)!;
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.approvedAt, undefined);
    assert.equal(draft.permissions.canSubmit, true);
    const itemId = draft.items[0]!.id;
    if (actor.role === "RH_MANAGER") {
      assert.deepEqual(getRequiredApprovalTypes(record), []);
      await assert.rejects(roadmapService.submitRoadmap(tenant, anotherRh, draft.id), forbidden);
      await assert.rejects(roadmapService.submitRoadmap(tenant, { ...actor, role: "TENANT_ADMIN" }, draft.id), { code: "ROADMAP_AUTOMATIC_APPROVAL_ONLY" });
      await assert.rejects(roadmapService.submitItemKpi(tenant, actor, draft.id, itemId, { kpiText: "Test" }), { statusCode: 400 });
      const approved = await roadmapService.submitRoadmap(tenant, actor, draft.id);
      assert.equal(approved.status, "APPROVED");
      assert.ok(approved.approvedAt);
      assert.ok(approved.submittedAt);
      assert.equal(approved.hrReview, undefined);
      assert.equal(approved.permissions.canSubmit, false);
      assert.equal(approved.permissions.canEdit, false);
      assert.equal(approved.items[0]!.permissions.canSubmitKpi, true);
      const planEvents = activities.filter(event => String(event.roadmapId) === draft.id);
      assert.deepEqual(planEvents.map(event => event.action), ["CREATED", "APPROVED"]);
      assert.equal(planEvents[1]?.metadata.automatic, true);
      assert.deepEqual(planEvents[1]?.metadata.requiredApprovals, []);
      await assert.rejects(roadmapService.submitRoadmap(tenant, actor, draft.id), { statusCode: 400 });
      // The separate KPI review is unchanged: RH deposits, admin checks proof.
      await roadmapService.submitItemKpi(tenant, actor, draft.id, itemId, { kpiText: "Rapport préparé" });
      assert.equal(canReviewRoadmapKpi(admin, record), true);
      const checked = await roadmapService.reviewItemKpi(tenant, admin, draft.id, itemId, { decision: "VALIDATED", comment: undefined });
      assert.equal(checked.items[0]!.reviewStatus, "VALIDATED");
      // Previously submitted RH plans can be confirmed by their author without waiting for the admin.
      const old = await roadmapService.createRoadmap(tenant, actor, input);
      const pending = records.at(-1)!;
      pending.status = "SUBMITTED";
      assert.equal(canSubmitRoadmap(actor, pending), true);
      assert.equal(canReviewRoadmap(admin, pending), false);
      await assert.rejects(roadmapService.approveRoadmap(tenant, admin, old.id, {}), { code: "ROADMAP_AUTOMATIC_APPROVAL_ONLY" });
      await assert.rejects(roadmapService.returnRoadmap(tenant, admin, old.id, {}), { code: "ROADMAP_AUTOMATIC_APPROVAL_ONLY" });
      assert.equal((await roadmapService.submitRoadmap(tenant, actor, old.id)).status, "APPROVED");
    } else {
      assert.ok(getRequiredApprovalTypes(record).length > 0);
      const submitted = await roadmapService.submitRoadmap(tenant, actor, draft.id);
      assert.equal(submitted.status, "SUBMITTED");
      assert.equal(submitted.approvedAt, undefined);
      assert.equal(submitted.items[0]!.permissions.canSubmitKpi, false);
      if (actor.role === "DIRECTION") {
        assert.equal(submitted.agentId, null);
        const reviewed = await roadmapService.approveRoadmap(tenant, hr, draft.id, {});
        assert.equal(reviewed.status, "APPROVED");
        assert.equal(reviewed.hrReview?.reviewedByUserId, String(hr.userId));
      }
    }
  }
});
