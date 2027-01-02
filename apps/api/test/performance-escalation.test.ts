import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { buildDefaultTenantSettings } from "../src/modules/settings/settings.defaults.js";
import { normalizeTenantSettings } from "../src/modules/settings/settings.normalize.js";
import { settingsSectionSchemas } from "../src/modules/settings/settings.schema.js";
import { DAY_MS, escalationPlan, isEscalationKey, taskEscalationPipeline, roadmapEscalationPipeline } from "../src/modules/auth/performance-escalation.policy.js";
import { HOUR_MS } from "../src/modules/auth/deadline-reminder-policy.js";
import type { RoadmapActor } from "../src/modules/roadmaps/roadmap.access.js";
import type { TenantDocument } from "../src/modules/tenants/tenant.types.js";

const now = Date.parse("2027-01-02T12:00:00Z");
const id = (char: string) => new Types.ObjectId(char.repeat(24));
const tenantId = id("1"), directionId = id("2"), serviceId = id("3"), userId = id("4"), agentId = id("5");
const secondService = id("6"), secondUser = id("7"), secondAgent = id("8");
const actor: RoadmapActor = { userId, agentId, directionId, serviceId, role: "SERVICE_MANAGER", fullName: "A" };
const notificationSettings = () => buildDefaultTenantSettings().notifications;

test("legacy configurations gain reminder defaults without losing existing switches", () => {
  const value = buildDefaultTenantSettings();
  const { roadmapReminderEnabled, deadlineReminderHours, escalationServiceHours, escalationDirectionHours, escalationHrHours, escalationRepeatDays, ...legacy } = value.notifications;
  const parsed = settingsSectionSchemas.notifications.parse({ ...legacy, taskReminderEnabled: false, overdueEscalationEnabled: false });
  assert.deepEqual(parsed.deadlineReminderHours, [48, 24]);
  assert.equal(parsed.roadmapReminderEnabled, true);
  assert.equal(parsed.taskReminderEnabled, false);
  assert.equal(parsed.overdueEscalationEnabled, false);
  const normalized = normalizeTenantSettings({ ...value, notifications: legacy } as typeof value);
  assert.deepEqual(normalized.notifications.deadlineReminderHours, [48, 24]);
  assert.equal(normalized.notifications.escalationHrHours, 168);
  const fallback = { ...value, notifications: { ...value.notifications, deadlineReminderHours: [72, 12], escalationRepeatDays: 3 } };
  assert.deepEqual(normalizeTenantSettings({ ...value, notifications: legacy } as typeof value, fallback).notifications.deadlineReminderHours, [72, 12]);
  for (const override of [{ deadlineReminderHours: [] }, { deadlineReminderHours: [24,24] }, { deadlineReminderHours: [169] }, { escalationRepeatDays: 0 }, { escalationServiceHours: 100, escalationDirectionHours: 72 }]) {
    assert.equal(settingsSectionSchemas.notifications.safeParse({ ...value.notifications, ...override }).success, false);
  }
});

test("relances use their own thresholds, disabled settings and exact organizational level", () => {
  const settings = notificationSettings();
  for (const [role, hours, level] of [["SERVICE_MANAGER", 24, "service"], ["DIRECTION", 72, "department"], ["RH_MANAGER", 168, "company"], ["TENANT_ADMIN", 168, "company"]] as const) {
    const plan = escalationPlan({ ...actor, role }, settings, now)!;
    assert.equal(plan.level, level);
    assert.equal(plan.hours, hours);
    assert.equal(+plan.cutoff, now - hours * HOUR_MS);
    assert.ok(isEscalationKey(plan.key));
  }
  assert.equal(escalationPlan({ ...actor, role: "AGENT" }, settings, now), null);
  assert.equal(escalationPlan({ ...actor, serviceId: null }, settings, now), null);
  assert.equal(escalationPlan({ ...actor, role: "DIRECTION", directionId: undefined }, settings, now), null);
  for (const switchName of ["enabled", "inAppEnabled", "overdueEscalationEnabled"] as const) {
    assert.equal(escalationPlan(actor, { ...settings, [switchName]: false }, now), null);
  }
  assert.equal(escalationPlan(actor, { ...settings, escalationServiceHours: 6 }, now)?.hours, 6);
  assert.equal(isEscalationKey("escalation|service|-|-|2027-01-02|8"), false);
});

test("one digest per interval and service, with different keys across scopes", () => {
  const settings = { ...notificationSettings(), escalationRepeatDays: 3 };
  const first = escalationPlan(actor, settings, now)!;
  assert.equal(escalationPlan(actor, settings, now+HOUR_MS)!.key, first.key);
  assert.notEqual(escalationPlan(actor, settings, now+3*DAY_MS)!.key, first.key);
  assert.notEqual(escalationPlan({ ...actor, serviceId: secondService }, settings, now)!.key, first.key);
  assert.notEqual(escalationPlan({ ...actor, role: "DIRECTION" }, settings, now)!.key, first.key);
  assert.ok(+first.expiresAt > now);
});

