import mongoose, { Schema, Types, type ClientSession, type Model } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { SaasEventModel } from "./saas.models.js";
import { configOverridesSchema, nextPlatformOverrides, resolvePlatformSettings, type ConfigOverrides, type ConfigurationUpdate } from "./saas-platform-settings.policy.js";

const SETTINGS_ID = "platform-configuration";
type SettingsRow = { _id: string; revision: number; overrides: ConfigOverrides; updatedAt: Date };
const settingsSchema = new Schema<SettingsRow>({ _id: { type: String, required: true }, revision: { type: Number, required: true, min: 1 }, overrides: { type: Schema.Types.Mixed, required: true, default: {} } }, { timestamps: true, versionKey: false, minimize: false });
export const SaasPlatformSettingsModel = (mongoose.models.SaasPlatformSettings as Model<SettingsRow> | undefined) ?? mongoose.model<SettingsRow>("SaasPlatformSettings", settingsSchema);
type HistoryRow = { revision: number; section: ConfigurationUpdate["section"]; actorUserId: Types.ObjectId; values: unknown; createdAt: Date };
const historySchema = new Schema<HistoryRow>({ revision: { type: Number, required: true, unique: true }, section: { type: String, enum: ["brand", "billing", "alerts", "pilots", "terms", "privacy", "retention"], required: true }, actorUserId: { type: Schema.Types.ObjectId, required: true }, values: { type: Schema.Types.Mixed, required: true } }, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false, minimize: false });
export const SaasPlatformSettingsHistoryModel = (mongoose.models.SaasPlatformSettingsHistory as Model<HistoryRow> | undefined) ?? mongoose.model<HistoryRow>("SaasPlatformSettingsHistory", historySchema);
export async function ensurePlatformSettingsIndexes() {
  await Promise.all([SaasPlatformSettingsModel.createIndexes(), SaasPlatformSettingsHistoryModel.createIndexes()]);
}
async function settingsRow(session?: ClientSession) {
  return SaasPlatformSettingsModel.findById(SETTINGS_ID).session(session ?? null).lean().exec();
}
export async function getPlatformSettings(session?: ClientSession) {
  const row = await settingsRow(session);
  return resolvePlatformSettings(row?.overrides ?? {}, row?.revision ?? 0);
}
const conflict = () => new AppError("La configuration a changé. Actualisez-la avant de réessayer.", 409, "SAAS_CONFIGURATION_CONFLICT");
export async function updatePlatformSettings(input: ConfigurationUpdate, actorUserId: string) {
  try {
    return await mongoose.connection.transaction(async session => {
      const row = await settingsRow(session), overrides = configOverridesSchema.parse(row?.overrides ?? {});
      const current = resolvePlatformSettings(overrides, row?.revision ?? 0);
      if (current.revision !== input.revision) throw conflict();
      const next = nextPlatformOverrides(overrides, current, input, new Date()), revision = current.revision + 1;
      const nextView = resolvePlatformSettings(next, revision);
      const changed = await SaasPlatformSettingsModel.findOneAndUpdate({ _id: SETTINGS_ID, revision: input.revision }, { $set: { overrides: next, revision } }, { upsert: !row, session, returnDocument: "after", runValidators: true }).exec();
      if (!changed) throw conflict();
      await SaasPlatformSettingsHistoryModel.create([{ revision, section: input.section, actorUserId: new Types.ObjectId(actorUserId), values: nextView[input.section] }], { session });
      await SaasEventModel.create([{ actorUserId, action: input.section === "terms" ? "PLATFORM_TERMS_PUBLISHED" : input.section === "privacy" ? "PLATFORM_PRIVACY_PUBLISHED" : input.section === "retention" ? "PLATFORM_RETENTION_UPDATED" : "PLATFORM_CONFIGURATION_UPDATED", targetId: SETTINGS_ID, details: { section: input.section, revision } }], { session });
      return nextView;
    });
  } catch (error) { if ((error as { code?: number })?.code === 11000) throw conflict(); throw error; }
}
