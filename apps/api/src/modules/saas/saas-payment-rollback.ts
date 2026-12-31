import { trialLicense, type SaasLicense } from "./saas-policy.js";
import type { Billing } from "./saas.models.js";

export function snapshotLicense(license?: SaasLicense | null): SaasLicense | null {
  if (!license) return null;
  const fields = { ...(license.planId !== undefined ? { planId: license.planId } : {}), planName: license.planName, maxUsers: license.maxUsers,
    startsAt: new Date(license.startsAt), graceDays: license.graceDays, suspended: license.suspended,
    ...(license.trialConsumed !== undefined ? { trialConsumed: license.trialConsumed } : {}) };
  return license.kind === "VIP" ? { ...fields, kind: "VIP", endsAt: null } :
    { ...fields, kind: license.kind, endsAt: new Date(license.endsAt) };
}

type PaidCoverage = Pick<Billing, "planId" | "planName" | "maxUsers" | "periodStart" | "periodEnd">;
type Rollback = { mode: "UNCHANGED" | "SNAPSHOT" | "PREVIOUS_PAYMENT" | "SUBSCRIPTION_REQUIRED"; license: SaasLicense | undefined };
const dateTime = (value: Date | undefined) => value ? new Date(value).getTime() : NaN;
const awaiting = (now: Date, suspended: boolean): SaasLicense => ({ ...trialLicense(0, 1, now), planName: "Souscription requise", suspended });

/**
 * A test reversal never subtracts arbitrary months from a licence. The caller
 * checks that this is the newest paid invoice and serializes the transaction.
 * A newer independent VIP entitlement is never overwritten.
 */
export function rollbackTestPayment(current: SaasLicense | undefined, payment: PaidCoverage & { licenseBeforePayment?: SaasLicense | null }, previous: PaidCoverage | null, now = new Date()): Rollback | null {
  if (!current || current.kind !== "PAID") return { mode: "UNCHANGED", license: current };
  if (!payment.periodEnd || dateTime(current.endsAt) !== dateTime(payment.periodEnd) ||
      current.planId !== payment.planId || current.planName !== payment.planName || current.maxUsers !== payment.maxUsers) return null;
  const suspended = current.suspended;
  // Exact snapshots preserve an interrupted trial or the previous prepaid term.
  if (payment.licenseBeforePayment !== undefined) {
    const restored = snapshotLicense(payment.licenseBeforePayment);
    if (restored) return { mode: "SNAPSHOT", license: { ...restored, suspended } };
    // Restore genuine historical access only when it was explicitly recorded.
    return suspended ? { mode: "SUBSCRIPTION_REQUIRED", license: awaiting(now, true) } : { mode: "SNAPSHOT", license: undefined };
  }
  // Historical confirmations predate snapshots. Rebuild the last documented
  // paid period, or safely return to subscription-required (never unlimited).
  if (previous) {
    if (!previous.periodStart || !previous.periodEnd || !payment.periodStart ||
        !Number.isFinite(dateTime(previous.periodStart)) || !Number.isFinite(dateTime(previous.periodEnd)) ||
        dateTime(previous.periodStart) >= dateTime(previous.periodEnd) || dateTime(previous.periodEnd) > dateTime(payment.periodStart)) return null;
    return { mode: "PREVIOUS_PAYMENT", license: { kind: "PAID", planId: previous.planId, planName: previous.planName,
      maxUsers: previous.maxUsers, startsAt: new Date(previous.periodStart), endsAt: new Date(previous.periodEnd), graceDays: 7, suspended } };
  }
  return { mode: "SUBSCRIPTION_REQUIRED", license: awaiting(now, suspended) };
}
