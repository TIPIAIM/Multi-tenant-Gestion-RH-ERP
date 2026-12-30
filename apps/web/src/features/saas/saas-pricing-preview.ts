import type { CommercialPolicy } from "./saas-api";

/** Display only. The API recomputes and validates the expected total before issuing. */
export function previewSubscription(monthlyPriceGnf: number, months: number, policy: CommercialPolicy, first: boolean, manualDiscountGnf = 0) {
  const grossAmountGnf = monthlyPriceGnf * months;
  const annualRebateBps = months >= 12 ? policy.annualRebateBps : 0;
  const firstRebateBps = first ? policy.firstRebateBps : 0;
  const promotionBps = policy.promotionBps;
  const automaticDiscountGnf = Math.round(grossAmountGnf * (annualRebateBps + firstRebateBps + promotionBps) / 10000);
  const discountGnf = automaticDiscountGnf + manualDiscountGnf;
  const netHtGnf = grossAmountGnf - discountGnf;
  if (!Number.isSafeInteger(grossAmountGnf) || !Number.isSafeInteger(manualDiscountGnf) || manualDiscountGnf < 0 || netHtGnf < 1) return null;
  const vatGnf = Math.round(netHtGnf * policy.taxRateBps / 10000);
  return { grossAmountGnf, annualRebateBps, firstRebateBps, promotionBps, automaticDiscountGnf, manualDiscountGnf,
    discountGnf, netHtGnf, taxRateBps: policy.taxRateBps, vatGnf, amountGnf: netHtGnf + vatGnf };
}
