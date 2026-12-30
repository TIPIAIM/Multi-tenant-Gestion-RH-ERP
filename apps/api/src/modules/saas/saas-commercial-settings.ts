import mongoose, { Schema, type Model, type ClientSession } from "mongoose";
import { commercialRulesSchema, defaultCommercialRules, TAX_RATE_BPS, type CommercialPolicy, type CommercialRules } from "./saas-pricing.js";

interface RulesRow extends CommercialRules { _id: string; revision: number; }
const schema = new Schema<RulesRow>({
  _id: { type: String, required: true },
  annualRebateBps: { type: Number, required: true, min: 0, max: 9900 },
  firstRebateBps: { type: Number, required: true, min: 0, max: 9900 },
  promotionBps: { type: Number, required: true, min: 0, max: 9900 },
  revision: { type: Number, required: true, min: 1 },
}, { timestamps: true, versionKey: false });
export const SaasCommercialSettingsModel = (mongoose.models.SaasCommercialSettings as Model<RulesRow> | undefined) ??
  mongoose.model<RulesRow>("SaasCommercialSettings", schema);
export const COMMERCIAL_SETTINGS_ID = "commercial-policy";
export async function getCommercialPolicy(session?: ClientSession): Promise<CommercialPolicy> {
  const row = await SaasCommercialSettingsModel.findById(COMMERCIAL_SETTINGS_ID).session(session ?? null).lean().exec();
  if (!row) return { ...defaultCommercialRules, revision: 0, taxRateBps: TAX_RATE_BPS };
  const rules = commercialRulesSchema.parse({ annualRebateBps: row.annualRebateBps, firstRebateBps: row.firstRebateBps, promotionBps: row.promotionBps });
  return { ...rules, revision: row.revision, taxRateBps: TAX_RATE_BPS };
}
