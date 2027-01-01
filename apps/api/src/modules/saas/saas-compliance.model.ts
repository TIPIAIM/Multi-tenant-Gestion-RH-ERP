import mongoose, { Schema, type Model, type Types } from "mongoose";
import { evidenceKinds, requestKinds, requestScopes, requestStates, type EvidenceKind, type RequestScope, type RequestKind, type RequestState } from "./saas-compliance.policy.js";

export type ComplianceEvidence = { tenantId: Types.ObjectId; userId: Types.ObjectId; kind: EvidenceKind; version?: number; digest?: string; preferenceRevision?: number; createdAt: Date };
const evidenceSchema = new Schema<ComplianceEvidence>({ tenantId: { type: Schema.Types.ObjectId, required: true }, userId: { type: Schema.Types.ObjectId, required: true }, kind: { type: String, enum: evidenceKinds, required: true }, version: Number, digest: String, preferenceRevision: Number }, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });
evidenceSchema.index({ tenantId: 1, userId: 1, kind: 1, version: 1 }, { unique: true, partialFilterExpression: { version: { $exists: true } } });
evidenceSchema.index({ tenantId: 1, userId: 1, preferenceRevision: 1 }, { unique: true, partialFilterExpression: { preferenceRevision: { $exists: true } } });
evidenceSchema.index({ tenantId: 1, userId: 1, createdAt: -1, _id: -1 });
export const SaasComplianceEvidenceModel = (mongoose.models.SaasComplianceEvidence as Model<ComplianceEvidence> | undefined) ?? mongoose.model<ComplianceEvidence>("SaasComplianceEvidence", evidenceSchema);
type Preference = { tenantId: Types.ObjectId; userId: Types.ObjectId; enabled: boolean; revision: number };
const preferenceSchema = new Schema<Preference>({ tenantId: { type: Schema.Types.ObjectId, required: true }, userId: { type: Schema.Types.ObjectId, required: true }, enabled: { type: Boolean, required: true, default: false }, revision: { type: Number, required: true, min: 1 } }, { timestamps: true, versionKey: false });
preferenceSchema.index({ tenantId: 1, userId: 1 }, { unique: true });
export const SaasCompliancePreferenceModel = (mongoose.models.SaasCompliancePreference as Model<Preference> | undefined) ?? mongoose.model<Preference>("SaasCompliancePreference", preferenceSchema);
export type PrivacyRequestEvent = { status: RequestState; by: "REQUESTER" | "REVIEWER"; actorId: Types.ObjectId; at: Date; message: string };
export type PrivacyRequest = { tenantId: Types.ObjectId; userId: Types.ObjectId; requesterName: string; tenantName: string; scope: RequestScope; kind: RequestKind; status: RequestState; open: boolean; revision: number; closedAt?: Date | null; lastReviewAt?: Date; reviewCount?: number; history: PrivacyRequestEvent[]; createdAt: Date; updatedAt: Date };
const eventSchema = new Schema<PrivacyRequestEvent>({ status: { type: String, enum: requestStates, required: true }, by: { type: String, enum: ["REQUESTER", "REVIEWER"], required: true }, actorId: { type: Schema.Types.ObjectId, required: true }, at: { type: Date, required: true }, message: { type: String, maxlength: 600, default: "" } }, { _id: false });
const requestSchema = new Schema<PrivacyRequest>({ tenantId: { type: Schema.Types.ObjectId, required: true }, userId: { type: Schema.Types.ObjectId, required: true }, requesterName: { type: String, maxlength: 160, default: "" }, tenantName: { type: String, maxlength: 180, default: "" }, scope: { type: String, enum: requestScopes, required: true }, kind: { type: String, enum: requestKinds, required: true }, status: { type: String, enum: requestStates, required: true }, open: { type: Boolean, required: true }, revision: { type: Number, min: 0, required: true }, closedAt: Date, history: { type: [eventSchema], required: true } }, { timestamps: true, versionKey: false });
requestSchema.index({ tenantId: 1, userId: 1, scope: 1, kind: 1 }, { unique: true, partialFilterExpression: { open: true } });
requestSchema.index({ tenantId: 1, userId: 1, updatedAt: -1, _id: -1 });
requestSchema.index({ tenantId: 1, userId: 1, createdAt: -1 });
requestSchema.index({ scope: 1, status: 1, updatedAt: -1, _id: -1 });
requestSchema.index({ tenantId: 1, scope: 1, status: 1, updatedAt: -1, _id: -1 });
requestSchema.index({ scope: 1, open: 1, closedAt: 1 });
requestSchema.add({ lastReviewAt: Date, reviewCount: { type: Number, min: 0 } });
requestSchema.index({ scope: 1, open: 1, lastReviewAt: 1, closedAt: 1 });
export const SaasPrivacyRequestModel = (mongoose.models.SaasPrivacyRequest as Model<PrivacyRequest> | undefined) ?? mongoose.model<PrivacyRequest>("SaasPrivacyRequest", requestSchema);
export async function ensureComplianceIndexes() {
  await Promise.all([SaasComplianceEvidenceModel.createIndexes(), SaasCompliancePreferenceModel.createIndexes(), SaasPrivacyRequestModel.createIndexes()]);
}
