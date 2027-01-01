import mongoose, { Schema, Types, type PipelineStage } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasBillingModel, SaasEventModel } from "./saas.models.js";
import { operatorAccounts } from "./saas-policy.js";
import { RESOURCE_LIMITS } from "./saas-resource-usage.policy.js";
import { ResourceUsageSnapshotModel } from "./saas-resource-usage.service.js";
import { companyQuotaRows } from "./saas-storage-quota.js";
import { analyseProfitability, defaultProfitabilitySettings, profitabilitySettingsInput, selectProfitabilityRows, type ProfitabilitySettings, type profitabilityQuery } from "./saas-profitability.policy.js";
import type { z } from "zod";

type SettingsRow = Omit<ProfitabilitySettings, "revision"> & { _id: string; revision: number; updatedBy: Types.ObjectId };
const bounded = (max: number, min = 0) => ({ type: Number, default: null, min, max, validate: { validator: (n: number | null) => n === null || Number.isSafeInteger(n) } });
const schema = new Schema<SettingsRow>({ _id: String, revision: { type: Number, min: 1, required: true },
  hostingGnf: bounded(42_480_000_000), mongoGnf: bounded(42_480_000_000), cloudGnf: bounded(42_480_000_000),
  mongoCapacityMiB: bounded(1_048_576, 1), cloudCapacityMiB: bounded(1_048_576, 1), mongoGrowthBps: bounded(10_000), cloudGrowthBps: bounded(10_000),
  updatedBy: { type: Schema.Types.ObjectId, required: true },
}, { timestamps: true, versionKey: false });
export const ProfitabilitySettingsModel = mongoose.model("SaasProfitabilitySettings", schema);
const SETTINGS_ID = "technical-costs-v1";
function view(row: SettingsRow | null): ProfitabilitySettings {
  if (!row) return defaultProfitabilitySettings();
  return profitabilitySettingsInput.parse({ revision: row.revision, hostingGnf: row.hostingGnf, mongoGnf: row.mongoGnf, cloudGnf: row.cloudGnf,
    mongoCapacityMiB: row.mongoCapacityMiB, cloudCapacityMiB: row.cloudCapacityMiB, mongoGrowthBps: row.mongoGrowthBps, cloudGrowthBps: row.cloudGrowthBps });
}
export async function readProfitabilitySettings() { return view(await ProfitabilitySettingsModel.findById(SETTINGS_ID).lean().exec()); }
const conflict = () => new AppError("Ces paramètres ont changé. Actualisez avant de réessayer.", 409, "SAAS_PROFITABILITY_CONFLICT");
export async function saveProfitabilitySettings(input: ProfitabilitySettings, actor: string) {
  const { revision, ...fields } = profitabilitySettingsInput.parse(input);
  try {
    if (revision === 0) {
      try { await ProfitabilitySettingsModel.createCollection(); }
      catch (error) { if ((error as { code?: number }).code !== 48) throw error; }
    }
    return await mongoose.connection.transaction(async session => {
      const previous = await ProfitabilitySettingsModel.findById(SETTINGS_ID).session(session).lean().exec();
      if ((previous?.revision ?? 0) !== revision) throw conflict();
      const row = await ProfitabilitySettingsModel.findOneAndUpdate({ _id: SETTINGS_ID, ...(previous ? { revision } : { revision: { $exists: false } }) },
        { $set: { ...fields, revision: revision + 1, updatedBy: actor } }, { upsert: !previous, session, returnDocument: "after", runValidators: true }).lean().exec();
      if (!row) throw conflict();
      const current = view(row);
      await SaasEventModel.create([{ actorUserId: actor, action: "PROFITABILITY_SETTINGS_UPDATED", targetId: SETTINGS_ID, details: { previous: view(previous), current } }], { session });
      return current;
    });
  } catch (error) { if ((error as { code?: number }).code === 11000) throw conflict(); throw error; }
}

// Keep the financial snapshot rule identical to Finance: never derive HT from a current tax rate.
const fiscalKnown = { $cond: [{ $and: [{ $isNumber: "$netHtGnf" }, { $isNumber: "$vatGnf" }] },
  { $and: [{ $gt: ["$netHtGnf", 0] }, { $gte: ["$vatGnf", 0] }, { $eq: [{ $add: ["$netHtGnf", "$vatGnf"] }, "$amountGnf"] }] }, false] };
