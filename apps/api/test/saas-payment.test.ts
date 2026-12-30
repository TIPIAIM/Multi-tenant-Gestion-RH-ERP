import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeGuineanMobile, orangeMoneyInstructions, paymentDeclarationSchema, paymentConfirmationSchema } from "../src/modules/saas/saas-payment.policy.js";

test("Orange Money: canonical national number, strict phone-only declaration, no PIN or invented reference", () => {
  for (const value of ["621000001", "621 000 001", "+224 621 000 001", "00224621000001"]) assert.equal(normalizeGuineanMobile(value), "621000001");
  for (const value of ["6210000019", "1234", "", "*144*1#", "abc", "+221621000001"]) assert.equal(normalizeGuineanMobile(value), null);
  const base = { revision: 0, method: "MOBILE_MONEY", payerPhone: "+224 621 000 001", amountGnf: 236000 };
  const parsed = paymentDeclarationSchema.parse(base);
  assert.ok("payerPhone" in parsed);
  assert.equal(parsed.payerPhone, "621000001");
  assert.equal(paymentDeclarationSchema.safeParse({ ...base, pin: "1234" }).success, false);
  assert.equal(paymentDeclarationSchema.safeParse({ ...base, reference: "ABC" }).success, false);
  assert.equal(paymentDeclarationSchema.safeParse({ ...base, amountGnf: -1 }).success, false);
  assert.equal(paymentDeclarationSchema.safeParse({ ...base, method: "BANK_TRANSFER" }).success, false);
});
test("reference-based bank and historical mobile declarations are unchanged", () => {
  for (const method of ["BANK_TRANSFER", "MOBILE_MONEY"]) {
    const parsed = paymentDeclarationSchema.parse({ revision: 1, method, provider: "Prestataire", reference: "REF-123",
      amountGnf: 236000, paymentDate: "2025-12-01" });
    assert.ok("reference" in parsed);
    assert.equal(parsed.reference, "REF-123");
    assert.ok(parsed.paymentDate instanceof Date);
  }
  assert.equal(paymentConfirmationSchema.safeParse({ revision: 1, reference: "OM-123", paymentDate: "2099-01-01" }).success, false);
  assert.equal(paymentConfirmationSchema.safeParse({ revision: 1, reference: "OM-123", paymentDate: "2025-12-01" }).success, true);
});
test("recipient configuration fails safely if absent or malformed", () => {
  const old = process.env.SAAS_ORANGE_MONEY_RECIPIENT, shortcut = process.env.SAAS_ORANGE_MONEY_USSD_SHORTCUT_ENABLED;
  try {
    process.env.SAAS_ORANGE_MONEY_RECIPIENT = "6210000019";
    process.env.SAAS_ORANGE_MONEY_USSD_SHORTCUT_ENABLED = "true";
    assert.equal(orangeMoneyInstructions(), null);
    process.env.SAAS_ORANGE_MONEY_RECIPIENT = "621000001";
    assert.deepEqual(orangeMoneyInstructions(), { recipient: "621000001", shortcutEnabled: true });
    delete process.env.SAAS_ORANGE_MONEY_USSD_SHORTCUT_ENABLED;
    assert.deepEqual(orangeMoneyInstructions(), { recipient: "621000001", shortcutEnabled: false });
  } finally {
    if (old === undefined) delete process.env.SAAS_ORANGE_MONEY_RECIPIENT; else process.env.SAAS_ORANGE_MONEY_RECIPIENT = old;
    if (shortcut === undefined) delete process.env.SAAS_ORANGE_MONEY_USSD_SHORTCUT_ENABLED; else process.env.SAAS_ORANGE_MONEY_USSD_SHORTCUT_ENABLED = shortcut;
  }
});