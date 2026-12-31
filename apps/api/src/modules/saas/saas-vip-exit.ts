import { licenseBlocksAccess, trialLicense, type TimedSaasLicense, type VipSaasLicense } from "./saas-policy.js";
import type { Billing } from "./saas.models.js";

type PaidProof = Pick<Billing, "planId" | "planName" | "maxUsers" | "periodStart" | "periodEnd" | "reference">;
export type VipExitMode = "PREVIOUS_LICENSE" | "CONFIRMED_PAYMENT" | "SUBSCRIPTION_REQUIRED";
export type VipExit = { mode: VipExitMode; license: TimedSaasLicense; paymentReference?: string };

const validDate = (value: unknown): Date | null => {
  if (!(value instanceof Date) && typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};
const validSeats = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 50_000;

/** Older grant events already record most fields. Never infer a paid period from a VIP label. */
export function readPriorLicense(value: unknown): TimedSaasLicense | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const startsAt = validDate(row.startsAt), endsAt = validDate(row.endsAt);
  if ((row.kind !== "TRIAL" && row.kind !== "PAID") || !startsAt || !endsAt || startsAt > endsAt ||
      !validSeats(row.maxUsers) || typeof row.planName !== "string" || !row.planName.trim()) return null;
  const planId = typeof row.planId === "string" && row.planId ? row.planId : undefined;
  if (row.kind === "PAID" && (!planId || startsAt >= endsAt)) return null;
  const graceDays = row.graceDays === undefined ? (row.kind === "PAID" ? 7 : 0) : row.graceDays;
  if (typeof graceDays !== "number" || !Number.isInteger(graceDays) || graceDays < 0 || graceDays > 365) return null;
  return { kind: row.kind, ...(planId ? { planId } : {}), planName: row.planName, maxUsers: row.maxUsers,
    startsAt, endsAt, graceDays, suspended: row.suspended === true,
    ...(typeof row.trialConsumed === "boolean" ? { trialConsumed: row.trialConsumed } : {}) };
}

export function grantMatchesVip(vip: VipSaasLicense, details: Record<string, unknown> | null | undefined, createdAt: unknown): boolean {
  const started = new Date(vip.startsAt).getTime();
  if (!Number.isFinite(started) || !details || typeof details !== "object") return false;
  // New events bind exactly to the grant; old events were committed in the same
  // transaction and can be matched by their close creation timestamp.
  if (details.vipStartedAt !== undefined) return validDate(details.vipStartedAt)?.getTime() === started;
  const date = validDate(createdAt)?.getTime();
  return date !== undefined && date >= started && date - started <= 5 * 60_000;
}

/**
 * Restoration uses original dates, never adds months or issues an invoice.
 * A prior PAID snapshot is restorable only while a matching PAID ledger entry
 * still exists (the caller queries confirmed, non-cancelled records). A voided
 * test cannot be resurrected by leaving VIP.
 */
export function resolveVipExit(vip: VipSaasLicense, previous: unknown, confirmed: PaidProof | null, now = new Date()): VipExit {
  const candidate = readPriorLicense(previous);
  const prior = candidate && candidate.startsAt <= new Date(vip.startsAt) ? candidate : null;
  if (prior?.kind === "TRIAL") return { mode: "PREVIOUS_LICENSE", license: { ...prior, suspended: vip.suspended } };
  const start = validDate(confirmed?.periodStart), end = validDate(confirmed?.periodEnd);
  if (confirmed && start && end && start < end && validSeats(confirmed.maxUsers) && confirmed.planId && confirmed.planName) {
    if (prior?.kind === "PAID" && prior.endsAt.getTime() === end.getTime() && prior.startsAt <= start) {
      return { mode: "PREVIOUS_LICENSE", license: { ...prior, suspended: vip.suspended }, paymentReference: confirmed.reference };
    }
    return { mode: "CONFIRMED_PAYMENT", license: { kind: "PAID", planId: confirmed.planId, planName: confirmed.planName,
      maxUsers: confirmed.maxUsers, startsAt: start, endsAt: end, graceDays: 7, suspended: vip.suspended }, paymentReference: confirmed.reference };
  }
  // Neither the absence of invoices nor uncertain historical evidence creates
  // legacy/unlimited access or automatically renews an already consumed trial.
  return { mode: "SUBSCRIPTION_REQUIRED", license: { ...trialLicense(0, 1, now), planName: "Souscription requise",
    suspended: vip.suspended, trialConsumed: true } };
}

export function vipExitCapacityConflict(next: TimedSaasLicense, activeUsers: number, now = new Date()) {
  // Also check a valid but paused entitlement: a later resume must not expose
  // more active accounts than the restored contract permits.
  return !licenseBlocksAccess({ ...next, suspended: false }, now) && activeUsers > next.maxUsers;
}
