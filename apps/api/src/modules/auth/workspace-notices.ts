import { Router, type RequestHandler } from "express";
import mongoose, { Schema, Types } from "mongoose";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { AgentModel } from "../agents/agent.model.js";
import { UserModel } from "../users/user.model.js";
import { resolveTenantSettings } from "../settings/settings.resolver.js";
import { buildDefaultTenantSettings } from "../settings/settings.defaults.js";
import { hasPermission, type Permission } from "./permissions.js";

const actions = {
  tasks: [
    ["PATCH", /^\/[^/]+\/progress$/i, "Progression d’une tâche mise à jour"],
    ["(?:PATCH|POST)", /^\/[^/]+\/kpis\/[^/]+\/(?:value|file)$/i, "Indicateur de tâche renseigné"],
    ["POST", /^\/[^/]+\/comments$/i, "Nouveau commentaire sur une tâche"],
  ],
  attendance: [
    ["POST", /^\/check-in$/i, "Arrivée enregistrée"],
    ["POST", /^\/check-out$/i, "Départ enregistré"],
  ],
  leaves: [
    ["POST", /^\/requests\/[^/]+\/submit$/i, "Demande de congé ou d’absence soumise"],
    ["POST", /^\/requests\/[^/]+\/cancel$/i, "Demande de congé ou d’absence annulée"],
  ],
  evaluations: [["POST", /^\/[^/]+\/self-review$/i, "Autoévaluation soumise"]],
  roadmaps: [
    ["POST", /^\/[^/]+\/submit$/i, "Feuille de route soumise"],
    ["POST", /^\/[^/]+\/items\/[^/]+\/kpi$/i, "Réalisation d’un indicateur de feuille de route soumise"],
  ],
  trainings: [
    ["POST", /^\/sessions\/[^/]+\/enrollments$/i, "Demande d’inscription à une formation"],
    ["POST", /^\/needs$/i, "Besoin de formation déclaré"],
    ["PUT", /^\/enrollments\/[^/]+\/feedback$/i, "Retour sur une formation enregistré"],
  ],
} as const;

type Module = keyof typeof actions;
const permissions: Record<Module, Permission> = {
  tasks: "TASK_VIEW", attendance: "ATTENDANCE_VIEW", leaves: "LEAVE_VIEW",
  evaluations: "EVALUATION_VIEW", trainings: "TRAINING_VIEW", roadmaps: "ROADMAP_VIEW",
};
const modules = Object.keys(actions) as Module[];
const features = { tasks: "tasks", attendance: "attendance", leaves: "leave", evaluations: "evaluations", trainings: "training", roadmaps: "roadmaps" } as const;
const noticeSchema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, required: true },
  actorId: { type: Schema.Types.ObjectId, required: true },
  actorName: { type: String, maxlength: 200 },
  directionId: Schema.Types.ObjectId,
  serviceId: Schema.Types.ObjectId,
  module: { type: String, required: true },
  title: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: 90 * 86400 },
});
noticeSchema.index({ tenantId: 1, module: 1, createdAt: -1 });
const Notice = mongoose.model("WorkspaceNotice", noticeSchema);
const readSchema = new Schema({
  tenantId: Schema.Types.ObjectId, userId: Schema.Types.ObjectId, module: String, seenThrough: Date,
});
readSchema.index({ tenantId: 1, userId: 1, module: 1 }, { unique: true });
const Read = mongoose.model("WorkspaceNoticeRead", readSchema);

async function findAgent(tenantId: Types.ObjectId, userId: string) {
  const account = await UserModel.findOne({ _id: userId, tenantId, isActive: true }).select("agentId").lean().exec();
  if (!account) return null;
  return AgentModel.findOne({
    tenantId, employmentStatus: "ACTIVE",
    ...(account.agentId ? { _id: account.agentId } : { userId }),
  }).select("directionId serviceId").lean().exec();
}

