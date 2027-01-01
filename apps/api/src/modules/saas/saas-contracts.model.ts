import mongoose, { Schema, Types, type Model } from "mongoose";
import type { ContractContent, ContractKind, ContractStatus } from "./saas-contracts.policy.js";

export type ContractParty = { name: string; taxId: string; registration: string; address: string };
export type ContractSource =
  | { kind: "SUBSCRIPTION"; invoiceId: string; reference: string; planName: string; maxUsers: number; months: number; monthlyPriceGnf: number; amountGnf: number; grossAmountGnf: number | null; discountGnf: number | null; netHtGnf: number | null; vatGnf: number | null; taxRateBps: number | null; periodStart: string | null; periodEnd: string | null }
  | { kind: "VIP"; planName: string; maxUsers: number; grantedOn: string; suspended: boolean }
  | { kind: "AMENDMENT"; parentId: string; reference: string; title: string };
export type ContractHistoryEntry = { action: "CREATE" | "EDIT" | "PUBLISH" | "WITHDRAW"; actorId: Types.ObjectId; at: Date; revision: number; reason?: string };
export interface SaasContract extends ContractContent {
  tenantId: Types.ObjectId;
  reference: string;
  kind: ContractKind;
  status: ContractStatus;
  revision: number;
  source: ContractSource;
  issuer: ContractParty;
  client: ContractParty;
  publishedAt: Date | null;
  withdrawnAt: Date | null;
  withdrawReason: string;
  history: ContractHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}
const partySchema = new Schema<ContractParty>({ name: { type: String, required: true }, taxId: String, registration: String, address: String }, { _id: false });
const historySchema = new Schema<ContractHistoryEntry>({ action: { type: String, enum: ["CREATE", "EDIT", "PUBLISH", "WITHDRAW"], required: true }, actorId: { type: Schema.Types.ObjectId, required: true }, at: { type: Date, required: true }, revision: { type: Number, required: true }, reason: String }, { _id: false });
const schema = new Schema<SaasContract>({
  tenantId: { type: Schema.Types.ObjectId, required: true, immutable: true }, reference: { type: String, required: true, immutable: true, unique: true },
  kind: { type: String, enum: ["SUBSCRIPTION", "VIP", "AMENDMENT"], required: true, immutable: true },
  status: { type: String, enum: ["DRAFT", "PUBLISHED", "WITHDRAWN"], required: true, default: "DRAFT" },
  revision: { type: Number, min: 0, default: 0, required: true }, title: { type: String, required: true, maxlength: 120 },
  startsOn: { type: String, required: true }, endsOn: { type: String, default: null }, clauses: { type: String, maxlength: 12000, default: "" },
  issuerRepresentative: { type: String, maxlength: 120, default: "" }, clientRepresentative: { type: String, maxlength: 120, default: "" },
  source: { type: Schema.Types.Mixed, required: true }, issuer: { type: partySchema, required: true }, client: { type: partySchema, required: true },
  publishedAt: { type: Date, default: null }, withdrawnAt: { type: Date, default: null }, withdrawReason: { type: String, default: "", maxlength: 250 },
  history: { type: [historySchema], default: [] },
}, { timestamps: true, versionKey: false, collection: "saas_contract_documents" });
schema.index({ tenantId: 1, updatedAt: -1, _id: -1 });
schema.index({ tenantId: 1, status: 1, endsOn: 1 });
schema.index({ tenantId: 1, publishedAt: -1, _id: -1 });
schema.index({ status: 1, endsOn: 1, tenantId: 1 });
export const SaasContractModel = (mongoose.models.SaasContractDocument as Model<SaasContract> | undefined) ?? mongoose.model<SaasContract>("SaasContractDocument", schema);
export async function ensureSaasContractIndexes() { await SaasContractModel.createIndexes(); }
