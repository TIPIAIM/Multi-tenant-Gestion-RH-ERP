import mongoose, { Schema } from "mongoose";
import { incidentCodes, type TechnicalIncident } from "../../core/supervision-telemetry.js";

const schema = new Schema<TechnicalIncident>({
  _id: { type: String, required: true }, instanceId: { type: String, required: true },
  code: { type: String, enum: incidentCodes, required: true },
  transition: { type: String, enum: ["OPENED", "RECOVERED"], required: true },
  occurredAt: { type: Date, required: true }, value: Number,
}, { versionKey: false, bufferCommands: false });
schema.index({ occurredAt: 1 }, { expireAfterSeconds: 30 * 86400 });
schema.index({ occurredAt: -1, _id: -1 });
export const SaasTechnicalIncident = mongoose.model<TechnicalIncident>("SaasTechnicalIncident", schema);
export async function ensureSaasSupervisionIndexes() { await SaasTechnicalIncident.createIndexes(); }
