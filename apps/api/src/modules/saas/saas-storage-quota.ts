import mongoose, { Schema, Types } from "mongoose";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasEventModel, SaasPlanModel } from "./saas.models.js";
import { mayManageClient } from "./saas-policy.js";
import type { ResourceState } from "./saas-resource-usage.policy.js";
import { activeStorageExtensions } from "./saas-storage-extensions.model.js";
import { combineExtensionQuota } from "./saas-storage-extensions.policy.js";

export const storageIdSchema = z.string().regex(/^[a-f\d]{24}$/i);
const mib = z.number().int().min(1).max(1_048_576).nullable();
const extraMiB = z.number().int().min(0).max(1_048_576);
export const quotaScope = z.enum(["PLAN", "TENANT"]);
export const quotaWrite = z.union([z.object({ revision: z.number().int().min(0), mongoMiB: mib, cloudMiB: mib, inherit: z.literal(false).optional() }).strict(),
  z.object({ revision: z.number().int().min(0), inherit: z.literal(true) }).strict(),
  z.object({ revision: z.number().int().min(0), mode: z.literal("EXTRA"), extraMongoMiB: extraMiB, extraCloudMiB: extraMiB }).strict()
    .refine(value => value.extraMongoMiB > 0 || value.extraCloudMiB > 0, "Précisez un supplément de stockage.")]);
type Scope = z.infer<typeof quotaScope>;
type Quota = { mongoMiB: number | null; cloudMiB: number | null };
type Supplement = { extraMongoMiB?: number; extraCloudMiB?: number };
type Row = Quota & Supplement & { scope: Scope; targetId: Types.ObjectId; revision: number; inherit: boolean; updatedBy: Types.ObjectId; updatedAt: Date };
const schema = new Schema<Row>({ scope: { type: String, enum: ["PLAN", "TENANT"], required: true }, targetId: { type: Schema.Types.ObjectId, required: true },
  mongoMiB: { type: Number, default: null, min: 1, max: 1_048_576 }, cloudMiB: { type: Number, default: null, min: 1, max: 1_048_576 },
  extraMongoMiB: { type: Number, default: 0, min: 0, max: 1_048_576 }, extraCloudMiB: { type: Number, default: 0, min: 0, max: 1_048_576 },
  inherit: { type: Boolean, default: false }, revision: { type: Number, required: true }, updatedBy: { type: Schema.Types.ObjectId, required: true } }, { timestamps: true, versionKey: false });
schema.index({ scope: 1, targetId: 1 }, { unique: true });
export const StorageQuotaModel = mongoose.model("SaasStorageQuota", schema);
export const defaultQuota: Quota = { mongoMiB: null, cloudMiB: null };
const dto = (row?: Row | null) => ({ mongoMiB: row?.mongoMiB ?? null, cloudMiB: row?.cloudMiB ?? null, revision: row?.revision ?? 0, inherit: row?.inherit ?? true,
  extraMongoMiB: row?.extraMongoMiB ?? 0, extraCloudMiB: row?.extraCloudMiB ?? 0 });

export function effectiveStorageQuota(plan?: Quota | null, tenant?: (Quota & Supplement & { inherit?: boolean }) | null) {
  if (tenant && !tenant.inherit) return { mongoMiB: tenant.mongoMiB, cloudMiB: tenant.cloudMiB, source: "TENANT" as const };
  if (plan) {
    const mongo = plan.mongoMiB === null ? 0 : tenant?.extraMongoMiB ?? 0, cloud = plan.cloudMiB === null ? 0 : tenant?.extraCloudMiB ?? 0;
    return { mongoMiB: plan.mongoMiB === null ? null : plan.mongoMiB + mongo, cloudMiB: plan.cloudMiB === null ? null : plan.cloudMiB + cloud, source: mongo || cloud ? "PLAN_PLUS" as const : "PLAN" as const };
  }
  return { ...defaultQuota, source: "NONE" as const };
}
export const QUOTA_FRESH_MS = 3600_000;
export function quotaIndicator(limitMiB: number | null, bytes: number | null | undefined, state: ResourceState, asOf: string | null, now = Date.now()) {
  const limitBytes = limitMiB == null ? null : limitMiB * 1024 ** 2;
  const measured = typeof bytes === "number" && bytes >= 0 && Number.isFinite(bytes) ? bytes : null;
  const percent = limitBytes && measured !== null ? measured / limitBytes * 100 : null;
  const level = percent === null ? (limitBytes === null ? "UNLIMITED" : "UNKNOWN") : percent >= 100 ? "EXCEEDED" : percent >= 95 ? "CRITICAL" : percent >= 85 ? "HIGH" : percent >= 70 ? "WARNING" : "NORMAL";
  const timestamp = asOf ? Date.parse(asOf) : NaN;
  return { limitMiB, bytes: measured, percent, level, asOf, stale: measured !== null && (state !== "OK" || !Number.isFinite(timestamp) || timestamp > now + 60_000 || now - timestamp > QUOTA_FRESH_MS) };
}

export async function getPlanQuotas() {
  const plans = await SaasPlanModel.find().select("name active").sort({ active: -1, name: 1 }).limit(100).lean().exec();
  const rows = await StorageQuotaModel.find({ scope: "PLAN", targetId: { $in: plans.map(p => p._id) } }).lean().exec();
  const byId = new Map(rows.map(r => [String(r.targetId), r]));
  return plans.map(p => ({ id: String(p._id), name: p.name, active: p.active, ...dto(byId.get(String(p._id))) }));
}

