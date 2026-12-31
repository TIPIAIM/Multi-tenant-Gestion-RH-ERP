import assert from "node:assert/strict";
import { test } from "node:test";
import { annualEncashments, commercialAmounts, commercialLicenseFilter, DAY_MS, renewalReminder } from "../src/modules/saas/saas-commercial.js";
import { renderSaasReceipt } from "../src/modules/saas/saas-receipt.js";
import { trialLicense, type SaasLicense } from "../src/modules/saas/saas-policy.js";
import { Types } from "mongoose";
import type { Billing } from "../src/modules/saas/saas.models.js";

const now = new Date("2026-12-29T12:00:00Z");
test("commercial follow-up filters distinguish active, paused VIP and grace from expired licences", () => {
  assert.deepEqual(commercialLicenseFilter("vip_active", now), { "saasLicense.kind": "VIP", "saasLicense.suspended": { $ne: true } });
  assert.deepEqual(commercialLicenseFilter("vip_paused", now), { "saasLicense.kind": "VIP", "saasLicense.suspended": true });
  assert.deepEqual(commercialLicenseFilter("active", now)["saasLicense.endsAt"], { $gt: now });
  assert.deepEqual(commercialLicenseFilter("renewal_urgent", now)["saasLicense.endsAt"], { $gt: now, $lte: new Date(now.getTime() + DAY_MS) });
  assert.ok(JSON.stringify(commercialLicenseFilter("grace", now).$expr).includes('$gt'));
  assert.ok(JSON.stringify(commercialLicenseFilter("expired_blocked", now).$expr).includes('$lte'));
  assert.deepEqual(commercialLicenseFilter("awaiting", now)["saasLicense.suspended"], { $ne: true });
});
test("renewal reminders use the actual term, do not restart trials, and never remind internal unlicensed or suspended accounts", () => {
  assert.equal(renewalReminder(null, now), null);
  assert.equal(renewalReminder(trialLicense(0, 1, now), now), null);
  const trial = trialLicense(30, 8, now);
  assert.equal(renewalReminder(trial, now)?.days, 30);
  assert.equal(renewalReminder({ ...trial, suspended: true }, now), null);
  assert.equal(renewalReminder({ ...trial, endsAt: new Date(now.getTime() + 31 * DAY_MS) }, now), null);
  assert.equal(renewalReminder(trial, trial.endsAt)?.status, "EXPIRED");
  const paid: SaasLicense = { ...trial, kind: "PAID", graceDays: 7 };
  assert.equal(renewalReminder(paid, paid.endsAt)?.status, "GRACE");
  assert.equal(renewalReminder(paid, new Date(paid.endsAt.getTime() + 7 * DAY_MS))?.status, "EXPIRED");
  assert.equal(renewalReminder(paid, new Date(paid.endsAt.getTime() - 1))?.days, 1);
});

test("one-off GNF discounts are integral, justified, positive-net and never change the plan", () => {
  assert.deepEqual(commercialAmounts(500000, 3), { grossAmountGnf: 1500000, discountGnf: 0, discountReason: undefined, amountGnf: 1500000 });
  assert.deepEqual(commercialAmounts(500000, 3, 100000, " Accord client "), { grossAmountGnf: 1500000, discountGnf: 100000, discountReason: "Accord client", amountGnf: 1400000 });
  for (const discount of [-1, 1.2, 1500000, 1500001, Number.NaN]) assert.equal(commercialAmounts(500000, 3, discount, "Test"), null);
  assert.equal(commercialAmounts(500000, 3, 100000, "  "), null);
});

test("annual receipts aggregate calendar months and retain empty months", () => {
  const result = annualEncashments([{ _id: 1, amount: 500000 }, { _id: 12, amount: 2000000 }], now);
  assert.equal(result.year, 2026);
  assert.equal(result.confirmedYearGnf, 2500000);
  assert.equal(result.months.length, 12);
  assert.equal(result.months[1]!.amountGnf, 0);
  assert.equal(result.months[11]!.amountGnf, 2000000);
});

test("professional PDF receipt is generated solely from a confirmed payment with a discount snapshot", async () => {
  const invoice: Billing = {
    tenantId: new Types.ObjectId(), reference: "RH-TEST-RECU", planId: "test", planName: "Entreprise",
    monthlyPriceGnf: 1000000, maxUsers: 150, months: 3, amountGnf: 2500000, grossAmountGnf: 3000000,
    discountGnf: 500000, discountReason: "Accord commercial de test", receiptClientName: "Entreprise de test", receiptIssuer: "RH Plateforme",
    status: "PAID", open: false, revision: 2, createdAt: now, paidAt: now, paymentDate: now,
    paymentMethod: "BANK_TRANSFER", paymentProvider: "Banque de test", paymentReference: "TEST-0000",
    periodStart: now, periodEnd: new Date("2027-03-29T12:00:00Z"),
  };
  await assert.rejects(renderSaasReceipt({ ...invoice, status: "DECLARED" }, "Entreprise de test"));
  const pdf = await renderSaasReceipt(invoice, "Other name");
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 1500);
  assert.match(pdf.toString("latin1"), /\/Type \/Page\b/);
  assert.match(pdf.toString("latin1"), /\/Count 1\b/);
});
