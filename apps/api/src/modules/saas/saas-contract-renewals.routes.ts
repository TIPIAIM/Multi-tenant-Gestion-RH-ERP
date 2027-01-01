import { Router, type RequestHandler } from "express";
import mongoose, { Types, type PipelineStage } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { isTrustedRequestOrigin } from "../../config/web-origin.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasContractModel } from "./saas-contracts.model.js";
import { SaasContractFollowupModel } from "./saas-contract-renewals.model.js";
import { SaasEventModel } from "./saas.models.js";
import { isSaasOperator, mayManageClient, operatorAccounts } from "./saas-policy.js";
import { contractId, literalSearch } from "./saas-contracts.policy.js";
import { followupSchema, renewalPeriodFilter, renewalQuerySchema, renewalWindows, type RenewalQuery } from "./saas-contract-renewals.policy.js";

const LIMIT = 20;
const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => { try { await fn(req, res, next); } catch (error) { next(error); } };
const missing = () => new AppError("Document contractuel introuvable ou non publié.", 404, "SAAS_CONTRACT_NOT_FOUND");
const conflict = () => new AppError("Le suivi a changé. Actualisez avant de réessayer.", 409, "SAAS_CONTRACT_FOLLOWUP_CONFLICT");
const count = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
export function contractRenewalPipeline(input: RenewalQuery, excluded: Types.ObjectId[], now = new Date()): PipelineStage[] {
  const w = renewalWindows(now, input.month);
  const search = input.q ? { $or: ["title", "reference", "company.name", "company.legalName"].map(field => ({ [field]: { $regex: literalSearch(input.q), $options: "i" } })) } : {};
  const finite = { $eq: [{ $type: "$endsOn" }, "string"] };
  const overdue = { $and: [finite, { $lt: ["$endsOn", w.today] }] };
  const due = { $and: [finite, { $gte: ["$endsOn", w.today] }, { $lte: ["$endsOn", w.horizon] }] };
  const followupDue = { $and: [{ $ne: ["$followup.status", "RESOLVED"] }, { $eq: [{ $type: "$followup.nextOn" }, "string"] }, { $lte: ["$followup.nextOn", w.today] }] };
  const filter = input.focus ? { _id: new Types.ObjectId(input.focus) } : { ...(input.day ? { endsOn: input.day } : renewalPeriodFilter(input.period, w)) };
  return [
    { $match: { status: "PUBLISHED", publishedAt: { $type: "date" }, tenantId: { $nin: excluded }, ...(input.kind === "ALL" ? {} : { kind: input.kind }) } },
    { $project: { tenantId: 1, title: 1, reference: 1, kind: 1, startsOn: 1, endsOn: 1, publishedAt: 1, "source.parentId": 1, "source.reference": 1 } },
    { $lookup: { from: TenantModel.collection.name, localField: "tenantId", foreignField: "_id", as: "company", pipeline: [{ $match: { _id: { $nin: excluded }, saasInternal: { $ne: true }, status: { $ne: "ARCHIVED" } } }, { $project: { name: 1, legalName: 1, saasAccessBlocked: 1 } }] } },
    { $unwind: "$company" }, { $match: search },
    { $lookup: { from: SaasContractFollowupModel.collection.name, let: { c: "$_id", tenant: "$tenantId" }, as: "tracking", pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$contractId", "$$c"] }, { $eq: ["$tenantId", "$$tenant"] }] } } }, { $project: { _id: 0, status: 1, nextOn: 1, revision: 1, note: 1, updatedAt: 1 } }, { $limit: 1 }] } },
    { $set: { followup: { $ifNull: [{ $arrayElemAt: ["$tracking", 0] }, { status: "PENDING", nextOn: null, revision: 0, note: "" }] },
      companyName: { $ifNull: ["$company.legalName", "$company.name"] }, platformBlocked: { $eq: ["$company.saasAccessBlocked", true] },
      daysUntil: { $cond: [finite, { $dateDiff: { startDate: { $dateFromString: { dateString: w.today, format: "%Y-%m-%d", timezone: "UTC" } }, endDate: { $dateFromString: { dateString: "$endsOn", format: "%Y-%m-%d", timezone: "UTC" } }, unit: "day" } }, null] },
    } },
    { $unset: ["tracking", "company"] },
    { $facet: {
      summary: [{ $group: { _id: null, total: { $sum: 1 }, overdue: count(overdue), due: count(due), noEnd: count({ $eq: ["$endsOn", null] }), future: count({ $and: [finite, { $gt: ["$endsOn", w.horizon] }] }), followupDue: count(followupDue), amendments: count({ $eq: ["$kind", "AMENDMENT"] }) } }],
      calendar: [{ $match: { endsOn: { $gte: w.monthStart, $lt: w.monthEnd } } }, { $group: { _id: "$endsOn", count: { $sum: 1 } } }, { $sort: { _id: 1 } }],
      total: [{ $match: filter }, { $count: "count" }],
      items: [{ $match: filter }, { $sort: { endsOn: 1, _id: 1 } }, { $skip: (input.page - 1) * LIMIT }, { $limit: LIMIT }, { $project: { _id: 0, id: { $toString: "$_id" }, tenantId: { $toString: "$tenantId" }, title: 1, reference: 1, kind: 1, startsOn: 1, endsOn: 1, companyName: 1, platformBlocked: 1, daysUntil: 1, source: 1, followup: 1 } }],
    } },
  ];
}

export const contractRenewalsRouter = Router();
contractRenewalsRouter.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!isSaasOperator(req.auth) || req.tenant?.saasInternal !== true) return next(new AppError("Réservé au propriétaire de la plateforme.", 403, "SAAS_OWNER_REQUIRED"));
  if (req.method !== "GET" && !isTrustedRequestOrigin(req)) return next(new AppError("Origine non autorisée.", 403, "SAAS_ORIGIN_FORBIDDEN"));
  next();
});
contractRenewalsRouter.get("/", handle(async (req, res) => {
  const input = renewalQuerySchema.parse(req.query);
  const excluded = operatorAccounts().map(item => new Types.ObjectId(item.split(":")[0]!));
  const [result] = await SaasContractModel.aggregate<{ summary: Record<string, number>[]; total: { count: number }[]; calendar: { _id: string; count: number }[]; items: unknown[] }>(contractRenewalPipeline(input, excluded)).allowDiskUse(true).option({ maxTimeMS: 8000 }).exec();
  const { _id: _ignored, ...counts } = result?.summary[0] ?? {};
  res.json({ success: true, data: { summary: { total: 0, overdue: 0, due: 0, noEnd: 0, future: 0, followupDue: 0, amendments: 0, ...counts }, calendar: (result?.calendar ?? []).map(row => ({ day: row._id, count: row.count })), total: result?.total[0]?.count ?? 0, items: result?.items ?? [], page: input.page, limit: LIMIT } });
}));
contractRenewalsRouter.post("/:id/followup", handle(async (req, res) => {
  const id = contractId.parse(req.params.id), { revision, ...input } = followupSchema.parse(req.body);
  const result = await mongoose.connection.transaction(async session => {
    const contract = await SaasContractModel.findOne({ _id: id, status: "PUBLISHED", publishedAt: { $type: "date" } }).select("tenantId reference").session(session).lean().exec();
    if (!contract || !mayManageClient(String(contract.tenantId))) throw missing();
    const tenant = await TenantModel.findOne({ _id: contract.tenantId, saasInternal: { $ne: true }, status: { $ne: "ARCHIVED" } }).select("_id saasInternal").session(session).lean().exec();
    if (!tenant || tenant.saasInternal) throw missing();
    const scope = { contractId: contract._id, tenantId: contract.tenantId };
    const existing = await SaasContractFollowupModel.findOne(scope).session(session).lean().exec();
    if ((existing?.revision ?? 0) !== revision) throw conflict();
    const actorId = new Types.ObjectId(req.auth!.userId);
    if (!existing) {
      try { await SaasContractFollowupModel.create([{ ...scope, ...input, revision: 1, actorId }], { session }); }
      catch (error) { if ((error as { code?: number }).code === 11000) throw conflict(); throw error; }
    } else {
      const updated = await SaasContractFollowupModel.updateOne({ ...scope, revision }, { $set: { ...input, actorId }, $inc: { revision: 1 } }, { session, runValidators: true }).exec();
      if (updated.modifiedCount !== 1) throw conflict();
    }
    await SaasEventModel.create([{ tenantId: tenant._id, actorUserId: actorId, action: "CONTRACT_FOLLOWUP_CHANGED", targetId: id, details: { reference: contract.reference, ...input, revision: revision + 1 } }], { session });
    return { ...input, revision: revision + 1 };
  });
  res.json({ success: true, data: result });
}));