export async function companyQuotaRows(ids: string[]) {
  const customerIds = ids.filter(id => mayManageClient(id));
  const tenants = customerIds.length ? await TenantModel.find({ _id: { $in: customerIds }, saasInternal: { $ne: true } }).select("name saasLicense").lean().exec() : [];
  const planIds = [...new Set(tenants.map(t => t.saasLicense?.kind === "PAID" ? t.saasLicense.planId : undefined).filter((p): p is string => !!p && storageIdSchema.safeParse(p).success))];
  const records = tenants.length ? await StorageQuotaModel.find({ $or: [{ scope: "TENANT", targetId: { $in: customerIds } }, { scope: "PLAN", targetId: { $in: planIds } }] }).lean().exec() : [];
  const byKey = new Map(records.map(r => [`${r.scope}:${r.targetId}`, r]));
  const extensions = await activeStorageExtensions(tenants.map(t => String(t._id)));
  return new Map(tenants.map(t => {
    const target = String(t._id), planId = t.saasLicense?.kind === "PAID" ? t.saasLicense.planId : undefined;
    const plan = planId ? byKey.get(`PLAN:${planId}`) : undefined, override = byKey.get(`TENANT:${target}`);
    const base = effectiveStorageQuota(plan, override), commercialExtra = extensions.get(target) ?? { mongoMiB: 0, cloudMiB: 0 };
    return [target, { override: dto(override), effective: { ...base, ...combineExtensionQuota(base, commercialExtra) }, base, commercialExtra, planQuota: plan ? { mongoMiB: plan.mongoMiB, cloudMiB: plan.cloudMiB } : null,
      companyName: t.name, licenseKind: t.saasLicense?.kind ?? null, planName: t.saasLicense?.planName ?? "Sans abonnement" }] as const;
  }));
}

export async function writeQuota(scope: Scope, target: string, input: z.infer<typeof quotaWrite>, actor: string) {
  const supplement = "mode" in input;
  if (scope === "PLAN" && (supplement || ("inherit" in input && input.inherit))) throw new AppError("Un supplément ou un héritage est réservé aux entreprises.", 422, "STORAGE_QUOTA_INVALID");
  if (scope === "TENANT" && !mayManageClient(target)) throw new AppError("Entreprise introuvable.", 404, "STORAGE_QUOTA_NOT_FOUND");
  const exists = scope === "PLAN" ? await SaasPlanModel.exists({ _id: target }) : await TenantModel.exists({ _id: target, saasInternal: { $ne: true }, saasRegistrationDeletedAt: null });
  if (!exists) throw new AppError("Offre ou entreprise introuvable.", 404, "STORAGE_QUOTA_NOT_FOUND");
  const filter = { scope, targetId: new Types.ObjectId(target) };
  try {
    return await mongoose.connection.transaction(async session => {
      const previous = await StorageQuotaModel.findOne(filter).session(session).lean().exec();
      if ((previous?.revision ?? 0) !== input.revision) throw new AppError("Le quota a été modifié. Actualisez.", 409, "STORAGE_QUOTA_CHANGED");
      if (supplement) {
        const tenant = await TenantModel.findOne({ _id: target, saasInternal: { $ne: true } }).select("saasLicense").session(session).lean().exec();
        const planId = tenant?.saasLicense?.kind === "PAID" ? tenant.saasLicense.planId : undefined;
        const plan = planId && storageIdSchema.safeParse(planId).success ? await StorageQuotaModel.findOne({ scope: "PLAN", targetId: planId }).session(session).lean().exec() : null;
        if (!plan || (input.extraMongoMiB > 0 && plan.mongoMiB == null) || (input.extraCloudMiB > 0 && plan.cloudMiB == null))
          throw new AppError("Le supplément nécessite un plafond de base dans l'offre. Utilisez un quota personnalisé pour les entreprises sans offre ou VIP.", 422, "STORAGE_QUOTA_NO_BASE");
      }
      const values = supplement ? { ...defaultQuota, inherit: true, extraMongoMiB: input.extraMongoMiB, extraCloudMiB: input.extraCloudMiB } :
        { ...("inherit" in input && input.inherit ? { ...defaultQuota, inherit: true } : { mongoMiB: input.mongoMiB, cloudMiB: input.cloudMiB, inherit: false }), extraMongoMiB: 0, extraCloudMiB: 0 };
      const row = await StorageQuotaModel.findOneAndUpdate({ ...filter, ...(previous ? { revision: previous.revision } : { revision: { $exists: false } }) },
        { $set: { ...values, updatedBy: actor, revision: input.revision + 1 } }, { upsert: !previous, returnDocument: "after", session, runValidators: true }).exec();
      if (!row) throw new AppError("Le quota a été modifié. Actualisez.", 409, "STORAGE_QUOTA_CHANGED");
      await SaasEventModel.create([{ ...(scope === "TENANT" ? { tenantId: target } : {}), actorUserId: actor, action: "STORAGE_QUOTA_UPDATED", targetId: target, details: { scope, ...values, revision: row.revision } }], { session });
      return dto(row);
    });
  } catch (error) { if ((error as { code?: number }).code === 11000) throw new AppError("Le quota a été modifié. Actualisez.", 409, "STORAGE_QUOTA_CHANGED"); throw error; }
}