test("aggregation is tenant bound, status bound and contains only scoped, minimal data", () => {
  const settings = notificationSettings();
  const plan = escalationPlan(actor, settings, now)!;
  const taskStages = taskEscalationPipeline(tenantId, actor, plan)! as any[];
  const taskMatch = taskStages[0].$match;
  assert.equal(taskMatch.tenantId, tenantId);
  assert.equal(taskMatch.directionId, directionId);
  assert.equal(taskMatch.serviceId, serviceId);
  assert.deepEqual(taskMatch.status.$in, ["TODO","IN_PROGRESS","BLOCKED"]);
  assert.equal(+taskMatch.dueDate.$lte, +plan.cutoff);
  assert.equal(taskMatch.assignedToAgentId.$ne, agentId);
  assert.equal(taskStages[1].$project.kpis, undefined);
  assert.equal(taskStages[2].$facet.items[1].$limit, 5);
  const roadmapStages = roadmapEscalationPipeline(tenantId, actor, plan)! as any[];
  const roadmapMatch = roadmapStages[0].$match;
  assert.equal(roadmapMatch.tenantId, tenantId);
  assert.equal(roadmapMatch.serviceId, serviceId);
  assert.equal(roadmapMatch.status, "APPROVED");
  assert.deepEqual(roadmapMatch.ownerRole.$in, ["AGENT"]);
  assert.deepEqual(roadmapMatch.$nor, [{ assignedToUserId: userId }, { assignedToUserId: null, createdByUserId: userId }]);
  assert.equal(roadmapStages[2].$match["items.status"], "TODO");
  assert.equal(+roadmapStages[4].$match.dueAt.$lte, +plan.cutoff);
  assert.equal(roadmapStages[3].$project["items.kpis"], undefined);
  assert.equal(taskEscalationPipeline(tenantId, { ...actor, serviceId: null }, plan), null);
  const department = { ...actor, role: "DIRECTION" as const };
  const dept = (roadmapEscalationPipeline(tenantId, department, escalationPlan(department, settings, now)!)![0] as any).$match;
  assert.equal(dept.directionId, directionId);
  assert.equal(dept.serviceId, undefined);
  assert.deepEqual(dept.ownerRole.$in, ["AGENT","SERVICE_MANAGER"]);
  const hr = { ...actor, role: "RH_MANAGER" as const };
  const company = (roadmapEscalationPipeline(tenantId, hr, escalationPlan(hr, settings, now)!)![0] as any).$match;
  assert.equal(company.tenantId, tenantId);
  assert.equal(company.directionId, undefined);
  assert.deepEqual(company.ownerRole.$in, ["AGENT","SERVICE_MANAGER","DIRECTION"]);
  const admin = { ...actor, role: "TENANT_ADMIN" as const };
  const administrator = (roadmapEscalationPipeline(tenantId, admin, escalationPlan(admin, settings, now)!)![0] as any).$match;
  assert.deepEqual(administrator.ownerRole.$in, ["AGENT","SERVICE_MANAGER","DIRECTION","RH_MANAGER"]);
});

