import { Router, type RequestHandler } from "express";
import { AppError } from "../../core/errors/app-error.js";
import { isSaasOperator } from "./saas-policy.js";
import { configHistoryQuery, configHistoryRevision, configurationUpdateSchema } from "./saas-platform-settings.policy.js";
import { getPlatformSettings, SaasPlatformSettingsHistoryModel, updatePlatformSettings } from "./saas-platform-settings.model.js";

const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => { try { await fn(req, res, next); } catch (error) { next(error); } };
export const platformSettingsRouter = Router();
platformSettingsRouter.use((req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!isSaasOperator(req.auth) || req.tenant?.saasInternal !== true) return next(new AppError("Réservé au propriétaire de la plateforme.", 403, "SAAS_CONFIGURATION_FORBIDDEN"));
  next();
});
platformSettingsRouter.get("/", handle(async (_req, res) => { res.json({ success: true, data: await getPlatformSettings() }); }));
platformSettingsRouter.patch("/", handle(async (req, res) => {
  const input = configurationUpdateSchema.parse(req.body);
  res.json({ success: true, data: await updatePlatformSettings(input, req.auth!.userId) });
}));
platformSettingsRouter.get("/history", handle(async (req, res) => {
  const { page } = configHistoryQuery.parse(req.query), limit = 20;
  const [rows, total] = await Promise.all([SaasPlatformSettingsHistoryModel.find().select("revision section actorUserId createdAt").sort({ revision: -1 }).skip((page - 1) * limit).limit(limit).lean().exec(), SaasPlatformSettingsHistoryModel.countDocuments().exec()]);
  res.json({ success: true, data: { items: rows.map(row => ({ revision: row.revision, section: row.section, actorUserId: String(row.actorUserId), createdAt: row.createdAt })), page, limit, total } });
}));
platformSettingsRouter.get("/history/:revision", handle(async (req, res) => {
  const row = await SaasPlatformSettingsHistoryModel.findOne({ revision: configHistoryRevision.parse(req.params.revision) }).lean().exec();
  if (!row) throw new AppError("Version introuvable.", 404, "SAAS_CONFIGURATION_NOT_FOUND");
  res.json({ success: true, data: { revision: row.revision, section: row.section, values: row.values, createdAt: row.createdAt } });
}));
export const platformTermsRouter = Router();
platformTermsRouter.get("/", handle(async (_req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ success: true, data: (await getPlatformSettings()).terms });
}));
