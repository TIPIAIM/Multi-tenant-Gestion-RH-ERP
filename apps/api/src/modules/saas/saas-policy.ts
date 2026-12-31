export const SAAS_OWNER_SLUG = "saas-proprietaire";

type LicenseFields = {
  planId?: string;
  planName: string;
  maxUsers: number;
  startsAt: Date;
  graceDays: number;
  suspended: boolean;
  /** A subscription-required placeholder may follow a previously consumed entitlement. */
  trialConsumed?: boolean;
};
export type TimedSaasLicense = LicenseFields & { kind: "TRIAL" | "PAID"; endsAt: Date };
export type VipSaasLicense = LicenseFields & { kind: "VIP"; endsAt: null };
export type SaasLicense = TimedSaasLicense | VipSaasLicense;

export type LicenseStatus = "LEGACY" | "TRIAL" | "ACTIVE" | "VIP" | "GRACE" | "EXPIRED" | "SUSPENDED";
const DAY = 86_400_000;

export function licenseStatus(license: SaasLicense | null | undefined, now = new Date()): LicenseStatus {
  if (!license) return "LEGACY";
  if (license.suspended) return "SUSPENDED";
  if (license.kind === "VIP") return "VIP";
  const end = new Date(license.endsAt).getTime();
  if (now.getTime() < end) return license.kind === "TRIAL" ? "TRIAL" : "ACTIVE";
  return now.getTime() < end + license.graceDays * DAY ? "GRACE" : "EXPIRED";
}

export function licenseBlocksAccess(license: SaasLicense | null | undefined, now = new Date()): boolean {
  const status = licenseStatus(license, now);
  return status === "EXPIRED" || status === "SUSPENDED";
}

// Fixed UTC calendar dates for Guinea; do not overflow 31 January into March.
export function addCalendarMonths(date: Date, months: number): Date {
  const next = new Date(date);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

export function paidTerm(current: SaasLicense | null | undefined, planId: string, months: number, now = new Date()) {
  if (current?.kind === "VIP") return null; // A complimentary licence is not a commercial subscription.
  const remainingPaid = current?.kind === "PAID" && new Date(current.endsAt) > now;
  if (remainingPaid && current.planId !== planId) return null; // No silent mid-term downgrade.
  const startsAt = remainingPaid ? new Date(current.endsAt) : now;
  return { startsAt, endsAt: addCalendarMonths(startsAt, months) };
}

export function trialLicense(days: number, maxUsers: number, now = new Date()): TimedSaasLicense {
  return { kind: "TRIAL", planName: "Essai", maxUsers, startsAt: now,
    endsAt: new Date(now.getTime() + days * DAY), graceDays: 0, suspended: false };
}

export function vipLicense(maxUsers: number, suspended = false, now = new Date()): VipSaasLicense {
  return { kind: "VIP", planName: "VIP · Accès gratuit", maxUsers, startsAt: now,
    endsAt: null, graceDays: 0, suspended };
}

// A zero-duration registration placeholder is not a consumed trial.
export function isAwaitingSubscription(license: SaasLicense | null | undefined): boolean {
  return Boolean(license && license.kind === "TRIAL" && !license.planId &&
    license.maxUsers === 1 && license.graceDays === 0 &&
    new Date(license.startsAt).getTime() === new Date(license.endsAt).getTime());
}

export function canStartTrial(license: SaasLicense | null | undefined): boolean {
  return !license || (!license.suspended && !license.trialConsumed && isAwaitingSubscription(license));
}

export function operatorAccounts(value = process.env.SAAS_OPERATOR_ACCOUNTS ?? "") {
  return value.split(",").map(item => item.trim().toLowerCase())
    .filter(item => /^[a-f\d]{24}:[a-f\d]{24}$/.test(item));
}

export function isSaasOperator(auth: { tenantId: string; userId: string; role: string } | undefined, accounts = operatorAccounts()) {
  return Boolean(auth?.role === "TENANT_ADMIN" &&
    accounts.includes(`${auth.tenantId}:${auth.userId}`.toLowerCase()));
}

export function mayManageClient(tenantId: string, accounts = operatorAccounts()) {
  return !accounts.some(account => account.startsWith(`${tenantId.toLowerCase()}:`));
}

export function newRegistrationLicense(now = new Date()): SaasLicense | undefined {
  // Activation is explicit, only after the owner has been configured.
  if (!operatorAccounts().length) return undefined;
  if (process.env.SAAS_ENABLE_NEW_TRIALS === "true") return trialLicense(30, 10, now);
  // In managed SaaS mode, disabling self-service must not turn public registration
  // into an unlimited legacy license. The owner may still issue the first invoice or trial.
  return { ...trialLicense(0, 1, now), planName: "Souscription requise" };
}

export function saasSelfServiceEnabled() {
  return process.env.SAAS_ENABLE_SELF_SERVICE === "true" && operatorAccounts().length > 0;
}

export function isBillingRecoveryRoute(method: string, originalUrl: string) {
  const path = originalUrl.split("?")[0]?.replace(/\/+$/, "").toLowerCase() ?? "";
  return path.startsWith("/api/v1/auth/") || path.startsWith("/api/v1/saas/") ||
    (method === "GET" && (path === "/api/v1/tenants/current" || path === "/api/v1/settings/public"));
}

export function paymentKey(method: string, provider: string, reference: string) {
  return [method, provider.trim().toLowerCase(), reference.trim().toLowerCase().replace(/\s+/g, "")].join(":");
}
