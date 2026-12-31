import assert from "node:assert/strict";
import { test } from "node:test";
import { canStartTrial, isAwaitingSubscription, licenseStatus, trialLicense, vipLicense } from "../src/modules/saas/saas-policy.js";
import { grantMatchesVip, readPriorLicense, resolveVipExit, vipExitCapacityConflict } from "../src/modules/saas/saas-vip-exit.js";

const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
const now = date("2026-12-31");
const vip = vipLicense(30, false, date("2026-12-20"));
const invoice = { reference: "RH-REAL", planId: "plan-a", planName: "Essentiel", maxUsers: 8, periodStart: date("2026-12-01"), periodEnd: date("2027-01-01") };
const before = { kind: "PAID", planId: "plan-b", planName: "Professionnel", maxUsers: 20, startsAt: date("2026-11-01"), endsAt: invoice.periodEnd, graceDays: 7, suspended: false };

test("VIP exit preserves a confirmed earlier entitlement, including an owner-adjusted offer and original dates", () => {
  const result = resolveVipExit(vip, before, invoice, now);
  assert.equal(result.mode, "PREVIOUS_LICENSE");
  assert.deepEqual(result.license, before);
  assert.equal(result.paymentReference, invoice.reference);
  assert.equal(licenseStatus(result.license, now), "ACTIVE");
  assert.equal(vipExitCapacityConflict(result.license, 21, now), true);
  assert.equal(vipExitCapacityConflict(result.license, 20, now), false);
});

test("A cancelled or unverifiable payment can never be restored through an old VIP grant", () => {
  const result = resolveVipExit(vip, before, null, now);
  assert.equal(result.mode, "SUBSCRIPTION_REQUIRED");
  assert.equal(licenseStatus(result.license, now), "EXPIRED");
  assert.equal(isAwaitingSubscription(result.license), true);
  assert.equal(canStartTrial(result.license), false);
  assert.equal(vipExitCapacityConflict(result.license, 30, now), false);
  assert.equal(resolveVipExit(vip, before, { ...invoice, periodEnd: undefined }, now).mode, "SUBSCRIPTION_REQUIRED");
  const previous = { ...invoice, reference: "RH-EARLIER", periodStart: date("2026-11-01"), periodEnd: date("2026-12-01") };
  const fallback = resolveVipExit(vip, before, previous, now);
  assert.equal(fallback.mode, "CONFIRMED_PAYMENT");
  assert.equal(fallback.license.planId, previous.planId);
  assert.deepEqual(fallback.license.endsAt, previous.periodEnd);
  assert.equal(licenseStatus(fallback.license, now), "EXPIRED");
});

test("VIP pause is preserved, even when an earlier paid or trial licence can be restored", () => {
  const paused = { ...vip, suspended: true };
  const result = resolveVipExit(paused, before, invoice, now);
  assert.equal(licenseStatus(result.license, now), "SUSPENDED");
  assert.equal(vipExitCapacityConflict(result.license, 21, now), true);
  const trial = trialLicense(30, 10, date("2026-12-10"));
  assert.deepEqual(resolveVipExit(paused, trial, null, now).license, { ...trial, suspended: true });
  assert.equal(canStartTrial(resolveVipExit(vip, trialLicense(5, 10, date("2026-11-01")), null, now).license), false);
});

test("old grants are matched to their VIP term and malformed licence snapshots fail closed", () => {
  assert.equal(grantMatchesVip(vip, { vipStartedAt: vip.startsAt }, now), true);
  assert.equal(grantMatchesVip(vip, { vipStartedAt: now }, vip.startsAt), false);
  assert.equal(grantMatchesVip(vip, {}, new Date(vip.startsAt.getTime() + 1000)), true);
  assert.equal(grantMatchesVip(vip, {}, now), false);
  const { graceDays: _legacy, ...legacy } = before;
  assert.equal(readPriorLicense(legacy)?.graceDays, 7);
  assert.equal(readPriorLicense({ ...before, maxUsers: 0 }), null);
  assert.equal(readPriorLicense({ ...before, endsAt: "invalid" }), null);
  assert.equal(readPriorLicense(vip), null);
});
