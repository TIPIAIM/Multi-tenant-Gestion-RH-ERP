import mongoose, { Schema, Types, type Model } from "mongoose";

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
  status: "PENDING" | "DECLARED" | "PAID" | "CANCELLED";
  open: boolean;
  revision: number;
  createdAt: Date;
  paymentMethod?: string;
  paymentProvider?: string;
  paymentReference?: string;
  paymentDate?: Date;
  paymentKey?: string;
  declaredAt?: Date;
  paidAt?: Date;
  periodStart?: Date;
  periodEnd?: Date;
  note?: string;
}
const billingSchema = new Schema<Billing>({
  tenantId: { type: Schema.Types.ObjectId, required: true },
  reference: { type: String, required: true, unique: true },
  planId: { type: String, required: true },
  planName: { type: String, required: true },
  monthlyPriceGnf: { type: Number, required: true },
  maxUsers: { type: Number, required: true },
  months: { type: Number, enum: [1, 3, 6, 12], required: true },
  amountGnf: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ["PENDING", "DECLARED", "PAID", "CANCELLED"], default: "PENDING" },
  open: { type: Boolean, default: true },
  revision: { type: Number, default: 0 },
  paymentMethod: String, paymentProvider: String, paymentReference: String,
  paymentDate: Date, paymentKey: String, declaredAt: Date, paidAt: Date,
  periodStart: Date, periodEnd: Date, note: String,
}, { timestamps: true, versionKey: false });
billingSchema.index({ tenantId: 1, createdAt: -1 });
billingSchema.index({ status: 1, paidAt: 1 });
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
export const SaasEventModel = (mongoose.models.SaasEvent as Model<Event> | undefined) ??
  mongoose.model<Event>("SaasEvent", eventSchema);

export async function ensureSaasIndexes() {
  await Promise.all([SaasPlanModel.createIndexes(), SaasBillingModel.createIndexes(), SaasEventModel.createIndexes()]);
}
