import { isEscalationKey } from "./performance-escalation.policy.js";
import { acknowledgePerformanceEscalation, getPerformanceEscalation } from "./performance-escalations.js";
import { isDeadlineKey } from "./deadline-reminder-policy.js";
import { acknowledgeDeadlineReminder, ensureDeadlineReminderIndexes, getPersonalDeadlineReminders } from "./deadline-reminders.js";
import { isModuleAllowed } from "../saas/saas-module-access.policy.js";
import { Router, type RequestHandler } from "express";
import mongoose, { Schema, Types } from "mongoose";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { AgentModel } from "../agents/agent.model.js";
import { UserModel } from "../users/user.model.js";
import { OrganizationUnitModel } from "../organisation/organization.model.js";
import type { UserRole } from "../users/user.types.js";
import { resolveTenantSettings } from "../settings/settings.resolver.js";
import { buildDefaultTenantSettings } from "../settings/settings.defaults.js";
import { globalRole, hierarchicalRole, isModuleEnabled, isNoticeResource, matchNoticeAction, noticeAudience, noticeModules, noticeTarget, resolveNoticeModule, type NoticeModule, type NoticeTarget, type NoticeProfile } from "./workspace-notice-policy.js";

const modules = Object.keys(noticeModules) as NoticeModule[];
const retention = 90 * 86400;
const noticeSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, required: true },
  actorId: { type: Schema.Types.ObjectId, required: true },
  actorName: { type: String, maxlength: 200 },
  directionId: Schema.Types.ObjectId,
  serviceId: Schema.Types.ObjectId,
  recipientAgentId: Schema.Types.ObjectId,
  resourceId: Schema.Types.ObjectId,
  resourceKind: String,
  resourceVersion: Date,
  module: { type: String, required: true },
  title: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: retention },
});
noticeSchema.index({ tenantId: 1, module: 1, createdAt: -1 });
noticeSchema.index({ tenantId: 1, module: 1, directionId: 1, serviceId: 1, createdAt: -1 });
noticeSchema.index({ tenantId: 1, module: 1, recipientAgentId: 1, createdAt: -1 });
const Notice = mongoose.model("WorkspaceNotice", noticeSchema);
const readSchema = new Schema({
  tenantId: Schema.Types.ObjectId, userId: Schema.Types.ObjectId, module: String, seenThrough: Date,
});
readSchema.index({ tenantId: 1, userId: 1, module: 1 }, { unique: true });
const Read = mongoose.model("WorkspaceNoticeRead", readSchema);
// Individual acknowledgements preserve older, undisplayed notifications.
const itemReadSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  noticeId: { type: Schema.Types.ObjectId, required: true },
  expiresAt: { type: Date, required: true },
});
itemReadSchema.index({ noticeId: 1, tenantId: 1, userId: 1 }, { unique: true });
itemReadSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const ItemRead = mongoose.model("WorkspaceNoticeItemRead", itemReadSchema);

export async function ensureWorkspaceNoticeIndexes() {
  await Promise.all([Notice.createIndexes(), Read.createIndexes(), ItemRead.createIndexes(), ensureDeadlineReminderIndexes()]);
}

async function findProfile(tenantId: Types.ObjectId, userId: string, role: UserRole): Promise<NoticeProfile | null> {
  const account = await UserModel.findOne({ _id: userId, tenantId, isActive: true }).select("agentId").lean().exec();
  if (!account) return null;
  const [agent, managed] = await Promise.all([
    AgentModel.findOne({
      tenantId, ...(account.agentId ? { _id: account.agentId } : { userId }),
    }).select("_id directionId serviceId employmentStatus").lean().exec(),
    hierarchicalRole(role) ? OrganizationUnitModel.findOne({
      tenantId, status: "ACTIVE", managerUserId: userId, type: role === "DIRECTION" ? "DIRECTION" : "SERVICE",
    }).select("_id parentId").lean().exec() : null,
  ]);
  return {
    _id: agent?._id, directionId: agent?.directionId, serviceId: agent?.serviceId,
    employmentStatus: agent?.employmentStatus,
    managedDirectionId: role === "DIRECTION" ? managed?._id : managed?.parentId ?? undefined,
    managedServiceId: role === "SERVICE_MANAGER" && managed?.parentId ? managed._id : undefined,
  };
}

async function getSettings(tenantId: Types.ObjectId) {
  return await resolveTenantSettings({ tenantId }) ?? buildDefaultTenantSettings();
}

