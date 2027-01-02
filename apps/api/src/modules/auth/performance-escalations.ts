import { Types } from "mongoose";
import type { TenantDocument } from "../tenants/tenant.types.js";
import { resolveRoadmapActor } from "../roadmaps/roadmap.access.js";
import { OrganizationUnitModel } from "../organisation/organization.model.js";
import { TaskModel } from "../tasks/task.models.js";
import { RoadmapModel } from "../roadmaps/roadmap.model.js";
import { resolveTenantSettings } from "../settings/settings.resolver.js";
import { buildDefaultTenantSettings } from "../settings/settings.defaults.js";
import { isModuleAllowed } from "../saas/saas-module-access.policy.js";
import { hasPermission } from "./permissions.js";
import { isModuleEnabled } from "./workspace-notice-policy.js";
import { DeadlineRead } from "./deadline-reminders.js";
import { escalationPlan, taskEscalationPipeline, roadmapEscalationPipeline, type EscalationFacet } from "./performance-escalation.policy.js";

const MAX_QUERY_MS = 6000;
export async function getPerformanceEscalation(tenant: TenantDocument, userId: string, now = Date.now()) {
  const settings = await resolveTenantSettings({ tenantId: tenant._id }) ?? buildDefaultTenantSettings();
  if (!settings.notifications.enabled || !settings.notifications.inAppEnabled || !settings.notifications.overdueEscalationEnabled) return null;
  const actor = await resolveRoadmapActor(tenant, userId);
  const plan = escalationPlan(actor, settings.notifications, now);
  if (!plan) return null;
  // Automatic reminders go to the currently designated active manager, not
  // every employee with a managerial role or an old organizational attachment.
  if (plan.level !== "company") {
    const mandate = await OrganizationUnitModel.findOne({
      tenantId: tenant._id, managerUserId: actor.userId, status: "ACTIVE",
      ...(plan.level === "service" ? { _id: actor.serviceId, parentId: actor.directionId, type: "SERVICE" }
        : { _id: actor.directionId, type: "DIRECTION" }),
    }).select("_id").lean().maxTimeMS(MAX_QUERY_MS).exec();
    if (!mandate) return null;
  }
  const read = await DeadlineRead.findOne({ tenantId: tenant._id, userId: actor.userId, key: plan.key, expiresAt: { $gt: new Date(now) } })
    .select("_id").lean().maxTimeMS(MAX_QUERY_MS).exec();
  if (read) return null;

  const tasksAllowed = isModuleAllowed("tasks", tenant.saasModuleAccess) && isModuleEnabled("tasks", settings) && hasPermission(actor.role, "TASK_VIEW");
  const roadmapsAllowed = isModuleAllowed("roadmaps", tenant.saasModuleAccess) && isModuleEnabled("roadmaps", settings) && hasPermission(actor.role, "ROADMAP_VIEW");
  const tasks = tasksAllowed ? taskEscalationPipeline(tenant._id, actor, plan) : null;
  const roadmaps = roadmapsAllowed ? roadmapEscalationPipeline(tenant._id, actor, plan) : null;
  if (!tasks && !roadmaps) return null;
  // Both sources must succeed; a partial count must never be presented as a complete digest.
  const [taskRows, roadmapRows] = await Promise.all([
    tasks ? TaskModel.aggregate<EscalationFacet>(tasks).option({ maxTimeMS: MAX_QUERY_MS }).exec() : [],
    roadmaps ? RoadmapModel.aggregate<EscalationFacet>(roadmaps).option({ maxTimeMS: MAX_QUERY_MS }).exec() : [],
  ]);
  const taskTotal = taskRows[0]?.total[0]?.count ?? 0;
  const roadmapTotal = roadmapRows[0]?.total[0]?.count ?? 0;
  if (!taskTotal && !roadmapTotal) return null;
  const items = [...(taskRows[0]?.items ?? []), ...(roadmapRows[0]?.items ?? [])].sort((a, b) => +a.dueAt - +b.dueAt || a.resourceId.localeCompare(b.resourceId)).slice(0, 5);
  return { key: plan.key, level: plan.level, thresholdHours: plan.hours, expiresAt: plan.expiresAt, taskTotal, roadmapTotal, total: taskTotal + roadmapTotal, items };
}

export async function acknowledgePerformanceEscalation(tenant: TenantDocument, userId: string, key: string, now = Date.now()) {
  const digest = await getPerformanceEscalation(tenant, userId, now);
  if (!digest || digest.key !== key) return;
  try {
    await DeadlineRead.updateOne({ tenantId: tenant._id, userId: new Types.ObjectId(userId), key },
      { $setOnInsert: { expiresAt: digest.expiresAt } }, { upsert: true });
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;
  }
}
