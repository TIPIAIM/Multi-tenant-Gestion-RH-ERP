import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateSubscription, commercialRulesSchema, defaultCommercialRules, MAX_TOTAL_GNF, TAX_RATE_BPS } from "../src/modules/saas/saas-pricing.js";
import { previewSubscription } from "../../web/src/features/saas/saas-pricing-preview.js";
import { newRegistrationLicense, licenseStatus, isAwaitingSubscription, canStartTrial, trialLicense, licenseBlocksAccess } from "../src/modules/saas/saas-policy.js";

test("first annual subscription adds both rebates before rounding VAT in whole GNF", () => {
  const price = calculateSubscription(200000, 12, defaultCommercialRules, true)!;
  assert.equal(price.grossAmountGnf, 2400000);
  assert.equal(price.discountGnf, 72000);
  assert.equal(price.netHtGnf, 2328000);
  assert.equal(price.vatGnf, 419040);
  assert.equal(price.amountGnf, 2747040);
  assert.equal(calculateSubscription(200000, 12, defaultCommercialRules, false)?.discountGnf, 24000);
  assert.equal(calculateSubscription(200000, 1, defaultCommercialRules, true)?.discountGnf, 4000);
});
test("promotions, terms and additional rebates enforce positive totals and preserve preview parity", () => {
  const policy = { ...defaultCommercialRules, promotionBps: 575, revision: 2, taxRateBps: TAX_RATE_BPS };
  for (const months of [1, 3, 6, 12, 24, 36]) for (const first of [true, false]) {
    const server = calculateSubscription(500001, months, policy, first, 1000, "Accord commercial")!;
    const preview = previewSubscription(500001, months, policy, first, 1000)!;
    const { discountReason, ...amounts } = server;
    assert.equal(discountReason, "Accord commercial");
    assert.deepEqual(preview, amounts);
  }
  assert.equal(calculateSubscription(1000000000, 36, { annualRebateBps: 0, firstRebateBps: 0, promotionBps: 0 }, false)?.amountGnf, MAX_TOTAL_GNF);
  assert.equal(calculateSubscription(200000, 13, policy, true), null);
  assert.equal(calculateSubscription(200000, 12, policy, true, 2400000, "Accord"), null);
  assert.equal(calculateSubscription(200000, 12, policy, true, 1000, ""), null);
  assert.equal(commercialRulesSchema.safeParse({ annualRebateBps: 6000, firstRebateBps: 4000, promotionBps: 0 }).success, false);
});
test("self-service registration never grants unlimited access if trials are disabled", t => {
  const keys = ["SAAS_OPERATOR_ACCOUNTS", "SAAS_ENABLE_SELF_SERVICE", "SAAS_ENABLE_NEW_TRIALS"] as const;
  const previous = keys.map(key => process.env[key]);
  t.after(() => keys.forEach((key, i) => { if (previous[i] === undefined) delete process.env[key]; else process.env[key] = previous[i]; }));
  process.env.SAAS_OPERATOR_ACCOUNTS = "1".repeat(24) + ":" + "2".repeat(24);
  process.env.SAAS_ENABLE_SELF_SERVICE = "true";
  process.env.SAAS_ENABLE_NEW_TRIALS = "false";
  const pending = newRegistrationLicense()!;
  assert.equal(licenseStatus(pending), "EXPIRED");
  assert.equal(licenseBlocksAccess(pending), true);
  assert.equal(isAwaitingSubscription(pending), true);
  assert.equal(canStartTrial(pending), true);
  assert.equal(canStartTrial({ ...pending, suspended: true }), false);
  assert.equal(canStartTrial({ ...pending, kind: "PAID" }), false);
  assert.equal(canStartTrial(trialLicense(1, 1, new Date("2024-01-01"))), false);
  assert.equal(canStartTrial(trialLicense(30, 10)), false);
  assert.equal(canStartTrial(undefined), true);
  process.env.SAAS_ENABLE_NEW_TRIALS = "true";
  assert.equal(licenseStatus(newRegistrationLicense()), "TRIAL");
  assert.equal(newRegistrationLicense()?.maxUsers, 10);
  process.env.SAAS_ENABLE_NEW_TRIALS = "false";
  process.env.SAAS_ENABLE_SELF_SERVICE = "false";
  const manuallyManaged = newRegistrationLicense()!;
  assert.equal(isAwaitingSubscription(manuallyManaged), true);
  assert.equal(licenseBlocksAccess(manuallyManaged), true);
  delete process.env.SAAS_OPERATOR_ACCOUNTS;
  assert.equal(newRegistrationLicense(), undefined);
});
