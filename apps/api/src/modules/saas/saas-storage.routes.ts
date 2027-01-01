import { Router, type RequestHandler } from "express";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { requireTrustedMutationOrigin } from "../../middlewares/mutation-origin.middleware.js";
import { isSaasOperator, operatorAccounts } from "./saas-policy.js";
import { companyQuotaRows, getPlanQuotas, quotaIndicator, quotaScope, quotaWrite, storageIdSchema, writeQuota } from "./saas-storage-quota.js";
import { actionInput, fileAction, fileKey, filesQuery } from "./saas-storage-vault.policy.js";
import { changeCompanyFile, downloadCompanyFile, listCompanyFiles } from "./saas-storage-vault.service.js";
import { hydrateResourceUsage, resourceUsageMonitor } from "./saas-resource-usage.service.js";

export const storageOwnerRouter = Router();
const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => { try { await fn(req, res, next); } catch (error) { if (res.headersSent) res.destroy(); else next(error); } };
storageOwnerRouter.use((req, res, next) => {
  if (!req.auth || !isSaasOperator(req.auth) || req.tenant?.saasInternal !== true) return next(new AppError("Réservé au propriétaire.", 403, "STORAGE_OWNER_REQUIRED"));
  res.set("Cache-Control", "private, no-store"); res.set("X-Content-Type-Options", "nosniff"); next();
}, requireTrustedMutationOrigin);
const companyQuery = z.object({ q: z.string().trim().max(80).default(""), page: z.coerce.number().int().min(1).max(10000).default(1) }).strict();
const pickerQuery = companyQuery.extend({ customers: z.enum(["0", "1"]).default("0"), vip: z.enum(["0", "1"]).default("0") }).strict();
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
async function company(value: unknown) {
  const id = storageIdSchema.parse(value), row = await TenantModel.findById(id).select("name slug").lean().exec();
  if (!row) throw new AppError("Entreprise introuvable.", 404, "STORAGE_COMPANY_NOT_FOUND");
  return { id: String(row._id), slug: row.slug, name: row.name };
}
storageOwnerRouter.get("/companies", handle(async (req, res) => {
  const input = pickerQuery.parse(req.query), filter = { ...(input.q ? { name: { $regex: literal(input.q), $options: "i" } } : {}),
    ...(input.customers === "1" || input.vip === "1" ? { saasInternal: { $ne: true }, _id: { $nin: operatorAccounts().map(value => value.split(":")[0]!) } } : {}), ...(input.vip === "1" ? { "saasLicense.kind": "VIP" as const } : {}) }, limit = 20;
  const [total, rows] = await Promise.all([TenantModel.countDocuments(filter), TenantModel.find(filter).select("name status saasInternal saasLicense.planName saasLicense.kind").sort({ name: 1, _id: 1 }).skip((input.page - 1) * limit).limit(limit).lean().exec()]);
  res.json({ success: true, data: { items: rows.map(t => ({ id: String(t._id), name: t.name, status: t.status, internal: t.saasInternal === true, planName: t.saasLicense?.planName ?? "Sans abonnement", licenseKind: t.saasLicense?.kind ?? null })), total, page: input.page, limit } });
}));
storageOwnerRouter.get("/quotas/plans", handle(async (_req, res) => { res.json({ success: true, data: await getPlanQuotas() }); }));
export async function quotaMeasurements(ids: string[]) {
  const rows = await companyQuotaRows(ids);
  return new Map([...rows].map(([id, row]) => {
    const measured = resourceUsageMonitor.companyUsage(id);
    return [id, { ...row, mongo: quotaIndicator(row.effective.mongoMiB, measured.mongo.bytes, measured.mongo.state, measured.mongo.asOf), cloud: quotaIndicator(row.effective.cloudMiB, measured.cloud.bytes, measured.cloud.state, measured.cloud.asOf) }] as const;
  }));
}
storageOwnerRouter.get("/quotas/alerts", handle(async (req, res) => {
  const query = companyQuery.parse(req.query); await hydrateResourceUsage();
  const directory = resourceUsageMonitor.customerDirectory();
  const measured = directory.filter(t => t.name.toLocaleLowerCase("fr").includes(query.q.toLocaleLowerCase("fr")));
  const values = await quotaMeasurements(measured.map(t => t.id));
  const freshPercent = (row: { mongo: ReturnType<typeof quotaIndicator>; cloud: ReturnType<typeof quotaIndicator> }) => Math.max(row.mongo.stale ? -1 : row.mongo.percent ?? -1, row.cloud.stale ? -1 : row.cloud.percent ?? -1);
  const rows = measured.flatMap(t => { const quota = values.get(t.id); return quota && Math.max(quota.mongo.percent ?? -1, quota.cloud.percent ?? -1) >= 70 ? [{ ...t, ...quota }] : []; })
    .sort((a,b) => freshPercent(b)-freshPercent(a) || Math.max(b.mongo.percent ?? 0,b.cloud.percent ?? 0)-Math.max(a.mongo.percent ?? 0,a.cloud.percent ?? 0) || a.name.localeCompare(b.name,"fr"));
  const limit = 20;
  res.json({ success: true, data: { items: rows.slice((query.page-1)*limit,query.page*limit), total: rows.length, limit, page: query.page,
    measured: directory.some(t => { const source=resourceUsageMonitor.companyUsage(t.id); return source.mongo.bytes !== null || source.cloud.bytes !== null; }),
    summary: { current: rows.filter(row => freshPercent(row) >= 70).length, historical: rows.filter(row => freshPercent(row) < 70).length } } });
}));
storageOwnerRouter.get("/quotas/companies/:id", handle(async (req, res) => {
  const id = storageIdSchema.parse(req.params.id); await hydrateResourceUsage(); const row = (await quotaMeasurements([id])).get(id);
  if (!row) throw new AppError("Entreprise cliente introuvable.", 404, "STORAGE_COMPANY_NOT_FOUND");
  res.json({ success: true, data: row });
}));
storageOwnerRouter.patch("/quotas/:scope/:id", handle(async (req, res) => {
  res.json({ success: true, data: await writeQuota(quotaScope.parse(req.params.scope), storageIdSchema.parse(req.params.id), quotaWrite.parse(req.body), req.auth!.userId) });
}));
storageOwnerRouter.get("/companies/:id/files", handle(async (req, res) => {
  const input = filesQuery.parse(req.query), target = await company(req.params.id);
  res.json({ success: true, data: await listCompanyFiles(target, input, req.auth!.userId) });
}));
storageOwnerRouter.post("/companies/:id/files/:key/:action", handle(async (req, res) => {
  const key = fileKey.parse(req.params.key), action = fileAction.parse(req.params.action), input = actionInput.parse(req.body), target = await company(req.params.id);
  if (action === "download" || action === "download-copy") {
    const result = await downloadCompanyFile(target, key, req.auth!.userId, input.reason, input.version, action === "download-copy");
    try { res.type("application/octet-stream").attachment(result.name).set("Content-Security-Policy", "sandbox; default-src 'none'"); await pipeline(result.stream, res); }
    finally { result.stream.destroy(); result.release(); }
  } else res.json({ success: true, data: await changeCompanyFile(target, key, req.auth!.userId, action, input.reason, input.version, input.confirmation) });
}));
