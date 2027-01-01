import mongoose, { Schema, Types, type Model } from "mongoose";

export interface ContractFollowup {
  tenantId: Types.ObjectId;
  contractId: Types.ObjectId;
  status: "PENDING" | "CONTACTED" | "RESOLVED";
  nextOn: string | null;
  note: string;
  revision: number;
  actorId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}
const schema = new Schema<ContractFollowup>({
  tenantId: { type: Schema.Types.ObjectId, required: true, immutable: true }, contractId: { type: Schema.Types.ObjectId, required: true, immutable: true },
  status: { type: String, enum: ["PENDING", "CONTACTED", "RESOLVED"], required: true }, nextOn: { type: String, default: null },
  note: { type: String, maxlength: 500, required: true }, revision: { type: Number, required: true, min: 1 }, actorId: { type: Schema.Types.ObjectId, required: true },
}, { timestamps: true, versionKey: false, collection: "saas_contract_followups" });
schema.index({ tenantId: 1, contractId: 1 }, { unique: true });
schema.index({ status: 1, nextOn: 1 });
export const SaasContractFollowupModel = (mongoose.models.SaasContractFollowup as Model<ContractFollowup> | undefined) ?? mongoose.model<ContractFollowup>("SaasContractFollowup", schema);
export async function ensureSaasContractFollowupIndexes() { await SaasContractFollowupModel.createIndexes(); }
