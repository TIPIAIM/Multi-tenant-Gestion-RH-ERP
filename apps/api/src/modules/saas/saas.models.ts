import mongoose, { Schema, Types, type Model } from "mongoose";
import { subscriptionTerms } from "./saas-pricing.js";
import type { SaasLicense } from "./saas-policy.js";

interface Plan {
  name: string;
  description: string;
  monthlyPriceGnf: number;
  maxUsers: number;
  active: boolean;
  updatedBy: Types.ObjectId;
}
const planSchema = new Schema<Plan>({
  name: { type: String, required: true, maxlength: 80 },
  description: { type: String, maxlength: 300, default: "" },
  monthlyPriceGnf: { type: Number, required: true, min: 1, max: 1_000_000_000 },
  maxUsers: { type: Number, required: true, min: 1, max: 50_000 },
  active: { type: Boolean, default: true },
  updatedBy: { type: Schema.Types.ObjectId, required: true },
}, { timestamps: true, versionKey: false });
export const SaasPlanModel = (mongoose.models.SaasPlan as Model<Plan> | undefined) ?? mongoose.model<Plan>("SaasPlan", planSchema);

export interface Billing {
  tenantId: Types.ObjectId;
  reference: string;
  planId: string;
  planName: string;
  monthlyPriceGnf: number;
  maxUsers: number;
  months: number;
  amountGnf: number;
  grossAmountGnf?: number;
  discountGnf?: number;
  discountReason?: string;
  annualRebateBps?: number;
  firstRebateBps?: number;
  promotionBps?: number;
  automaticDiscountGnf?: number;
  manualDiscountGnf?: number;
  netHtGnf?: number;
  taxRateBps?: number;
  vatGnf?: number;
  receiptClientTaxId?: string;
  receiptClientRegistration?: string;
  receiptClientAddress?: string;
  receiptIssuerTaxId?: string;
  receiptIssuerAddress?: string;
  receiptClientName?: string;
  receiptIssuer?: string;
  status: "PENDING" | "DECLARED" | "PAID" | "CANCELLED";
  open: boolean;
  revision: number;
  createdAt: Date;
  paymentMethod?: string;
  paymentProvider?: string;
  paymentReference?: string;
  paymentPayerPhone?: string;
  paymentDate?: Date;
  paymentKey?: string;
  declaredAt?: Date;
  paidAt?: Date;
  periodStart?: Date;
  periodEnd?: Date;
  note?: string;
  // Only new confirmations have an exact pre-payment licence snapshot.
  licenseBeforePayment?: SaasLicense | null;
  cancelledAt?: Date;
  cancelledBy?: Types.ObjectId;
  archivedAt?: Date;
  archivedBy?: Types.ObjectId;
}
const billingSchema = new Schema<Billing>({
  tenantId: { type: Schema.Types.ObjectId, required: true },
  reference: { type: String, required: true, unique: true },
  planId: { type: String, required: true },
  planName: { type: String, required: true },
  monthlyPriceGnf: { type: Number, required: true },
  maxUsers: { type: Number, required: true },
  months: { type: Number, enum: [...subscriptionTerms], required: true },
  amountGnf: { type: Number, required: true, min: 1 },
  grossAmountGnf: { type: Number, min: 1 },
  discountGnf: { type: Number, min: 0 },
  discountReason: { type: String, maxlength: 250 },
  annualRebateBps: { type: Number, min: 0, max: 9900 },
  firstRebateBps: { type: Number, min: 0, max: 9900 },
  promotionBps: { type: Number, min: 0, max: 9900 },
  automaticDiscountGnf: { type: Number, min: 0 },
  manualDiscountGnf: { type: Number, min: 0 },
  netHtGnf: { type: Number, min: 1 },
  taxRateBps: { type: Number, min: 0, max: 10000 },
  vatGnf: { type: Number, min: 0 },
  receiptClientTaxId: { type: String, maxlength: 80 },
  receiptClientRegistration: { type: String, maxlength: 80 },
  receiptClientAddress: { type: String, maxlength: 300 },
  receiptIssuerTaxId: { type: String, maxlength: 80 },
  receiptIssuerAddress: { type: String, maxlength: 300 },
  receiptClientName: { type: String, maxlength: 180 },
  receiptIssuer: { type: String, maxlength: 180 },
  status: { type: String, enum: ["PENDING", "DECLARED", "PAID", "CANCELLED"], default: "PENDING" },
  open: { type: Boolean, default: true },
  revision: { type: Number, default: 0 },
  paymentMethod: String, paymentProvider: String, paymentReference: String,
  paymentPayerPhone: { type: String, match: /^6\d{8}$/ },
  paymentDate: Date, paymentKey: String, declaredAt: Date, paidAt: Date,
  periodStart: Date, periodEnd: Date, note: String,
  licenseBeforePayment: Schema.Types.Mixed,
  cancelledAt: Date, cancelledBy: Schema.Types.ObjectId,
  archivedAt: Date, archivedBy: Schema.Types.ObjectId,
}, { timestamps: true, versionKey: false });
billingSchema.index({ tenantId: 1, createdAt: -1 });
billingSchema.index({ status: 1, paidAt: 1 });
billingSchema.index({ status: 1, paidAt: -1, _id: -1 });
billingSchema.index({ open: 1, createdAt: -1, _id: -1 });
billingSchema.index({ open: 1, status: 1, createdAt: -1, _id: -1 });
billingSchema.index({ status: 1, periodEnd: 1, periodStart: 1 });
billingSchema.index({ tenantId: 1, status: 1, periodStart: -1, paidAt: -1, _id: -1 });
billingSchema.index({ tenantId: 1, status: 1 });
billingSchema.index({ open: 1, status: 1 });
billingSchema.index({ tenantId: 1, open: 1 }, { unique: true, partialFilterExpression: { open: true } });
billingSchema.index({ paymentKey: 1 }, { unique: true, partialFilterExpression: { paymentKey: { $type: "string" } } });
export const SaasBillingModel = (mongoose.models.SaasBilling as Model<Billing> | undefined) ??
  mongoose.model<Billing>("SaasBilling", billingSchema);

interface Event {
  tenantId?: Types.ObjectId;
  actorUserId: Types.ObjectId;
  action: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: Date;
}
const eventSchema = new Schema<Event>({
  tenantId: Schema.Types.ObjectId,
  actorUserId: { type: Schema.Types.ObjectId, required: true },
  action: { type: String, required: true },
  targetId: { type: String, required: true },
  details: { type: Schema.Types.Mixed, default: {} },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });
eventSchema.index({ tenantId: 1, createdAt: -1 });
eventSchema.index({ createdAt: -1, _id: -1 });
// Exactly one committed initial-catalog import, even on concurrent deployments.
eventSchema.index({ action: 1, targetId: 1 }, { unique: true, partialFilterExpression: { action: "CATALOG_INITIALIZED" } });
export const SaasEventModel = (mongoose.models.SaasEvent as Model<Event> | undefined) ??
  mongoose.model<Event>("SaasEvent", eventSchema);

export async function ensureSaasIndexes() {
  await Promise.all([SaasPlanModel.createIndexes(), SaasBillingModel.createIndexes(), SaasEventModel.createIndexes()]);
}
