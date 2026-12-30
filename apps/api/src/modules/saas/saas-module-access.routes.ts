import { Router, type RequestHandler } from "express";
import mongoose, { Types } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { isTrustedRequestOrigin } from "../../config/web-origin.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasEventModel } from "./saas.models.js";
import { isSaasOperator, mayManageClient, operatorAccounts } from "./saas-policy.js";
import { effectiveModuleAccess, moduleAccessChange, moduleAccessId, moduleAccessQuery } from "./saas-module-access.policy.js";

const limit = 15;
const fields = "name slug status saasModuleAccess saasModuleRevision";
const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => {
  try { await fn(req, res, next); } catch (error) { next(error); }
};
const denied = () => new AppError("Réservé au propriétaire de la plateforme.", 403, "SAAS_OWNER_REQUIRED");
const conflict = () => new AppError("Les accès ont changé. Actualisez puis confirmez de nouveau.", 409, "SAAS_MODULE_CONFLICT");

export const saasModuleAccessRouter = Router();
saasModuleAccessRouter.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  // A delegated commercial operator is not the platform owner.
  if (!isSaasOperator(req.auth) || req.tenant?.saasInternal !== true) return next(denied());
  if (req.method !== "GET" && !isTrustedRequestOrigin(req)) return next(new AppError("Origine non autorisée.", 403, "SAAS_ORIGIN_FORBIDDEN"));
  next();
});
saasModuleAccessRouter.get("/", handle(async (req, res) => {
  const { q, page } = moduleAccessQuery.parse(req.query);
  const excluded = operatorAccounts().map(value => new Types.ObjectId(value.split(":")[0]!));
  const escaped = q.replace(/[.*+?^$\x7B\x7D()|[\]\\]/g, "\\$&");
  const filter = {
    saasInternal: { $ne: true }, _id: { $nin: excluded }, status: { $ne: "ARCHIVED" as const },
    ...(escaped ? { $or: [{ name: { $regex: escaped, $options: "i" } }, { slug: { $regex: escaped, $options: "i" } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    TenantModel.find(filter).select(fields).sort({ name: 1, _id: 1 }).skip((page - 1) * limit).limit(limit).lean().maxTimeMS(8000).exec(),
    TenantModel.countDocuments(filter).maxTimeMS(8000).exec(),
  ]);
  res.json({ success: true, data: { total, page, limit, items: rows.map(row => ({
    id: String(row._id), name: row.name, slug: row.slug, status: row.status,
    revision: row.saasModuleRevision ?? 0, modules: effectiveModuleAccess(row.saasModuleAccess),
  })) } });
}));
saasModuleAccessRouter.get("/:id/history", handle(async (req, res) => {
  const id = moduleAccessId.parse(req.params.id).toLowerCase();
  if (!mayManageClient(id)) throw denied();
  const row = await TenantModel.findOne({ _id: id, saasInternal: { $ne: true }, status: { $ne: "ARCHIVED" } }).select("_id").lean().maxTimeMS(8000).exec();
  if (!row) throw new AppError("Entreprise cliente introuvable.", 404, "SAAS_CLIENT_NOT_FOUND");
  const events = await SaasEventModel.find({ tenantId: row._id, action: "MODULE_ACCESS_CHANGED" }).select("createdAt details").sort({ createdAt: -1, _id: -1 }).limit(30).lean().maxTimeMS(8000).exec();
  res.json({ success: true, data: events.map(event => ({ id: String(event._id), createdAt: event.createdAt,
    module: event.details.module, enabled: event.details.enabled, reason: event.details.reason })) });
}));
saasModuleAccessRouter.patch("/:id", handle(async (req, res) => {
  const id = moduleAccessId.parse(req.params.id).toLowerCase();
  if (!mayManageClient(id)) throw denied();
  const { module, enabled, revision, reason } = moduleAccessChange.parse(req.body);
  const result = await mongoose.connection.transaction(async session => {
    const row = await TenantModel.findOne({ _id: id, saasInternal: { $ne: true }, status: { $ne: "ARCHIVED" } }).select(fields).session(session).lean().exec();
    if (!row) throw new AppError("Entreprise cliente introuvable.", 404, "SAAS_CLIENT_NOT_FOUND");
    if ((row.saasModuleRevision ?? 0) !== revision) throw conflict();
    const modules = effectiveModuleAccess(row.saasModuleAccess);
    if (modules[module] === enabled) return { modules, revision };
    const previous = modules[module];
    modules[module] = enabled;
    const revisionFilter = revision === 0 ? { $or: [{ saasModuleRevision: 0 }, { saasModuleRevision: { $exists: false } }] } : { saasModuleRevision: revision };
    const updated = await TenantModel.updateOne({ _id: id, saasInternal: { $ne: true }, status: { $ne: "ARCHIVED" as const }, ...revisionFilter },
      { $set: { saasModuleAccess: modules }, $inc: { saasModuleRevision: 1 } }, { session, runValidators: true }).exec();
    if (updated.modifiedCount !== 1) throw conflict();
    await SaasEventModel.create([{
      tenantId: row._id, actorUserId: new Types.ObjectId(req.auth!.userId), action: "MODULE_ACCESS_CHANGED", targetId: id,
      details: { module, previous, enabled, reason },
    }], { session });
    return { modules, revision: revision + 1 };
  });
  res.json({ success: true, data: result });
}));