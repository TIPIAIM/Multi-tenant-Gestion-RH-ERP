import mongoose, { Schema, Types, type Model } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { SaasEventModel } from "./saas.models.js";
import { defaultStrategySettings, editableStrategyMonth, strategySettingsSchema, STRATEGY_MONEY_LIMIT, type StrategySettings } from "./saas-strategy.policy.js";

type StrategyRow = Omit<StrategySettings, "month"> & { _id: string; updatedBy: Types.ObjectId };
const schema = new Schema<StrategyRow>({
  _id: { type: String, required: true },
  targetRevenueHtGnf: { type: Number, default: null, min: 1, max: STRATEGY_MONEY_LIMIT },
  targetNewPaidClients: { type: Number, default: null, min: 1, max: 100_000 },
  retentionBps: { type: Number, required: true, min: 0, max: 10_000 },
  additionalMrrHtGnf: { type: Number, required: true, min: 0, max: STRATEGY_MONEY_LIMIT },
  fixedCostHtGnf: { type: Number, default: null, min: 0, max: STRATEGY_MONEY_LIMIT },
  variableCostBps: { type: Number, default: null, min: 0, max: 9999 },
  revision: { type: Number, required: true, min: 1 },
  updatedBy: { type: Schema.Types.ObjectId, required: true },
}, { timestamps: true, versionKey: false });
export const SaasStrategySettingsModel = (mongoose.models.SaasStrategySettings as Model<StrategyRow> | undefined) ?? mongoose.model<StrategyRow>("SaasStrategySettings", schema);
// Create the collection before the first owner transaction on a new deployment.
export async function ensureSaasStrategyIndexes() {
  try { await SaasStrategySettingsModel.createCollection(); }
  catch (error) { if ((error as { code?: number }).code !== 48) throw error; }
  await SaasStrategySettingsModel.createIndexes();
}

function view(row: StrategyRow): StrategySettings {
  const { _id, targetRevenueHtGnf, targetNewPaidClients, retentionBps, additionalMrrHtGnf, fixedCostHtGnf, variableCostBps, revision } = row;
  return strategySettingsSchema.parse({ month: _id, targetRevenueHtGnf: targetRevenueHtGnf ?? null, targetNewPaidClients: targetNewPaidClients ?? null,
    retentionBps, additionalMrrHtGnf, fixedCostHtGnf: fixedCostHtGnf ?? null, variableCostBps: variableCostBps ?? null, revision });
}
export async function getStrategySettings(month: string): Promise<StrategySettings> {
  const row = await SaasStrategySettingsModel.findById(month).lean().exec();
  return row ? view(row) : defaultStrategySettings(month);
}
const conflict = () => new AppError("Les objectifs ont déjà été modifiés. Actualisez les données avant de réessayer.", 409, "SAAS_STRATEGY_CONFLICT");
export async function updateStrategySettings(input: StrategySettings, actor: string, now = new Date()): Promise<StrategySettings> {
  if (!editableStrategyMonth(input.month, now)) throw new AppError("Choisissez le mois courant ou l'un des 12 prochains mois.", 400, "SAAS_STRATEGY_MONTH");
  const { month, revision, ...fields } = input;
  try {
    return await mongoose.connection.transaction(async session => {
      const previous = await SaasStrategySettingsModel.findById(month).session(session).lean().exec();
      if ((previous?.revision ?? 0) !== revision) throw conflict();
      const row = await SaasStrategySettingsModel.findOneAndUpdate({ _id: month, revision },
        { $set: { ...fields, updatedBy: new Types.ObjectId(actor) }, $inc: { revision: 1 } },
        { session, upsert: revision === 0, returnDocument: "after", runValidators: true, setDefaultsOnInsert: false }).lean().exec();
      if (!row) throw conflict();
      const saved = view(row);
      await SaasEventModel.create([{ actorUserId: new Types.ObjectId(actor), action: "STRATEGY_SETTINGS_UPDATED", targetId: month,
        details: { previous: previous ? view(previous) : defaultStrategySettings(month), current: saved } }], { session });
      return saved;
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw conflict();
    throw error;
  }
}
