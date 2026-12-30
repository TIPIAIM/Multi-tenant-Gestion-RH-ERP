import mongoose, { Schema, Types, type ClientSession, type Model, type PipelineStage } from "mongoose";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { SaasEventModel, SaasPlanModel } from "./saas.models.js";

export const costCategories = ["HOSTING", "STORAGE", "SUPPORT", "MARKETING", "SOFTWARE", "OTHER"] as const;
type CostCategory = typeof costCategories[number];
interface OperatingCost {
  label: string; category: CostCategory; amountHtGnf: number; spentAt: Date;
  planId?: string | null; planName?: string | null; reference?: string;
  status: "RECORDED" | "VOID"; revision: number; voidReason?: string; voidedAt?: Date;
  createdBy: Types.ObjectId; updatedBy: Types.ObjectId; createdAt: Date;
}
const schema = new Schema<OperatingCost>({
  label: { type: String, required: true, trim: true, minlength: 3, maxlength: 140 },
  category: { type: String, enum: [...costCategories], required: true },
  amountHtGnf: { type: Number, min: 1, max: 42_480_000_000, required: true, validate: Number.isSafeInteger },
  spentAt: { type: Date, required: true },
  planId: { type: String, default: null }, planName: { type: String, default: null },
  reference: { type: String, trim: true, maxlength: 100 },
  status: { type: String, enum: ["RECORDED", "VOID"], default: "RECORDED" },
  revision: { type: Number, default: 0, min: 0 }, voidReason: { type: String, maxlength: 250 }, voidedAt: Date,
  createdBy: { type: Schema.Types.ObjectId, required: true }, updatedBy: { type: Schema.Types.ObjectId, required: true },
}, { timestamps: true, versionKey: false });
schema.index({ status: 1, spentAt: -1, _id: -1 });
schema.index({ spentAt: -1, _id: -1 });
export const SaasOperatingCostModel = (mongoose.models.SaasOperatingCost as Model<OperatingCost> | undefined) ?? mongoose.model<OperatingCost>("SaasOperatingCost", schema);
export const ensureSaasCostIndexes = () => SaasOperatingCostModel.createIndexes();

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const instant = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(instant.getTime()) && instant.toISOString().slice(0, 10) === value && instant.getUTCFullYear() >= 2000 && instant.getTime() <= Date.now();
}, "Date de décaissement invalide.").transform(value => new Date(`${value}T00:00:00.000Z`));
export const costInput = z.object({
  label: z.string().trim().min(3).max(140), category: z.enum(costCategories),
  amountHtGnf: z.number().int().min(1).max(42_480_000_000), spentAt: date,
  planId: objectId.nullable(), reference: z.string().trim().max(100).optional(),
}).strict();
export const costEdit = costInput.extend({ revision: z.number().int().min(0) }).strict();
export const costVoid = z.object({ revision: z.number().int().min(0), reason: z.string().trim().min(3).max(250) }).strict();
export const costListQuery = z.object({ year: z.coerce.number().int().min(2000).max(9998), page: z.coerce.number().int().min(1).max(10000).default(1),
  status: z.enum(["all", "recorded", "void"]).default("all"), q: z.string().trim().max(80).default(""),
  month: z.coerce.number().int().min(1).max(12).optional(), category: z.enum(costCategories).optional() }).strict();

