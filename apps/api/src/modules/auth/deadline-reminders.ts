import mongoose, { Schema, Types } from "mongoose";
import type { TenantDocument } from "../tenants/tenant.types.js";
import { resolveRoadmapActor } from "../roadmaps/roadmap.access.js";
import { RoadmapModel } from "../roadmaps/roadmap.model.js";
import { TaskModel } from "../tasks/task.models.js";
import { resolveTenantSettings } from "../settings/settings.resolver.js";
import { buildDefaultTenantSettings } from "../settings/settings.defaults.js";
import { isModuleAllowed } from "../saas/saas-module-access.policy.js";
import { hasPermission } from "./permissions.js";
import { isModuleEnabled } from "./workspace-notice-policy.js";
import { HOUR_MS, normalizeReminderHours, personalRoadmapDeadlineFilter, personalTaskDeadlineFilter, selectDeadlineReminders, type DeadlineCandidate } from "./deadline-reminder-policy.js";

const readSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  key: { type: String, required: true, maxlength: 180 },
  expiresAt: { type: Date, required: true },
});
readSchema.index({ tenantId: 1, userId: 1, key: 1 }, { unique: true });
readSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const DeadlineRead = mongoose.model("DeadlineReminderRead", readSchema);

export async function ensureDeadlineReminderIndexes() {
  await DeadlineRead.createIndexes();
  // Explicitly build recipient indexes in production (autoIndex may be disabled).
  await TaskModel.collection.createIndex({ tenantId: 1, assignedToAgentId: 1, status: 1, dueDate: 1 });
  await RoadmapModel.collection.createIndex({ tenantId: 1, createdByUserId: 1, status: 1 });
  await RoadmapModel.collection.createIndex({ tenantId: 1, assignedToUserId: 1, status: 1 });
  // Retard filters start with tenant/status and constrain a single deadline.
  await TaskModel.collection.createIndex({ tenantId: 1, status: 1, dueDate: 1 });
  await RoadmapModel.collection.createIndex({ tenantId: 1, status: 1, "items.status": 1, "items.dueDate": 1 });
}

export async function getPersonalDeadlineReminders(tenant: TenantDocument, userId: string, now = Date.now()) {
  const settings = await resolveTenantSettings({ tenantId: tenant._id }) ?? buildDefaultTenantSettings();
  if (!settings.notifications.enabled || !settings.notifications.inAppEnabled) return [];
  const taskModule = settings.notifications.taskReminderEnabled && isModuleAllowed("tasks", tenant.saasModuleAccess) && isModuleEnabled("tasks", settings);
  const roadmapModule = settings.notifications.roadmapReminderEnabled && isModuleAllowed("roadmaps", tenant.saasModuleAccess) && isModuleEnabled("roadmaps", settings);
  if (!taskModule && !roadmapModule) return [];
  const actor = await resolveRoadmapActor(tenant, userId);
  const tasks = taskModule && hasPermission(actor.role, "TASK_VIEW") ? personalTaskDeadlineFilter(actor) : null;
  const roadmaps = roadmapModule && hasPermission(actor.role, "ROADMAP_VIEW") ? personalRoadmapDeadlineFilter(actor) : null;
  const thresholds = normalizeReminderHours(settings.notifications.deadlineReminderHours);
  const from = new Date(now), to = new Date(now + Math.max(...thresholds) * HOUR_MS);
  // Roadmap due dates are YYYY-MM-DD (UTC midnight, like the task date fields).
  const firstDay = from.toISOString().slice(0, 10);
  const lastDay = to.toISOString().slice(0, 10);
  const [taskRows, roadmapRows] = await Promise.all([
    tasks ? TaskModel.find({ tenantId: tenant._id, ...tasks, status: { $in: ["TODO", "IN_PROGRESS", "BLOCKED"] }, dueDate: { $gt: from, $lte: to } })
      .select("_id title reference dueDate").lean().exec() : [],
    roadmaps ? RoadmapModel.find({ tenantId: tenant._id, ...roadmaps, status: "APPROVED",
      items: { $elemMatch: { status: "TODO", dueDate: { $gte: firstDay, $lte: lastDay } } } })
      .select("_id reference items._id items.title items.status items.dueDate").lean().exec() : [],
  ]);
  const candidates: DeadlineCandidate[] = [];
  for (const task of taskRows) {
    if (task.dueDate) candidates.push({ kind: "task", resourceId: String(task._id), title: task.title, reference: task.reference, dueDate: task.dueDate });
  }
  for (const roadmap of roadmapRows) {
    for (const item of roadmap.items) {
      if (item.status !== "TODO" || !item.dueDate) continue;
      candidates.push({ kind: "roadmap", resourceId: String(roadmap._id), itemId: String(item._id), title: item.title, reference: roadmap.reference, dueDate: item.dueDate });
    }
  }
  const reminders = selectDeadlineReminders(candidates, now, new Set(), thresholds);
  if (!reminders.length) return [];
  const dismissed = await DeadlineRead.find({ tenantId: tenant._id, userId: actor.userId, expiresAt: { $gt: from }, key: { $in: reminders.map(item => item.key) } }).select("key -_id").lean().exec();
  const hidden = new Set(dismissed.map(item => item.key));
  return reminders.filter(item => !hidden.has(item.key));
}

export async function acknowledgeDeadlineReminder(tenant: TenantDocument, userId: string, key: string) {
  // Verify the live recipient, status and deadline again; clients cannot dismiss another user's alert.
  const reminder = (await getPersonalDeadlineReminders(tenant, userId)).find(item => item.key === key);
  if (!reminder) return; // Idempotent: already read, reassigned, completed or expired.
  const filter = { tenantId: tenant._id, userId: new Types.ObjectId(userId), key };
  try {
    await DeadlineRead.updateOne(filter, { $setOnInsert: { expiresAt: new Date(+new Date(reminder.dueAt) + 7 * 24 * HOUR_MS) } }, { upsert: true });
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
  }
}