type NoticeEvent = Omit<NoticeTarget, "kind"> & {
  tenantId: Types.ObjectId; actorId: string; actorName?: string; module: NoticeModule; title: string;
};
const pendingWrites = new Set<Promise<void>>();
function saveNotice(event: NoticeEvent): Promise<void> {
  // Do not block successful business operations or queue indefinitely in a DB outage.
  if (pendingWrites.size >= 100 || mongoose.connection.readyState !== 1) {
    console.warn("[Notifications RH] Événement non enregistré : stockage indisponible.");
    return Promise.resolve();
  }
  const pending = (async () => {
    const settings = await getSettings(event.tenantId);
    if (!isModuleEnabled(event.module, settings)) return;
    await Notice.create(event);
  })().finally(() => { pendingWrites.delete(pending); });
  pendingWrites.add(pending);
  return pending;
}
export async function drainWorkspaceNotices() {
  await Promise.allSettled([...pendingWrites]);
}

/** Central, explicit allowlist of successful business actions. No request data, previews or reads are recorded. */
export function createWorkspaceNoticeMiddleware(write: (event: NoticeEvent) => Promise<unknown> = saveNotice): RequestHandler {
  return (req, res, next) => {
    const segment = /^\/api\/v1\/([^/?]+)/.exec(req.originalUrl)?.[1] ?? "";
    const resource = segment === "admin-users" ? "users" : segment;
    if (!isNoticeResource(resource) || !["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    let target: NoticeTarget = {};
    let failed = false;
    const json = res.json;
    res.json = function (payload: unknown) {
      failed = Boolean(payload && typeof payload === "object" && "success" in payload && payload.success === false);
      target = noticeTarget(resource, payload, res.locals.workspaceNoticeTarget, { method: req.method, route: req.route?.path, params: req.params });
      return json.call(this, payload);
    };
    res.once("finish", () => {
      const auth = req.auth;
      const tenant = req.tenant;
      const action = matchNoticeAction(resource, req.method, req.route?.path);
      const module = resolveNoticeModule(resource, target);
      if (!action || !module || !auth || !tenant || failed || res.statusCode < 200 || res.statusCode >= 300) return;
      const { kind: _kind, ...scope } = target;
      void write({
        tenantId: tenant._id, actorId: auth.userId, actorName: auth.fullName?.slice(0, 200),
        module, title: action[2], ...scope,
      }).catch(() => console.warn("[Notifications RH] Événement non enregistré."));
    });
    next();
  };
}

export const workspaceNoticeRouter = Router();
workspaceNoticeRouter.use(requireAuth, tenantContextMiddleware);
workspaceNoticeRouter.get("/deadlines", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const items = await getPersonalDeadlineReminders(req.tenant!, req.auth!.userId);
  return res.json({ data: { items: items.slice(0, 20), total: items.length } });
});
workspaceNoticeRouter.put("/deadlines/acknowledge", async (req, res) => {
  const key: unknown = req.body?.key;
  if (!isDeadlineKey(key)) return res.sendStatus(400);
  await acknowledgeDeadlineReminder(req.tenant!, req.auth!.userId, key);
  return res.sendStatus(204);
});
workspaceNoticeRouter.get("/performance-escalations", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const digest = await getPerformanceEscalation(req.tenant!, req.auth!.userId);
  return res.json({ data: digest });
});
workspaceNoticeRouter.put("/performance-escalations/acknowledge", async (req, res) => {
  const key: unknown = req.body?.key;
  if (!isEscalationKey(key)) return res.sendStatus(400);
  await acknowledgePerformanceEscalation(req.tenant!, req.auth!.userId, key);
  return res.sendStatus(204);
});
workspaceNoticeRouter.get("/", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const auth = req.auth!;
  const tenantId = req.tenant!._id;
  const userId = new Types.ObjectId(auth.userId);
  const [markers, settings, profile] = await Promise.all([
    Read.find({ tenantId, userId }).lean(),
    getSettings(tenantId),
    globalRole(auth.role) ? null : findProfile(tenantId, auth.userId, auth.role),
  ]);
  // Leave the current millisecond open for concurrent inserts.
  const snapshot = new Date(Date.now() - 1);
  const queries = modules.flatMap(module => {
    const scope = noticeAudience(module, auth.role, profile);
    if (!scope || !isModuleAllowed(module, req.tenant!.saasModuleAccess) || !isModuleEnabled(module, settings)) return [];
    const seen = markers.find(marker => marker.module === module)?.seenThrough ?? new Date(0);
    const seenThrough = new Date(Math.max(+seen, +snapshot - retention * 1000));
    return [{ module, ...scope, createdAt: { $gt: seenThrough, $lte: snapshot } }];
  });
  if (!queries.length) return res.json({ data: {} });
  // One indexed aggregation rather than two database operations per sidebar module.
  const rows = await Notice.aggregate<{ _id: NoticeModule; unread: number; items: unknown[] }>([
    { $match: { tenantId, actorId: { $ne: userId }, $or: queries } },
    { $lookup: {
      from: ItemRead.collection.name, localField: "_id", foreignField: "noticeId", as: "reader",
      pipeline: [{ $match: { tenantId, userId } }, { $project: { _id: 1 } }, { $limit: 1 }],
    } },
    { $match: { "reader.0": { $exists: false } } },
    { $group: { _id: "$module", unread: { $sum: 1 }, items: { $topN: {
      n: 8, sortBy: { createdAt: -1, _id: -1 },
      output: { _id: "$_id", actorName: "$actorName", title: "$title", createdAt: "$createdAt", resourceId: "$resourceId", resourceVersion: "$resourceVersion", resourceKind: "$resourceKind" },
    } } } },
  ]);
  const result = new Map(rows.map(row => [row._id, row]));
  return res.json({ data: Object.fromEntries(queries.map(({ module }) => {
    const row = result.get(module);
    return [module, { unread: row?.unread ?? 0, items: row?.items ?? [], snapshot }];
  })) });
});

