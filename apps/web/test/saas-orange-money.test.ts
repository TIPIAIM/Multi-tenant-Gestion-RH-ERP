import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizePayerPhone, orangeMoneyCode, formatGuineanPhone } from "../src/features/saas/saas-orange-money";

test("client phone input and USSD template use exact invoice TTC in whole GNF, never a real secret", () => {
  assert.equal(normalizePayerPhone("+224 621 000 001"), "621000001");
  assert.equal(normalizePayerPhone("6210000019"), null);
  assert.equal(formatGuineanPhone("621000001"), "621 000 001");
  assert.equal(orangeMoneyCode("621000001", 231280), "*144*1*1*621000001*231280*2*1*VOTRE_CODE_SECRET#");
  assert.equal(orangeMoneyCode("6210000019", 231280), null);
  assert.equal(orangeMoneyCode("621000001", 231280.3), null);
});