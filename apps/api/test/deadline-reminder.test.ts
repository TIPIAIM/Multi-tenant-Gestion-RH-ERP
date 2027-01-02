import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { HOUR_MS, deadlineStage, isDeadlineKey, personalRoadmapDeadlineFilter, personalTaskDeadlineFilter, selectDeadlineReminders, type DeadlineCandidate } from "../src/modules/auth/deadline-reminder-policy.js";
import type { RoadmapActor } from "../src/modules/roadmaps/roadmap.access.js";

const now = Date.parse("2027-01-02T00:00:00Z");
const id = (char: string) => new Types.ObjectId(char.repeat(24));
const userId = id("a"), agentId = id("b"), directionId = id("c"), serviceId = id("d");
const actor: RoadmapActor = { userId, agentId, directionId, serviceId, role: "SERVICE_MANAGER", fullName: "Test" };
const task = (hours: number): DeadlineCandidate => ({
  kind: "task", resourceId: String(id("e")), title: "Tâche", reference: "T-1", dueDate: new Date(now + hours * HOUR_MS),
});
const objective = (hours: number): DeadlineCandidate => ({
  kind: "roadmap", resourceId: String(id("f")), itemId: String(id("1")), title: "Objectif", reference: "FR-1", dueDate: new Date(now + hours * HOUR_MS),
});

test("deadline reminders switch exactly at 48h and 24h, exclude expired or invalid dates", () => {
  for (const hours of [49, 48.001, 0, -1]) assert.equal(deadlineStage(task(hours).dueDate, now), null);
  assert.equal(deadlineStage(task(48).dueDate, now), 48);
  assert.equal(deadlineStage(task(24.001).dueDate, now), 48);
  assert.equal(deadlineStage(task(24).dueDate, now), 24);
  assert.equal(deadlineStage(task(.001).dueDate, now), 24);
  assert.equal(deadlineStage("not a date", now), null);
  assert.equal(deadlineStage("2027-02-30", Date.parse("2027-03-01T00:00:00Z")), null);
  assert.equal(deadlineStage("2027-01-04", now), 48);
  assert.equal(deadlineStage("2027-01-03", now), 24);
});

test("acknowledgments are distinct for each objective, deadline and threshold", () => {
  const candidates = [task(48), objective(48), { ...objective(48), itemId: String(id("2")) }];
  const first = selectDeadlineReminders(candidates, now);
  assert.equal(first.length, 3);
  assert.ok(first.every(item => item.stage === 48 && isDeadlineKey(item.key)));
  const hidden = new Set([first[0]!.key]);
  assert.equal(selectDeadlineReminders(candidates, now, hidden).length, 2);
  const next = selectDeadlineReminders(candidates, now + 24 * HOUR_MS, hidden);
  assert.equal(next.length, 3);
  assert.ok(next.every(item => item.stage === 24 && !hidden.has(item.key)));
  assert.equal(selectDeadlineReminders(candidates, now + 48 * HOUR_MS, hidden).length, 0);
  const shifted = { ...objective(48), dueDate: new Date(now + 36 * HOUR_MS) };
  assert.notEqual(selectDeadlineReminders([shifted], now)[0]!.key, selectDeadlineReminders([objective(48)], now)[0]!.key);
  assert.equal(isDeadlineKey("arbitrary client value"), false);
});

test("simultaneous reminders are ordered by imminent deadline; late login shows only current stage", () => {
  const reminders = selectDeadlineReminders([task(40), objective(14)], now);
  assert.deepEqual(reminders.map(item => [item.kind, item.stage]), [["roadmap", 24], ["task", 48]]);
  assert.equal(new Set(reminders.map(item => item.key)).size, 2);
});

test("task reminders always target assigned Agent and never a manager's entire perimeter", () => {
  for (const role of ["TENANT_ADMIN", "RH_MANAGER", "DIRECTION", "SERVICE_MANAGER", "AGENT"] as const) {
    const scope = personalTaskDeadlineFilter({ ...actor, role });
    assert.equal(scope?.assignedToAgentId, agentId);
    assert.equal(scope?.serviceId, role === "SERVICE_MANAGER" ? serviceId : undefined);
    assert.equal(scope?.directionId, role === "SERVICE_MANAGER" || role === "DIRECTION" ? directionId : undefined);
    assert.equal(personalTaskDeadlineFilter({ ...actor, role, agentId: undefined }), null);
  }
  assert.equal(personalTaskDeadlineFilter({ ...actor, serviceId: null }), null);
  assert.equal(personalTaskDeadlineFilter({ ...actor, role: "AGENT", directionId: undefined }), null);
});