type CashRow = { _id: Types.ObjectId; htGnf: number; unallocatedCount: number };
type MrrRow = { _id: Types.ObjectId; mrrGnf: number | null };
export function profitabilityRevenuePipeline(ids: Types.ObjectId[], now: Date): PipelineStage[] {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const cash = { paidAt: { $gte: monthStart, $lte: now } }, recurring = { paidAt: { $lte: now }, periodStart: { $lte: now }, periodEnd: { $gt: now } };
  return [
    { $match: { tenantId: { $in: ids }, status: "PAID", $or: [cash, recurring] } },
    { $project: { tenantId: 1, paidAt: 1, periodStart: 1, periodEnd: 1, months: 1, fiscalKnown, netHtGnf: 1 } },
    { $facet: {
      cash: [{ $match: cash }, { $group: { _id: "$tenantId", htGnf: { $sum: { $cond: ["$fiscalKnown", "$netHtGnf", 0] } }, unallocatedCount: { $sum: { $cond: ["$fiscalKnown", 0, 1] } } } }],
      recurring: [{ $match: recurring }, { $sort: { tenantId: 1, periodStart: -1, paidAt: -1, _id: -1 } }, { $group: { _id: "$tenantId", invoice: { $first: "$$ROOT" } } },
        { $project: { mrrGnf: { $cond: [{ $and: ["$invoice.fiscalKnown", { $in: ["$invoice.months", [1, 3, 6, 12, 24, 36]] }] }, { $round: [{ $divide: ["$invoice.netHtGnf", "$invoice.months"] }, 0] }, null] } } }],
    } },
  ];
}

export async function getProfitability(input: z.infer<typeof profitabilityQuery>, now = new Date()) {
  const excluded = operatorAccounts().map(account => new Types.ObjectId(account.split(":")[0]!));
  const [settings, tenants, stored] = await Promise.all([
    readProfitabilitySettings(),
    TenantModel.find({ saasInternal: { $ne: true }, _id: { $nin: excluded } }).select("name status saasLicense").sort({ _id: 1 }).limit(RESOURCE_LIMITS.tenants + 1).maxTimeMS(6000).lean().exec(),
    ResourceUsageSnapshotModel.findById("latest-v1").select("snapshot").maxTimeMS(3000).lean().exec(),
  ]);
  if (tenants.length > RESOURCE_LIMITS.tenants) throw new AppError("Trop d'entreprises pour un calcul exhaustif. Aucun résultat partiel n'est affiché.", 503, "SAAS_PROFITABILITY_LIMIT");
  const ids = tenants.map(tenant => tenant._id), companyIds = ids.map(String);
  const [revenue, quotas] = await Promise.all([
    ids.length ? SaasBillingModel.aggregate<{ cash: CashRow[]; recurring: MrrRow[] }>(profitabilityRevenuePipeline(ids, now)).option({ maxTimeMS: 6000, allowDiskUse: false }).exec() : [],
    companyQuotaRows(companyIds),
  ]);
  const cash = new Map((revenue[0]?.cash ?? []).map(row => [String(row._id), row])), recurring = new Map((revenue[0]?.recurring ?? []).map(row => [String(row._id), row]));
  const companies = tenants.map(tenant => {
    const id = String(tenant._id), license = tenant.saasLicense;
    const activePaid = tenant.status === "ACTIVE" && license?.kind === "PAID" && !license.suspended && new Date(license.endsAt) > now;
    const quota = quotas.get(id)?.effective, payment = cash.get(id);
    return { id, name: tenant.name, status: tenant.status, planName: license?.planName ?? "Sans abonnement", licenseKind: license?.kind ?? null, activePaid,
      mrrGnf: activePaid ? recurring.get(id)?.mrrGnf ?? null : 0, cashHtGnf: payment?.htGnf ?? 0, unallocatedCount: payment?.unallocatedCount ?? 0,
      mongoLimitMiB: quota?.mongoMiB ?? null, cloudLimitMiB: quota?.cloudMiB ?? null };
  });
  const result = analyseProfitability(companies, settings, stored?.snapshot ?? null, now.getTime());
  return { asOf: now.toISOString(), settings, summary: result.summary, capacity: result.capacity, ...selectProfitabilityRows(result.rows, input) };
}