test("live service enforces mandates, sibling service isolation, module access and durable acknowledgment", async t => {
  Object.assign(process.env, {
    NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/escalation_test",
    JWT_ACCESS_SECRET: "escalation-test-access-secret-only-32chars", JWT_REFRESH_SECRET: "escalation-test-refresh-secret-only-32chars",
    JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h",
  });
  const { getPerformanceEscalation, acknowledgePerformanceEscalation } = await import("../src/modules/auth/performance-escalations.js");
  const { DeadlineRead } = await import("../src/modules/auth/deadline-reminders.js");
  const { UserModel } = await import("../src/modules/users/user.model.js");
  const { AgentModel } = await import("../src/modules/agents/agent.model.js");
  const { OrganizationUnitModel } = await import("../src/modules/organisation/organization.model.js");
  const { TenantSettingsModel } = await import("../src/modules/settings/settings.model.js");
  const { TaskModel } = await import("../src/modules/tasks/task.models.js");
  const { RoadmapModel } = await import("../src/modules/roadmaps/roadmap.model.js");
  const tenant = { _id: tenantId } as TenantDocument;
  const settings = buildDefaultTenantSettings();
  let hasMandate = true, taskCalls = 0, roadmapCalls = 0;
  function query<T>(value:T):any { return { select:()=>query(value), lean:()=>query(value), maxTimeMS:()=>query(value), option:()=>query(value), exec:async()=>value }; }
  t.mock.method(TenantSettingsModel,"findOne",(filter:any)=>{
    assert.equal(filter.tenantId,tenantId);
    return query({active:settings});
  });
  t.mock.method(UserModel,"findOne",(filter:any)=>{
    assert.equal(filter.tenantId,tenantId);
    assert.equal(filter.isActive,true);
    const first = String(filter._id) === String(userId);
    return query({_id:first?userId:secondUser, agentId:first?agentId:secondAgent, role:"SERVICE_MANAGER",fullName:"Test"});
  });
  t.mock.method(AgentModel,"findOne",(filter:any)=>{
    assert.equal(filter.tenantId,tenantId);
    const first = String(filter._id)===String(agentId);
    return query({_id:first?agentId:secondAgent,directionId,serviceId:first?serviceId:secondService});
  });
  t.mock.method(OrganizationUnitModel,"findOne",(filter:any)=>{
    assert.equal(filter.tenantId,tenantId);
    assert.equal(filter.type,"SERVICE");
    assert.equal(filter.status,"ACTIVE");
    const service = String(filter.managerUserId) === String(userId) ? serviceId : secondService;
    if (filter._id) {
      assert.equal(filter._id,service);
      assert.equal(filter.parentId,directionId);
    }
    return query(hasMandate ? {_id:service,parentId:directionId} : null);
  });
  const reads = new Set<string>();
  t.mock.method(DeadlineRead,"findOne",(filter:any)=>{
    assert.equal(filter.tenantId,tenantId);
    return query(reads.has(String(filter.userId)+filter.key)?{_id:id("9")}:null);
  });
  t.mock.method(DeadlineRead,"updateOne",async(filter:any,update:any,options:any)=>{
    assert.equal(filter.tenantId,tenantId);
    assert.ok(+update.$setOnInsert.expiresAt>now);
    assert.equal(options.upsert,true);
    reads.add(String(filter.userId)+filter.key);
    return {};
  });
  t.mock.method(TaskModel,"aggregate",(stages:any[])=>{
    taskCalls++;
    const match=stages[0].$match;
    assert.equal(match.tenantId,tenantId);
    assert.equal(match.directionId,directionId);
    const first=match.serviceId===serviceId;
    assert.equal(match.serviceId,first?serviceId:secondService);
    assert.equal(match.assignedToAgentId.$ne,first?agentId:secondAgent);
    return query(first ? [{total:[{count:8}],items:[{kind:"task",resourceId:String(id("a")),title:"Tâche A",reference:"T-A",dueAt:new Date(now-3*DAY_MS)}]}] : [{total:[{count:1}],items:[{kind:"task",resourceId:String(id("b")),title:"Tâche B",reference:"T-B",dueAt:new Date(now-2*DAY_MS)}]}]);
  });
  t.mock.method(RoadmapModel,"aggregate",(stages:any[])=>{
    roadmapCalls++;
    const match=stages[0].$match;
    assert.equal(match.tenantId,tenantId);
    assert.equal(match.directionId,directionId);
    assert.equal(match.ownerRole.$in[0],"AGENT");
    return query(match.serviceId===serviceId ? [{total:[{count:3}],items:[{kind:"roadmap",resourceId:String(id("c")),itemId:String(id("d")),title:"Objectif A",reference:"FR-A",dueAt:new Date(now-4*DAY_MS)}]}] : [{total:[],items:[]}]);
  });
  const first = (await getPerformanceEscalation(tenant,String(userId),now))!;
  assert.equal(first.total,11);
  assert.deepEqual(first.items.map(i=>i.title),["Objectif A","Tâche A"]);
  const second=(await getPerformanceEscalation(tenant,String(secondUser),now))!;
  assert.equal(second.total,1);
  assert.deepEqual(second.items.map(i=>i.title),["Tâche B"]);
  await acknowledgePerformanceEscalation(tenant,String(secondUser),first.key,now);
  assert.equal(reads.size,0);
  await acknowledgePerformanceEscalation(tenant,String(userId),first.key,now);
  assert.equal(reads.size,1);
  assert.equal(await getPerformanceEscalation(tenant,String(userId),now),null);
  assert.ok(await getPerformanceEscalation(tenant,String(secondUser),now));
  assert.ok(await getPerformanceEscalation(tenant,String(userId),now+DAY_MS));
  hasMandate=false;
  assert.equal(await getPerformanceEscalation(tenant,String(secondUser),now),null);
  hasMandate=true;
  settings.featureFlags.roadmaps=false;
  const previousRoadmapCalls=roadmapCalls;
  assert.equal((await getPerformanceEscalation(tenant,String(secondUser),now))?.roadmapTotal,0);
  assert.equal(roadmapCalls,previousRoadmapCalls);
  const previousTaskCalls=taskCalls;
  assert.equal(await getPerformanceEscalation({...tenant,saasModuleAccess:{tasks:false}} as TenantDocument,String(secondUser),now),null);
  assert.equal(taskCalls,previousTaskCalls);
  settings.notifications.overdueEscalationEnabled=false;
  assert.equal(await getPerformanceEscalation(tenant,String(secondUser),now),null);
});