workspaceNoticeRouter.put("/:module/read", async (req, res) => {
  const module = modules.find(key => key === req.params.module);
  const auth = req.auth!;
  const tenantId = req.tenant!._id;
  const through = typeof req.body?.through === "string" ? new Date(req.body.through) : null;
  if (!module || !through || !Number.isFinite(+through) || +through > Date.now()) {
    return res.sendStatus(400);
  }
  const [settings, profile] = await Promise.all([
    getSettings(tenantId),
    globalRole(auth.role) ? null : findProfile(tenantId, auth.userId, auth.role),
  ]);
  if (!noticeAudience(module, auth.role, profile) || !isModuleAllowed(module, req.tenant!.saasModuleAccess) || !isModuleEnabled(module, settings)) return res.sendStatus(403);
  // Monotonic, per-user marker: a stale tab cannot hide an event created after its snapshot.
  const filter = { tenantId, userId: new Types.ObjectId(auth.userId), module };
  const update = { $max: { seenThrough: through } };
  try {
    await Read.updateOne(filter, update, { upsert: true });
  } catch (error) {
    // Two tabs may create the first marker simultaneously; the unique index is authoritative.
    if ((error as { code?: number }).code !== 11000) throw error;
    await Read.updateOne(filter, update);
  }
  return res.sendStatus(204);
});

workspaceNoticeRouter.put("/:module/read-items", async (req, res) => {
  const module = modules.find(key => key === req.params.module);
  const raw: unknown = req.body?.ids;
  if (!module || !Array.isArray(raw) || raw.length < 1 || raw.length > 8 ||
      !raw.every(id => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id))) return res.sendStatus(400);
  const ids = [...new Set(raw as string[])].map(id => new Types.ObjectId(id));
  const auth = req.auth!;
  const tenantId = req.tenant!._id;
  const userId = new Types.ObjectId(auth.userId);
  const [settings, profile] = await Promise.all([
    getSettings(tenantId),
    globalRole(auth.role) ? null : findProfile(tenantId, auth.userId, auth.role),
  ]);
  const scope = noticeAudience(module, auth.role, profile);
  if (!scope || !isModuleAllowed(module, req.tenant!.saasModuleAccess) || !isModuleEnabled(module, settings)) return res.sendStatus(403);
  const now = Date.now();
  const visible = await Notice.find({
    tenantId, actorId: { $ne: userId }, module, ...scope, _id: { $in: ids },
    createdAt: { $gt: new Date(now - retention * 1000), $lte: new Date(now) },
  }).select("_id createdAt").lean().exec();
  await Promise.all(visible.map(async notice => {
    const filter = { tenantId, userId, noticeId: notice._id };
    const update = { $setOnInsert: { expiresAt: new Date(+(notice.createdAt ?? new Date(now)) + retention * 1000) } };
    try {
      await ItemRead.updateOne(filter, update, { upsert: true });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }));
  return res.json({ data: { ids: visible.map(notice => String(notice._id)) } });
});
