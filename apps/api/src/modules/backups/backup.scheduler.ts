import type { Types } from "mongoose";
import { getDatabaseStatus } from "../../config/database.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { dueBackupDay, getBackupSchedulePolicy } from "./backup.schedule.js";
import { createAutomaticBackup, isBackupConfigured } from "./backup.service.js";

export async function runAutomaticBackupSweep(shouldStop: () => boolean = () => false) {
  const policy = getBackupSchedulePolicy();
  const day = dueBackupDay(new Date(), policy.utcHour);
  const counts: Record<string, number> = {};
  const count = (status: string) => { counts[status] = (counts[status] ?? 0) + 1; };
  if (!policy.enabled) { count("DISABLED"); return counts; }
  if (!isBackupConfigured()) { count("UNCONFIGURED"); return counts; }
  if (!day) { count("NOT_DUE"); return counts; }
  if (getDatabaseStatus().state !== 1) { count("DATABASE_UNAVAILABLE"); return counts; }

  // Bounded batches avoid loading all tenants into memory. Each backup completes
  // before the next one starts, and the existing per-tenant lease coordinates replicas.
  let after: Types.ObjectId | undefined;
  while (!shouldStop()) {
    const tenants = await TenantModel.find({ status: "ACTIVE", ...(after ? { _id: { $gt: after } } : {}) })
      .select("_id").sort({ _id: 1 }).limit(50).lean().exec();
    if (!tenants.length) break;
    for (const tenant of tenants) {
      if (shouldStop()) break;
      if (getDatabaseStatus().state !== 1) { count("DATABASE_UNAVAILABLE"); return counts; }
      try {
        count(await createAutomaticBackup(tenant._id, day, policy));
      } catch (error) {
        count("ERROR");
        console.error(JSON.stringify({ event: "automatic_backup_error", tenantId: String(tenant._id), code: (error as { code?: unknown })?.code ?? "UNKNOWN" }));
      }
    }
    after = tenants.at(-1)!._id;
    if (tenants.length < 50) break;
  }
  return counts;
}

export function startAutomaticBackupScheduler(): () => Promise<void> {
  const policy = getBackupSchedulePolicy();
  if (!policy.enabled || policy.mode !== "worker") return async () => {};
  if (!isBackupConfigured()) {
    console.warn(JSON.stringify({ event: "automatic_backup_unconfigured" }));
    return async () => {};
  }
  let stopping = false;
  let pending: Promise<void> | undefined;
  let lastLog = "";
  const tick = () => {
    if (stopping || pending) return;
    pending = runAutomaticBackupSweep(() => stopping).then((counts) => {
      const key = `${new Date().toISOString().slice(0, 10)}:${JSON.stringify(counts)}`;
      if (lastLog !== key) {
        console.log(JSON.stringify({ event: "automatic_backup_sweep", counts }));
        lastLog = key;
      }
    }).catch(() => console.error(JSON.stringify({ event: "automatic_backup_sweep_failed" })))
      .finally(() => { pending = undefined; });
  };
  // Do not compete with server startup or the first application requests.
  const initial = setTimeout(tick, 30_000);
  const timer = setInterval(tick, 30 * 60_000);
  initial.unref();
  timer.unref();
  return async () => {
    stopping = true;
    clearTimeout(initial);
    clearInterval(timer);
    await pending;
  };
}
