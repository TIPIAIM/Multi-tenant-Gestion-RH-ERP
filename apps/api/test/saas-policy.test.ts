import assert from "node:assert/strict";
import { test } from "node:test";
import { addCalendarMonths, isBillingRecoveryRoute, isSaasOperator, licenseBlocksAccess,
  licenseStatus, mayManageClient, operatorAccounts, paidTerm, paymentKey, trialLicense, vipLicense, canStartTrial, isAwaitingSubscription, type SaasLicense } from "../src/modules/saas/saas-policy.js";
import { renewalReminder } from "../src/modules/saas/saas-commercial.js";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";

test("VIP licence is complimentary indefinitely; pausing blocks access without billing or trial eligibility", () => {
  const license = vipLicense(12, false, new Date("2026-12-01"));
  const distant = new Date("2100-01-01");
  assert.equal(license.endsAt, null);
  assert.equal(licenseStatus(license, distant), "VIP");
  assert.equal(licenseBlocksAccess(license, distant), false);
  assert.equal(renewalReminder(license, distant), null);
  assert.equal(canStartTrial(license), false);
  assert.equal(isAwaitingSubscription(license), false);
  assert.equal(paidTerm(license, "plan-a", 12), null);
  license.suspended = true;
  assert.equal(licenseStatus(license, distant), "SUSPENDED");
  assert.equal(licenseBlocksAccess(license, distant), true);
  assert.equal(paidTerm(license, "plan-a", 12), null);
  license.suspended = false;
  assert.equal(licenseStatus(license, distant), "VIP");
});

test("tenant schema stores VIP without an end date but still requires an end date for an ordinary licence", async () => {
  const tenant = new TenantModel({ name: "VIP test", legalName: "VIP test", slug: "vip-test", status: "ACTIVE",
    branding: { primaryColor: "#046242", secondaryColor: "#0B2536", accentColor: "#E9B521" }, saasLicense: vipLicense(12) });
  await tenant.validate();
  assert.equal(tenant.saasLicense?.endsAt, null);
  tenant.set("saasLicense", { ...trialLicense(30, 12), endsAt: null });
  await assert.rejects(tenant.validate(), /saasLicense\.endsAt/);
  tenant.set("saasLicense", { ...trialLicense(0, 1), planName: "Souscription requise", trialConsumed: true });
  await tenant.validate();
  assert.equal(tenant.saasLicense?.trialConsumed, true);
  assert.equal(isAwaitingSubscription(tenant.saasLicense), true);
  assert.equal(canStartTrial(tenant.saasLicense), false);
});

test("licence: legacy retained, trial expiry, paid grace and suspension", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  assert.equal(licenseStatus(undefined, now), "LEGACY");
  const trial = trialLicense(30, 10, now);
  assert.equal(licenseStatus(trial, now), "TRIAL");
  assert.equal(licenseStatus(trial, new Date("2026-12-31T00:00:00Z")), "EXPIRED");
  const paid: SaasLicense = { ...trial, kind: "PAID", graceDays: 7 };
  assert.equal(licenseStatus(paid, now), "ACTIVE");
  assert.equal(licenseStatus(paid, new Date("2027-01-01T00:00:00Z")), "GRACE");
  assert.equal(licenseBlocksAccess(paid, new Date("2027-01-07T00:00:00Z")), true);
  assert.equal(licenseBlocksAccess({ ...paid, suspended: true }, now), true);
});
test("paid periods clamp month ends and retain prepaid time", () => {
  const january = new Date("2027-01-31T11:00:00Z");
  assert.equal(addCalendarMonths(january, 1).toISOString(), "2027-02-28T11:00:00.000Z");
  const license: SaasLicense = { ...trialLicense(20, 10, january), kind: "PAID", planId: "plan-a" };
  assert.equal(paidTerm(license, "plan-a", 3, january)?.startsAt.toISOString(), license.endsAt.toISOString());
  assert.equal(paidTerm(license, "plan-b", 1, january), null);
  assert.equal(paidTerm(license, "plan-b", 1, new Date("2028-01-01"))?.startsAt.toISOString(), "2028-01-01T00:00:00.000Z");
});
test("operator authority requires explicit tenant/user pair AND current administrator role", () => {
  const tenantId = "1".repeat(24), userId = "2".repeat(24);
  const allowed = operatorAccounts(`${tenantId}:${userId}, invalid`);
  assert.equal(allowed.length, 1);
  assert.equal(isSaasOperator({ tenantId, userId, role: "TENANT_ADMIN" }, allowed), true);
  assert.equal(isSaasOperator({ tenantId: "3".repeat(24), userId, role: "TENANT_ADMIN" }, allowed), false);
  assert.equal(isSaasOperator({ tenantId, userId, role: "AGENT" }, allowed), false);
  assert.equal(isSaasOperator({ tenantId, userId, role: "TENANT_ADMIN" }, []), false);
  assert.equal(mayManageClient(tenantId, allowed), false);
});
test("billing recovery is available but ordinary business operations are not exempt", () => {
  for (const path of ["/api/v1/auth/me", "/api/v1/tenants/current", "/api/v1/settings/public?tenant=test", "/api/v1/saas/me"])
    assert.equal(isBillingRecoveryRoute("GET", path), true);
  for (const path of ["/api/v1/agents", "/api/v1/settings", "/api/v1/backups", "/api/v1/organisation", "/api/v1/tasks/notifications/events", "/api/v1/saas-other"])
    assert.equal(isBillingRecoveryRoute("GET", path), false);
  assert.equal(isBillingRecoveryRoute("POST", "/api/v1/settings/public"), false);
  assert.equal(paymentKey("MOBILE_MONEY", " Opérateur ", "AB 123"), paymentKey("MOBILE_MONEY", "opérateur", "ab123"));
});
