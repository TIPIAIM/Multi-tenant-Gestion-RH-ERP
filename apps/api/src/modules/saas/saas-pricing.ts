import { z } from "zod";

export const subscriptionTerms = [1, 3, 6, 12, 24, 36] as const;
export const subscriptionTermSchema = z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12), z.literal(24), z.literal(36)]);
export const TAX_RATE_BPS = 1800;
export const MAX_GROSS_GNF = 36_000_000_000;
export const MAX_TOTAL_GNF = 42_480_000_000;
const bps = z.number().int().min(0).max(9900);
export const commercialRulesSchema = z.object({
  annualRebateBps: bps,
  firstRebateBps: bps,
  promotionBps: bps,
}).strict().refine(value => value.annualRebateBps + value.firstRebateBps + value.promotionBps <= 9900,
  "Le cumul maximal des rabais est de 99 %.");
export type CommercialRules = z.infer<typeof commercialRulesSchema>;
export const defaultCommercialRules: CommercialRules = { annualRebateBps: 100, firstRebateBps: 200, promotionBps: 0 };
export type CommercialPolicy = CommercialRules & { revision: number; taxRateBps: number };

export function calculateSubscription(monthlyPriceGnf: number, months: number, rules: CommercialRules, first: boolean, manualDiscountGnf = 0, manualReason?: string) {
  if (!Number.isSafeInteger(monthlyPriceGnf) || monthlyPriceGnf < 1 || monthlyPriceGnf > 1_000_000_000 ||
    !subscriptionTerms.some(term => term === months) || !commercialRulesSchema.safeParse({ annualRebateBps: rules.annualRebateBps, firstRebateBps: rules.firstRebateBps, promotionBps: rules.promotionBps }).success ||
    !Number.isSafeInteger(manualDiscountGnf) || manualDiscountGnf < 0 ||
    (manualDiscountGnf > 0 && (manualReason?.trim().length ?? 0) < 3)) return null;
  const grossAmountGnf = monthlyPriceGnf * months;
  const annualRebateBps = months >= 12 ? rules.annualRebateBps : 0;
  const firstRebateBps = first ? rules.firstRebateBps : 0;
  const promotionBps = rules.promotionBps;
  const automaticDiscountGnf = Math.round(grossAmountGnf * (annualRebateBps + firstRebateBps + promotionBps) / 10_000);
  const discountGnf = automaticDiscountGnf + manualDiscountGnf;
  const netHtGnf = grossAmountGnf - discountGnf;
  if (netHtGnf < 1) return null;
  const vatGnf = Math.round(netHtGnf * TAX_RATE_BPS / 10_000);
  return { grossAmountGnf, annualRebateBps, firstRebateBps, promotionBps, automaticDiscountGnf, manualDiscountGnf,
    discountGnf, discountReason: manualDiscountGnf > 0 ? manualReason!.trim() : undefined,
    netHtGnf, taxRateBps: TAX_RATE_BPS, vatGnf, amountGnf: netHtGnf + vatGnf };
}
