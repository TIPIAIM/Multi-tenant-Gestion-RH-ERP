import { z } from "zod";
import { isAwaitingSubscription, licenseStatus, type SaasLicense } from "./saas-policy.js";
import { MAX_GROSS_GNF } from "./saas-pricing.js";

export const DAY_MS = 86_400_000;
export const RENEWAL_WINDOW_DAYS = 30;
export const commercialFollowups = ["all", "awaiting", "renewal", "renewal_urgent", "expired", "expired_blocked", "grace", "pending", "declared", "vip", "vip_active", "vip_paused", "active", "trial", "suspended", "deleted_registrations"] as const;
export type CommercialFollowup = typeof commercialFollowups[number];

export function commercialLicenseFilter(followup: CommercialFollowup, now: Date): Record<string, unknown> {
  const unsuspended = { "saasLicense.suspended": { $ne: true } };
  const timed = { "saasLicense.kind": { $in: ["TRIAL", "PAID"] }, ...unsuspended };
  const graceEnd = { $add: ["$saasLicense.endsAt", { $multiply: [{ $ifNull: ["$saasLicense.graceDays", 0] }, DAY_MS] }] };
  const notPlaceholder = { $ne: ["$saasLicense.startsAt", "$saasLicense.endsAt"] };
  switch (followup) {
    case "awaiting": return { "saasLicense.kind": "TRIAL", ...unsuspended, "saasLicense.planId": null, "saasLicense.maxUsers": 1, "saasLicense.graceDays": 0,
      $expr: { $eq: ["$saasLicense.startsAt", "$saasLicense.endsAt"] } };
    case "vip": return { "saasLicense.kind": "VIP" };
    case "vip_active": return { "saasLicense.kind": "VIP", ...unsuspended };
    case "vip_paused": return { "saasLicense.kind": "VIP", "saasLicense.suspended": true };
    case "suspended": return { "saasLicense.suspended": true };
    case "active": return { "saasLicense.kind": "PAID", ...unsuspended, "saasLicense.endsAt": { $gt: now } };
    case "trial": return { "saasLicense.kind": "TRIAL", ...unsuspended, "saasLicense.endsAt": { $gt: now } };
    case "renewal": case "renewal_urgent": return { ...timed, "saasLicense.endsAt": { $gt: now, $lte: new Date(now.getTime() + (followup === "renewal" ? RENEWAL_WINDOW_DAYS : 1) * DAY_MS) } };
    case "expired": return { ...timed, "saasLicense.endsAt": { $lte: now }, $expr: notPlaceholder };
    case "grace": return { ...timed, "saasLicense.endsAt": { $type: "date", $lte: now }, $expr: { $gt: [graceEnd, now] } };
    case "expired_blocked": return { ...timed, "saasLicense.endsAt": { $type: "date", $lte: now }, $expr: { $and: [notPlaceholder, { $lte: [graceEnd, now] }] } };
    default: return {};
  }
}

export function renewalReminder(license: SaasLicense | null | undefined, now = new Date()) {
  if (!license || license.kind === "VIP" || license.suspended || isAwaitingSubscription(license)) return null;
  const days = Math.ceil((new Date(license.endsAt).getTime() - now.getTime()) / DAY_MS);
  if (!Number.isFinite(days) || days > RENEWAL_WINDOW_DAYS) return null;
  const status = licenseStatus(license, now);
  return { days, status, kind: license.kind, endsAt: license.endsAt };
}

export const discountFields = z.object({
  discountGnf: z.number().int().min(0).max(MAX_GROSS_GNF).default(0),
  discountReason: z.string().trim().max(250).optional(),
});
export function commercialAmounts(monthlyPriceGnf: number, months: number, discountGnf = 0, discountReason?: string) {
  const grossAmountGnf = monthlyPriceGnf * months;
  if (!Number.isSafeInteger(grossAmountGnf) || grossAmountGnf < 1 ||
      !Number.isSafeInteger(discountGnf) || discountGnf < 0 || discountGnf >= grossAmountGnf ||
      (discountGnf > 0 && (!discountReason || discountReason.trim().length < 3))) return null;
  return { grossAmountGnf, discountGnf, discountReason: discountGnf > 0 ? discountReason!.trim() : undefined,
    amountGnf: grossAmountGnf - discountGnf };
}

export function annualEncashments(rows: { _id: number; amount: number }[], now: Date) {
  const year = now.getUTCFullYear();
  const months = Array.from({ length: 12 }, (_, index) => ({
    month: index + 1, amountGnf: rows.find(row => row._id === index + 1)?.amount ?? 0,
  }));
  return { year, months, confirmedYearGnf: months.reduce((sum, month) => sum + month.amountGnf, 0) };
}
