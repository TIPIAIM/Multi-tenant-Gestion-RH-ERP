import assert from "node:assert/strict";
import { test } from "node:test";
import { licenseBlocksAccess, trialLicense, vipLicense, type TimedSaasLicense } from "../src/modules/saas/saas-policy.js";
import { rollbackTestPayment, snapshotLicense } from "../src/modules/saas/saas-payment-rollback.js";

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const now = day("2026-12-20");
const payment = { planId: "plan", planName: "Essentiel", maxUsers: 8, periodStart: day("2026-12-01"), periodEnd: day("2027-01-01") };
const current: TimedSaasLicense = { kind: "PAID", planId: payment.planId, planName: payment.planName, maxUsers: payment.maxUsers,
  startsAt: payment.periodStart, endsAt: payment.periodEnd, graceDays: 7, suspended: false };
const previous = { ...payment, maxUsers: 4, periodStart: day("2026-11-01"), periodEnd: day("2026-12-01") };

test("A test payment restores the exact captured licence, not an estimated month", () => {
  const trial = trialLicense(30, 10, day("2026-11-15"));
  const snapshot = snapshotLicense(trial);
  assert.notEqual(snapshot, trial);
  assert.notEqual(snapshot?.startsAt, trial.startsAt);
  assert.deepEqual(snapshot, trial);
  assert.deepEqual(rollbackTestPayment(current, { ...payment, licenseBeforePayment: snapshot }, null, now),
    { mode: "SNAPSHOT", license: trial });
  const paid = { ...current, startsAt: previous.periodStart, endsAt: previous.periodEnd, maxUsers: 4 };
  assert.deepEqual(rollbackTestPayment(current, { ...payment, licenseBeforePayment: snapshotLicense(paid) }, null, now),
    { mode: "SNAPSHOT", license: paid });
});

test("Legacy confirmations restore only a proven earlier paid period or require subscription", () => {
  const rollback = rollbackTestPayment(current, payment, previous, now);
  assert.equal(rollback?.mode, "PREVIOUS_PAYMENT");
  assert.equal(rollback?.license?.maxUsers, previous.maxUsers);
  assert.deepEqual(rollback?.license?.endsAt, previous.periodEnd);
  assert.equal(licenseBlocksAccess(rollback?.license, now), true);
  const noHistory = rollbackTestPayment(current, payment, null, now);
  assert.equal(noHistory?.mode, "SUBSCRIPTION_REQUIRED");
  assert.equal(licenseBlocksAccess(noHistory?.license, now), true);
  assert.equal(noHistory?.license?.maxUsers, 1);
  assert.equal(rollbackTestPayment(current, payment, { ...previous, periodEnd: day("2026-12-25") }, now), null);
});

test("A newer VIP assignment or an existing suspension cannot be accidentally revoked", () => {
  const vip = vipLicense(200, true, now);
  assert.deepEqual(rollbackTestPayment(vip, payment, null, now), { mode: "UNCHANGED", license: vip });
  const trial = trialLicense(30, 10, day("2026-11-15"));
  assert.equal(rollbackTestPayment({ ...current, suspended: true }, { ...payment, licenseBeforePayment: trial }, null, now)?.license?.suspended, true);
  assert.equal(licenseBlocksAccess(rollbackTestPayment({ ...current, suspended: true }, { ...payment, licenseBeforePayment: null }, null, now)?.license, now), true);
});

test("Conflicting plan, capacity or period cannot be silently overwritten", () => {
  for (const changed of [{ ...current, planId: "other" }, { ...current, maxUsers: 20 }, { ...current, endsAt: day("2027-02-01") }]) {
    assert.equal(rollbackTestPayment(changed, payment, null, now), null);
  }
});
