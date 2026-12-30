import mongoose, { Schema, Types, type Model } from "mongoose";

export interface SaasAlertReceipt {
  recipientTenantId: Types.ObjectId;
  recipientUserId: Types.ObjectId;
  eventKey: string;
  readAt: Date;
}
const schema = new Schema<SaasAlertReceipt>({
  recipientTenantId: { type: Schema.Types.ObjectId, required: true },
  recipientUserId: { type: Schema.Types.ObjectId, required: true },
  eventKey: { type: String, required: true, maxlength: 120 },
  readAt: { type: Date, required: true },
}, { versionKey: false });
schema.index({ recipientTenantId: 1, recipientUserId: 1, eventKey: 1 }, { unique: true });

export const SaasAlertReceiptModel = (mongoose.models.SaasAlertReceipt as Model<SaasAlertReceipt> | undefined)
  ?? mongoose.model<SaasAlertReceipt>("SaasAlertReceipt", schema);

export async function ensureSaasAlertIndexes() {
  await SaasAlertReceiptModel.createIndexes();
}