test("roadmap reminders are limited to the author or the explicitly targeted service manager", () => {
  const own = { createdByUserId: userId, assignedToUserId: null };
  assert.deepEqual(personalRoadmapDeadlineFilter(actor), { directionId, serviceId, $or: [own, { assignedToUserId: userId }] });
  assert.deepEqual(personalRoadmapDeadlineFilter({ ...actor, role: "DIRECTION", agentId: undefined }), { ...own, directionId });
  assert.deepEqual(personalRoadmapDeadlineFilter({ ...actor, role: "RH_MANAGER" }), own);
  assert.deepEqual(personalRoadmapDeadlineFilter({ ...actor, role: "TENANT_ADMIN" }), own);
  assert.deepEqual(personalRoadmapDeadlineFilter({ ...actor, role: "AGENT" }), { ...own, agentId });
  assert.equal(personalRoadmapDeadlineFilter({ ...actor, role: "AGENT", agentId: undefined }), null);
  assert.equal(personalRoadmapDeadlineFilter({ ...actor, serviceId: null }), null);
  const another = id("2");
  assert.deepEqual(personalRoadmapDeadlineFilter({ ...actor, userId: another }), {
    directionId, serviceId, $or: [{ createdByUserId: another, assignedToUserId: null }, { assignedToUserId: another }],
  });
});


