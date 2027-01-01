import { z } from "zod";
import { TAX_RATE_BPS } from "./saas-pricing.js";

export const extensionId = z.string().regex(/^[a-f\d]{24}$/i);
const volume = z.number().int().min(0).max(1_048_576);
const capacity = { mongoMiB: volume, cloudMiB: volume };
const term = z.number().int().min(1).max(12);
const revision = z.number().int().min(0);
export const extensionOfferSchema = z.object({ name: z.string().trim().min(2).max(80), description: z.string().trim().max(300), ...capacity,
  months: term, priceHtGnf: z.number().int().min(1).max(1_000_000_000), active: z.boolean() }).strict()
  .refine(v => v.mongoMiB + v.cloudMiB > 0, "Précisez au moins un volume supplémentaire.");
export const extensionOfferEditSchema = z.object({ revision, offer: extensionOfferSchema }).strict();
export const extensionPurchaseSchema = z.object({ offerId: extensionId, revision }).strict();
export const extensionGrantSchema = z.object({ tenantId: extensionId, ...capacity, months: term, reason: z.string().trim().min(5).max(300), confirmFree: z.literal(true) }).strict()
  .refine(v => v.mongoMiB + v.cloudMiB > 0, "Précisez au moins un volume supplémentaire.");
export const extensionCancelSchema = z.object({ revision, reason: z.string().trim().min(5).max(300) }).strict();
export const extensionConfirmSchema = z.object({ revision, reference: z.string().trim().min(3).max(120), amountGnf: z.number().int().positive(), paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), verified: z.literal(true) }).strict();
export const extensionListSchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), status: z.enum(["PENDING", "DECLARED", "PAID", "GRANTED", "CANCELLED"]).optional(), tenantId: extensionId.optional(), q: z.string().trim().max(80).default("") }).strict();
export const extensionPaymentSchema = z.object({ revision, method: z.enum(["MOBILE_MONEY", "BANK_TRANSFER"]), provider: z.string().trim().min(2).max(80), reference: z.string().trim().min(3).max(120), paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), amountGnf: z.number().int().positive() }).strict();

export function extensionAmounts(priceHtGnf: number) {
  const vatGnf = Math.round(priceHtGnf * TAX_RATE_BPS / 10_000);
  return { priceHtGnf, taxRateBps: TAX_RATE_BPS, vatGnf, amountGnf: priceHtGnf + vatGnf };
}
export function extensionPeriod(start: Date, months: number) {
  const end = new Date(start); const day = end.getUTCDate(); end.setUTCDate(1); end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate(); end.setUTCDate(Math.min(day, lastDay));
  return { startsAt: start, endsAt: end };
}
export function validExtensionPaymentDate(value: string, now = new Date()) {
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value && +date <= +now ? date : null;
}
export function canExtendQuota(base: { mongoMiB: number | null; cloudMiB: number | null }, offer: { mongoMiB: number; cloudMiB: number }) {
  return (offer.mongoMiB === 0 || base.mongoMiB !== null) && (offer.cloudMiB === 0 || base.cloudMiB !== null);
}
export function combineExtensionQuota(base: { mongoMiB: number | null; cloudMiB: number | null }, extra: { mongoMiB: number; cloudMiB: number }) {
  return { mongoMiB: base.mongoMiB === null ? null : base.mongoMiB + extra.mongoMiB, cloudMiB: base.cloudMiB === null ? null : base.cloudMiB + extra.cloudMiB };
}
export function extensionActive(row: { status: string; startsAt?: Date | null; endsAt?: Date | null }, now = new Date()) {
  return (row.status === "PAID" || row.status === "GRANTED") && !!row.startsAt && !!row.endsAt && +row.startsAt <= +now && +row.endsAt > +now;
}
