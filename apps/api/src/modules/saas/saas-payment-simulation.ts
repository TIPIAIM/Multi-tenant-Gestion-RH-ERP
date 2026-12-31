import mongoose, { Schema, Types, type Model } from "mongoose";
import { z } from "zod";
import { discountFields } from "./saas-commercial.js";
import { MAX_TOTAL_GNF, subscriptionTermSchema, type calculateSubscription } from "./saas-pricing.js";

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
export const simulationCreateSchema = z.object({
  planId: objectId, months: subscriptionTermSchema,
  firstSubscription: z.boolean(), method: z.enum(["MOBILE_MONEY", "BANK_TRANSFER"]),
  ...discountFields.shape, expectedTotalGnf: z.number().int().min(1).max(MAX_TOTAL_GNF),
}).strict();
export const simulationListSchema = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1),
  archived: z.enum(["0", "1"]).default("0") }).strict();
export const simulationActionSchema = z.object({
  action: z.enum(["declare", "confirm", "reject", "cancel", "archive", "restore"]),
  revision: z.number().int().min(0), reason: z.string().trim().min(3).max(250).optional(),
}).strict();
export type SimulationAction = z.infer<typeof simulationActionSchema>["action"];
export type SimulationStatus = "PENDING" | "DECLARED" | "PAID" | "CANCELLED";
type HistoryEntry = { action: SimulationAction | "create"; actorUserId: Types.ObjectId; at: Date; reason?: string };
type Amounts = NonNullable<ReturnType<typeof calculateSubscription>>;
export interface PaymentSimulation {
  tenantId: Types.ObjectId; reference: string; createdBy: Types.ObjectId;
  planId: string; planName: string; maxUsers: number; monthlyPriceGnf: number; months: number;
  firstSubscription: boolean; method: "MOBILE_MONEY" | "BANK_TRANSFER"; amounts: Amounts;
  status: SimulationStatus; revision: number; archivedAt?: Date; createdAt: Date; updatedAt: Date;
  history: HistoryEntry[];
}

// Deliberately not a discriminator on SaasBilling: every existing financial,
// renewal, customer and alert pipeline remains physically isolated by collection.
const historySchema = new Schema<HistoryEntry>({ action: { type: String, required: true },
  actorUserId: { type: Schema.Types.ObjectId, required: true }, at: { type: Date, required: true }, reason: String }, { _id: false });
const simulationSchema = new Schema<PaymentSimulation>({
  tenantId: { type: Schema.Types.ObjectId, required: true }, reference: { type: String, required: true, unique: true },
  createdBy: { type: Schema.Types.ObjectId, required: true }, planId: { type: String, required: true },
  planName: { type: String, required: true }, maxUsers: { type: Number, required: true }, monthlyPriceGnf: { type: Number, required: true },
  months: { type: Number, required: true }, firstSubscription: { type: Boolean, required: true },
  method: { type: String, enum: ["MOBILE_MONEY", "BANK_TRANSFER"], required: true },
  amounts: { type: Schema.Types.Mixed, required: true },
  status: { type: String, enum: ["PENDING", "DECLARED", "PAID", "CANCELLED"], required: true },
  revision: { type: Number, min: 0, required: true }, archivedAt: Date, history: { type: [historySchema], default: [] },
}, { timestamps: true, versionKey: false, collection: "saas_payment_simulations" });
simulationSchema.index({ tenantId: 1, createdAt: -1, _id: -1 });
export const SaasPaymentSimulationModel = (mongoose.models.SaasPaymentSimulation as Model<PaymentSimulation> | undefined) ??
  mongoose.model<PaymentSimulation>("SaasPaymentSimulation", simulationSchema);

/** The simulated state machine never calls payment providers or licence services. */
export function nextSimulationState(status: SimulationStatus, archived: boolean, action: SimulationAction): SimulationStatus | null {
  if (archived) return action === "restore" && status === "CANCELLED" ? status : null;
  if (action === "declare" && status === "PENDING") return "DECLARED";
  if (action === "confirm" && status === "DECLARED") return "PAID";
  if (action === "reject" && status === "DECLARED") return "PENDING";
  if (action === "cancel" && status !== "CANCELLED") return "CANCELLED";
  if (action === "archive" && status === "CANCELLED") return status;
  return null;
}