function view(row: OperatingCost & { _id: Types.ObjectId }) {
  return { id: String(row._id), label: row.label, category: row.category, amountHtGnf: row.amountHtGnf,
    spentAt: row.spentAt.toISOString().slice(0, 10), planId: row.planId ?? null, planName: row.planName ?? null,
    reference: row.reference ?? "", status: row.status, revision: row.revision, voidReason: row.voidReason };
}
function auditSnapshot(row: OperatingCost) {
  return { label: row.label, category: row.category, amountHtGnf: row.amountHtGnf, spentAt: row.spentAt,
    planId: row.planId ?? null, planName: row.planName ?? null, reference: row.reference ?? "", status: row.status, revision: row.revision };
}
function range(year: number, now: Date) { return { $gte: new Date(Date.UTC(year, 0, 1)), $lt: new Date(Date.UTC(year + 1, 0, 1)), $lte: now }; }
function conflict() { return new AppError("Cette charge a déjà été modifiée ou annulée. Actualisez le journal.", 409, "SAAS_COST_CONFLICT"); }
async function allocation(planId: string | null, session: ClientSession) {
  if (!planId) return { planId: null, planName: null };
  const plan = await SaasPlanModel.findById(planId).select("name").session(session).lean().exec();
  if (!plan) throw new AppError("Offre inconnue.", 404, "SAAS_COST_PLAN_NOT_FOUND");
  return { planId: String(plan._id), planName: plan.name };
}
async function audit(actor: string, id: Types.ObjectId, action: string, details: Record<string, unknown>, session: ClientSession) {
  await SaasEventModel.create([{ actorUserId: new Types.ObjectId(actor), action, targetId: String(id), details }], { session });
}
export async function createOperatingCost(input: z.output<typeof costInput>, actor: string) {
  return mongoose.connection.transaction(async session => {
    const { planId, ...fields } = input;
    const [row] = await SaasOperatingCostModel.create([{ ...fields, ...await allocation(planId, session), createdBy: actor, updatedBy: actor }], { session });
    if (!row) throw new Error("Création de charge impossible.");
    await audit(actor, row._id, "FINANCE_COST_CREATED", { current: auditSnapshot(row) }, session);
    return view(row);
  });
}
export async function editOperatingCost(rawId: string, input: z.output<typeof costEdit>, actor: string) {
  const id = objectId.parse(rawId);
  return mongoose.connection.transaction(async session => {
    const { revision, planId, ...fields } = input;
    const existing = await SaasOperatingCostModel.findOne({ _id: id, status: "RECORDED", revision }).session(session).lean().exec();
    if (!existing) throw conflict();
    const row = await SaasOperatingCostModel.findOneAndUpdate({ _id: id, status: "RECORDED", revision },
      { $set: { ...fields, ...await allocation(planId, session), reference: fields.reference ?? "", updatedBy: actor }, $inc: { revision: 1 } },
      { returnDocument: "after", runValidators: true, session }).exec();
    if (!row) throw conflict();
    await audit(actor, row._id, "FINANCE_COST_UPDATED", { previous: auditSnapshot(existing), current: auditSnapshot(row) }, session);
    return view(row);
  });
}
export async function voidOperatingCost(rawId: string, input: z.output<typeof costVoid>, actor: string) {
  const id = objectId.parse(rawId);
  return mongoose.connection.transaction(async session => {
    const row = await SaasOperatingCostModel.findOneAndUpdate({ _id: id, status: "RECORDED", revision: input.revision },
      { $set: { status: "VOID", voidedAt: new Date(), voidReason: input.reason, updatedBy: actor }, $inc: { revision: 1 } },
      { returnDocument: "after", runValidators: true, session }).exec();
    if (!row) throw conflict();
    await audit(actor, row._id, "FINANCE_COST_VOIDED", { current: auditSnapshot(row), reason: input.reason }, session);
    return view(row);
  });
}
export async function listOperatingCosts(input: z.output<typeof costListQuery>, now = new Date(), exporting = false) {
  const filters: Record<string, unknown> = { spentAt: range(input.year, now), ...(input.status === "all" ? {} : { status: input.status.toUpperCase() }) };
  if (input.month) filters.spentAt = { $gte: new Date(Date.UTC(input.year, input.month - 1, 1)), $lt: new Date(Date.UTC(input.year, input.month, 1)), $lte: now };
  if (input.category) filters.category = input.category;
  if (input.q) {
    const pattern = input.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filters.$or = ["label", "reference", "planName"].map(field => ({ [field]: { $regex: pattern, $options: "i" } }));
  }
  const limit = exporting ? 1000 : 25;
  const [result] = await SaasOperatingCostModel.aggregate<{ items: (OperatingCost & { _id: Types.ObjectId })[]; total: { count: number }[] }>([
    { $match: filters }, { $sort: { spentAt: -1, _id: -1 } },
    { $facet: { total: [{ $count: "count" }], items: [{ $skip: exporting ? 0 : (input.page - 1) * limit }, { $limit: limit },
      { $project: { label: 1, category: 1, amountHtGnf: 1, spentAt: 1, planId: 1, planName: 1, reference: 1, status: 1, revision: 1, voidReason: 1 } }] } },
  ]).exec();
  const rows = result?.items ?? [], total = result?.total[0]?.count ?? 0;
  if (exporting && total > limit) throw new AppError(`Plus de ${limit} charges. Affinez les filtres avant l'export.`, 409, "SAAS_FINANCE_EXPORT_LIMIT");
  return { items: rows.map(view), total, page: exporting ? 1 : input.page, limit };
}