export function recordWorkspaceNotice(module: Module): RequestHandler {
  return (req, res, next) => {
    const title = actions[module].find(([method, path]) =>
      new RegExp(`^${method}$`).test(req.method) && path.test(req.path.replace(/\/$/, "")))?.[2];
    const auth = req.auth;
    const tenant = req.tenant;
    if (title && auth?.role === "AGENT" && tenant) {
      res.once("finish", () => {
        if (res.statusCode < 200 || res.statusCode >= 300) return;
        void (async () => {
          const agent = await findAgent(tenant._id, auth.userId);
          const settings = await resolveTenantSettings({ tenantId: tenant._id }) ?? buildDefaultTenantSettings();
          if (!settings.notifications.enabled || !settings.notifications.inAppEnabled) return;
          await Notice.create({
            tenantId: tenant._id, actorId: auth.userId, actorName: auth.fullName?.slice(0, 200), module, title,
            directionId: agent?.directionId, serviceId: agent?.serviceId,
          });
        })().catch(() => console.warn("[Notifications RH] Événement non enregistré."));
      });
    }
    next();
  };
}

export const workspaceNoticeRouter = Router();
workspaceNoticeRouter.use(requireAuth, tenantContextMiddleware);
workspaceNoticeRouter.get("/", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const auth = req.auth!;
  const tenantId = req.tenant!._id;
  const userId = new Types.ObjectId(auth.userId);
  const filter = { tenantId, actorId: { $ne: userId } };
  const global = auth.role === "RH_MANAGER" || auth.role === "TENANT_ADMIN";
  const hierarchical = auth.role === "DIRECTION" || auth.role === "SERVICE_MANAGER";
  const agent = hierarchical ? await findAgent(tenantId, auth.userId) : null;
  const scope = global ? filter : {
    ...filter,
    directionId: agent?.directionId,
    ...(auth.role === "SERVICE_MANAGER" ? { serviceId: agent?.serviceId } : {}),
  };
  if (!global && (!agent?.directionId || (auth.role === "SERVICE_MANAGER" && !agent.serviceId))) {
    res.json({ data: {} });
    return;
  }
  const [markers, settings] = await Promise.all([
    Read.find({ tenantId, userId }).lean(),
    resolveTenantSettings({ tenantId }),
  ]);
  const flags = settings?.featureFlags ?? buildDefaultTenantSettings().featureFlags;
  const notifications = settings?.notifications ?? buildDefaultTenantSettings().notifications;
  if (!notifications.enabled || !notifications.inAppEnabled) {
    res.json({ data: {} });
    return;
  }
  const snapshot = new Date();
  const pairs = await Promise.all(modules.filter(module => flags[features[module]] && hasPermission(auth.role, permissions[module])).map(async module => {
    const seenThrough = markers.find(marker => marker.module === module)?.seenThrough ?? new Date(0);
    const query = { ...scope, module, createdAt: { $gt: seenThrough, $lte: snapshot } };
    const [unread, items] = await Promise.all([
      Notice.countDocuments(query),
      Notice.find(query).sort({ createdAt: -1, _id: -1 }).limit(8).select("actorName title createdAt").lean(),
    ]);
    return [module, { unread, items, snapshot }];
  }));
  res.json({ data: Object.fromEntries(pairs) });
});
workspaceNoticeRouter.put("/:module/read", async (req, res) => {
  const module = modules.find(key => key === req.params.module);
  const through = typeof req.body?.through === "string" ? new Date(req.body.through) : null;
  if (!module || !hasPermission(req.auth!.role, permissions[module]) || !through || !Number.isFinite(+through) || +through > Date.now()) {
    res.sendStatus(400);
    return;
  }
  await Read.updateOne(
    { tenantId: req.tenant!._id, userId: new Types.ObjectId(req.auth!.userId), module },
    { $max: { seenThrough: through } }, { upsert: true },
  );
  res.sendStatus(204);
});
