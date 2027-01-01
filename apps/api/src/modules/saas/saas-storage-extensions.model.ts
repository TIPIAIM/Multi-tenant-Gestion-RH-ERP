import mongoose, { Schema, Types, type ClientSession } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { SaasBillingModel } from "./saas.models.js";

export type ExtensionOffer = { name: string; description: string; mongoMiB: number; cloudMiB: number; months: number; priceHtGnf: number; active: boolean; revision: number; updatedBy: Types.ObjectId };
const offerSchema = new Schema<ExtensionOffer>({ name: { type: String, required: true, maxlength: 80 }, description: { type: String, default: "", maxlength: 300 },
  mongoMiB: { type: Number, required: true }, cloudMiB: { type: Number, required: true }, months: { type: Number, required: true }, priceHtGnf: { type: Number, required: true },
  active: { type: Boolean, required: true }, revision: { type: Number, required: true }, updatedBy: { type: Schema.Types.ObjectId, required: true } }, { timestamps: true, versionKey: false });
export const StorageExtensionOfferModel = mongoose.model("SaasStorageExtensionOffer", offerSchema);
export type ExtensionOrder = { tenantId: Types.ObjectId; reference: string; offerId?: Types.ObjectId; offerRevision?: number; name: string; mongoMiB: number; cloudMiB: number; months: number;
  priceHtGnf: number; taxRateBps: number; vatGnf: number; amountGnf: number; status: "PENDING" | "DECLARED" | "PAID" | "GRANTED" | "CANCELLED"; open: boolean; revision: number;
  clientName: string; clientTaxId: string; clientAddress: string; issuer: string; issuerTaxId: string; issuerAddress: string;
  startsAt?: Date; endsAt?: Date; createdAt: Date; paidAt?: Date; paymentMethod?: string; paymentProvider?: string; paymentReference?: string; paymentDate?: Date; paymentKey?: string;
  actorUserId: Types.ObjectId; reason?: string; cancelledAt?: Date };
const orderSchema = new Schema<ExtensionOrder>({ tenantId: { type: Schema.Types.ObjectId, required: true }, reference: { type: String, required: true, unique: true },
  offerId: Schema.Types.ObjectId, offerRevision: Number, name: { type: String, required: true }, mongoMiB: { type: Number, required: true }, cloudMiB: { type: Number, required: true }, months: { type: Number, required: true },
  priceHtGnf: { type: Number, required: true }, taxRateBps: { type: Number, required: true }, vatGnf: { type: Number, required: true }, amountGnf: { type: Number, required: true },
  status: { type: String, enum: ["PENDING", "DECLARED", "PAID", "GRANTED", "CANCELLED"], required: true }, open: { type: Boolean, required: true }, revision: { type: Number, required: true },
  clientName: { type: String, required: true }, clientTaxId: String, clientAddress: String, issuer: { type: String, required: true }, issuerTaxId: String, issuerAddress: String,
  startsAt: Date, endsAt: Date, paidAt: Date, paymentMethod: String, paymentProvider: String, paymentReference: String, paymentDate: Date, paymentKey: String,
  actorUserId: { type: Schema.Types.ObjectId, required: true }, reason: String, cancelledAt: Date }, { timestamps: true, versionKey: false });
orderSchema.index({ tenantId: 1, offerId: 1 }, { unique: true, partialFilterExpression: { open: true } });
orderSchema.index({ tenantId: 1, status: 1, endsAt: 1 });
orderSchema.index({ status: 1, createdAt: -1 });
export const StorageExtensionOrderModel = mongoose.model("SaasStorageExtensionOrder", orderSchema);

// A single unique reservation serializes subscription and extension confirmations.
const keySchema = new Schema({ _id: { type: String, required: true }, kind: { type: String, enum: ["SUBSCRIPTION", "STORAGE"], required: true }, orderId: { type: Schema.Types.ObjectId, required: true } }, { timestamps: true, versionKey: false });
export const SaasPaymentReferenceModel = mongoose.model("SaasPaymentReference", keySchema);
export async function reserveSaasPaymentReference(key: string, kind: "SUBSCRIPTION" | "STORAGE", orderId: Types.ObjectId, session: ClientSession) {
  if (await SaasBillingModel.exists({ paymentKey: key }).session(session) || await StorageExtensionOrderModel.exists({ paymentKey: key }).session(session))
    throw new AppError("Cette référence de paiement a déjà été confirmée.", 409, "PAYMENT_REFERENCE_USED");
  try { await SaasPaymentReferenceModel.create([{ _id: key, kind, orderId }], { session }); }
  catch (error) { if ((error as {code?:number}).code === 11000) throw new AppError("Cette référence de paiement a déjà été confirmée.", 409, "PAYMENT_REFERENCE_USED"); throw error; }
}
export async function activeStorageExtensions(ids: string[], now = new Date()) {
  if (!ids.length) return new Map<string, { mongoMiB: number; cloudMiB: number }>();
  const rows = await StorageExtensionOrderModel.aggregate<{ _id: Types.ObjectId; mongoMiB: number; cloudMiB: number }>([
    { $match: { tenantId: { $in: ids.map(id => new Types.ObjectId(id)) }, status: { $in: ["PAID", "GRANTED"] }, startsAt: { $lte: now }, endsAt: { $gt: now } } },
    { $group: { _id: "$tenantId", mongoMiB: { $sum: "$mongoMiB" }, cloudMiB: { $sum: "$cloudMiB" } } },
  ]);
  return new Map(rows.map(r => [String(r._id), { mongoMiB: r.mongoMiB, cloudMiB: r.cloudMiB }]));
}
export async function ensureStorageExtensionIndexes() {
  await Promise.all([StorageExtensionOfferModel.createIndexes(), StorageExtensionOrderModel.createIndexes(), SaasPaymentReferenceModel.createIndexes()]);
}