export type CostGroup<K> = { _id: K; amountHtGnf: number; count: number };
export type CostRows = { months: CostGroup<number>[]; offers: (CostGroup<string | null> & { name: string | null })[]; categories: CostGroup<CostCategory>[] };
export const emptyCostRows = (): CostRows => ({ months: [], offers: [], categories: [] });
export async function getOperatingCostRows(year: number, now: Date): Promise<CostRows> {
  const sums = { amountHtGnf: { $sum: "$amountHtGnf" }, count: { $sum: 1 } };
  const pipeline: PipelineStage[] = [
    { $match: { status: "RECORDED", spentAt: range(year, now) } },
    { $project: { amountHtGnf: 1, spentAt: 1, planId: 1, planName: 1, category: 1 } },
    { $facet: { months: [{ $group: { _id: { $month: "$spentAt" }, ...sums } }],
      offers: [{ $sort: { spentAt: -1, _id: -1 } }, { $group: { _id: "$planId", name: { $first: "$planName" }, ...sums } }],
      categories: [{ $group: { _id: "$category", ...sums } }] } },
  ];
  const [result] = await SaasOperatingCostModel.aggregate<CostRows>(pipeline).exec();
  return result ?? emptyCostRows();
}

type Revenue = { htGnf: number; unallocatedCount: number };
export function costAnalysis(months: (Revenue & { month: number })[], offers: (Revenue & { id: string; name: string })[], costs: CostRows) {
  const byMonth = months.map(row => {
    const cost = costs.months.find(item => item._id === row.month);
    return { month: row.month, htGnf: row.htGnf, costHtGnf: cost?.amountHtGnf ?? 0, costCount: cost?.count ?? 0, unallocatedCount: row.unallocatedCount };
  });
  const total = byMonth.reduce((sum, row) => sum + row.costHtGnf, 0);
  const count = byMonth.reduce((sum, row) => sum + row.costCount, 0);
  const shared = costs.offers.find(row => row._id === null);
  const revenues = new Map(offers.map(row => [row.id, row]));
  const direct = new Map(costs.offers.filter(row => row._id !== null).map(row => [row._id!, row]));
  const profitability = [...new Set([...revenues.keys(), ...direct.keys()])].map(id => {
    const revenue = revenues.get(id); const cost = direct.get(id);
    const htGnf = revenue?.htGnf ?? 0, costHtGnf = cost?.amountHtGnf ?? 0;
    const contributionGnf = cost ? htGnf - costHtGnf : null;
    return { id, name: revenue?.name ?? cost?.name ?? "Offre archivée", htGnf, costHtGnf, costCount: cost?.count ?? 0,
      unallocatedCount: revenue?.unallocatedCount ?? 0, contributionGnf,
      contributionRatePct: contributionGnf !== null && htGnf > 0 && !revenue?.unallocatedCount ? Math.round(contributionGnf / htGnf * 1000) / 10 : null };
  }).sort((a, b) => b.htGnf - a.htGnf || a.name.localeCompare(b.name));
  return { totalCostHtGnf: total, costCount: count, sharedCostHtGnf: shared?.amountHtGnf ?? 0,
    directCostHtGnf: total - (shared?.amountHtGnf ?? 0), balanceHtGnf: count ? months.reduce((sum, row) => sum + row.htGnf, 0) - total : null,
    months: byMonth, offers: profitability, categories: costs.categories.map(row => ({ category: row._id, amountHtGnf: row.amountHtGnf, count: row.count })) };
}