test("repository uses server-side tenant, identity, status and dates; acknowledgment persists only for the recipient", async t => {
  // No connection to a real DB; exercise the real service with isolated model methods.
  Object.assign(process.env, {
    NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/deadline_test",
    JWT_ACCESS_SECRET: "deadline-test-access-secret-only-32chars", JWT_REFRESH_SECRET: "deadline-test-refresh-secret-only-32chars",
    JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h",
  });
  const { default: mongoose } = await import("mongoose");
  const { getPersonalDeadlineReminders, acknowledgeDeadlineReminder } = await import("../src/modules/auth/deadline-reminders.js");
  const { UserModel } = await import("../src/modules/users/user.model.js");
  const { AgentModel } = await import("../src/modules/agents/agent.model.js");
  const { OrganizationUnitModel } = await import("../src/modules/organisation/organization.model.js");
  const { TenantSettingsModel } = await import("../src/modules/settings/settings.model.js");
  const { TaskModel } = await import("../src/modules/tasks/task.models.js");
  const { RoadmapModel } = await import("../src/modules/roadmaps/roadmap.model.js");
  const { buildDefaultTenantSettings } = await import("../src/modules/settings/settings.defaults.js");
  const tenant = { _id: id("3") } as import("../src/modules/tenants/tenant.types.js").TenantDocument;
  const secondUser = id("4"), secondAgent = id("5"), secondService = id("6");
  const callTime = Date.now();
  const due = new Date(callTime + 30 * HOUR_MS);
  const dueDay = new Date(callTime + 24 * HOUR_MS).toISOString().slice(0, 10);
  const settings = buildDefaultTenantSettings();
  function query<T>(value: T): any { return { select: () => query(value), lean: () => query(value), exec: async () => value }; }
  t.mock.method(TenantSettingsModel, "findOne", (filter: any) => {
    assert.equal(filter.tenantId, tenant._id);
    return query({ active: settings });
  });
  t.mock.method(UserModel, "findOne", (filter: any) => {
    assert.equal(filter.tenantId, tenant._id);
    assert.equal(filter.isActive, true);
    const primary = String(filter._id) === String(userId);
    return query({ _id: primary ? userId : secondUser, agentId: primary ? agentId : secondAgent, role: actor.role, fullName: "Test" });
  });
  t.mock.method(AgentModel, "findOne", (filter: any) => {
    assert.equal(filter.tenantId, tenant._id);
    assert.equal(filter.employmentStatus, "ACTIVE");
    const primary = String(filter._id) === String(agentId);
    return query({ _id: primary ? agentId : secondAgent, directionId, serviceId: primary ? serviceId : secondService });
  });
  t.mock.method(OrganizationUnitModel, "findOne", (filter: any) => {
    assert.equal(filter.tenantId, tenant._id);
    assert.equal(filter.status, "ACTIVE");
    return query({ _id: String(filter.managerUserId) === String(userId) ? serviceId : secondService, parentId: directionId });
  });
  t.mock.method(TaskModel, "find", (filter: any) => {
    assert.equal(filter.tenantId, tenant._id);
    assert.equal(filter.directionId, directionId);
    assert.deepEqual(filter.status, { $in: ["TODO", "IN_PROGRESS", "BLOCKED"] });
    assert.ok(+filter.dueDate.$gt < +due && +filter.dueDate.$lte >= +due);
    const primary = filter.serviceId === serviceId;
    assert.equal(filter.assignedToAgentId, primary ? agentId : secondAgent);
    return query(primary ? [{ _id: id("e"), title: "Tâche service A", reference: "T-1", dueDate: due }] : []);
  });
  t.mock.method(RoadmapModel, "find", (filter: any) => {
    assert.equal(filter.tenantId, tenant._id);
    assert.equal(filter.directionId, directionId);
    assert.equal(filter.status, "APPROVED");
    assert.equal(filter.items.$elemMatch.status, "TODO");
    const primary = filter.serviceId === serviceId;
    const owner = primary ? userId : secondUser;
    assert.deepEqual(filter.$or, [{ createdByUserId: owner, assignedToUserId: null }, { assignedToUserId: owner }]);
    return query(primary ? [{ _id: id("f"), reference: "FR-1", items: [
      { _id: id("1"), title: "Objectif A", status: "TODO", dueDate: dueDay },
      { _id: id("2"), title: "Objectif terminé", status: "DONE", dueDate: dueDay },
      { _id: id("7"), title: "Sans échéance", status: "TODO" },
    ] }] : []);
  });
  const reads = new Set<string>();
  const model = mongoose.models.DeadlineReminderRead!;
  t.mock.method(model, "find", (filter: any) => {
    assert.equal(filter.tenantId, tenant._id);
    return query(filter.key.$in.filter((key: string) => reads.has(String(filter.userId) + key)).map((key: string) => ({ key })));
  });
  t.mock.method(model, "updateOne", async (filter: any, _update: any, options: any) => {
    assert.equal(filter.tenantId, tenant._id);
    assert.equal(options.upsert, true);
    reads.add(String(filter.userId) + filter.key);
    return {};
  });
  const first = await getPersonalDeadlineReminders(tenant, String(userId), callTime);
  assert.equal(first.length, 2);
  assert.deepEqual(new Set(first.map(item => item.title)), new Set(["Tâche service A", "Objectif A"]));
  settings.notifications.taskReminderEnabled = false;
  assert.deepEqual((await getPersonalDeadlineReminders(tenant, String(userId), callTime)).map(item => item.kind), ["roadmap"]);
  settings.notifications.taskReminderEnabled = true;
  settings.notifications.roadmapReminderEnabled = false;
  assert.deepEqual((await getPersonalDeadlineReminders(tenant, String(userId), callTime)).map(item => item.kind), ["task"]);
  settings.notifications.roadmapReminderEnabled = true;
  const key = first.find(item => item.kind === "task")!.key;
  await acknowledgeDeadlineReminder(tenant, String(secondUser), key);
  assert.equal(reads.size, 0);
  await acknowledgeDeadlineReminder(tenant, String(userId), key);
  assert.equal(reads.size, 1);
  const reread = await getPersonalDeadlineReminders(tenant, String(userId), callTime);
  assert.equal(reread.length, 1);
  assert.equal(reread[0]!.kind, "roadmap");
  assert.deepEqual(await getPersonalDeadlineReminders(tenant, String(secondUser), callTime), []);
  settings.notifications.inAppEnabled = false;
  assert.deepEqual(await getPersonalDeadlineReminders(tenant, String(userId), callTime), []);
});


test("custom reminder times preserve threshold ordering and distinct acknowledgments", () => {
  const thresholds = [72, 12, 6];
  assert.equal(deadlineStage(task(73).dueDate, now, thresholds), null);
  assert.equal(deadlineStage(task(72).dueDate, now, thresholds), 72);
  assert.equal(deadlineStage(task(12).dueDate, now, thresholds), 12);
  assert.equal(deadlineStage(task(6).dueDate, now, thresholds), 6);
  const candidate = task(72);
  const first = selectDeadlineReminders([candidate], now, new Set(), thresholds)[0]!;
  assert.equal(first.stage, 72);
  assert.ok(isDeadlineKey(first.key));
  assert.equal(selectDeadlineReminders([candidate], now+HOUR_MS, new Set([first.key]), thresholds).length, 0);
  const next = selectDeadlineReminders([candidate], now+60*HOUR_MS, new Set([first.key]), thresholds)[0]!;
  assert.equal(next.stage, 12);
  assert.notEqual(next.key, first.key);
  assert.ok(isDeadlineKey(next.key));
  assert.ok(isDeadlineKey(first.key.replace(/\|72$/, "|168")));
  assert.equal(isDeadlineKey(first.key.replace(/\|72$/, "|169")), false);
});