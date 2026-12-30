import { z } from "zod";
import { isAwaitingSubscription, licenseStatus, type SaasLicense } from "./saas-policy.js";
import { MAX_GROSS_GNF } from "./saas-pricing.js";

export const DAY_MS = 86_400_000;
export const RENEWAL_WINDOW_DAYS = 30;
export function renewalReminder(license: SaasLicense | null | undefined, now = new Date()) {
  if (!license || license.suspended || isAwaitingSubscription(license)) return null;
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
