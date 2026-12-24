// One-shot entry point for a dedicated external scheduler (for example Render Cron).
// The full application import registers the backup-eligible Mongoose models.
process.env.AGENT_CONTRACT_ALERT_SCHEDULER = "false";
process.env.RH_BACKUP_CRON_PROCESS = "true";
await import("../app.js");
const { connectDatabase, disconnectDatabase } = await import("../config/database.js");
const { ensureBackupIndexes } = await import("../modules/backups/backup.model.js");
const { runAutomaticBackupSweep } = await import("../modules/backups/backup.scheduler.js");
const { getBackupSchedulePolicy } = await import("../modules/backups/backup.schedule.js");

try {
  const policy = getBackupSchedulePolicy();
  if (!policy.enabled || policy.mode !== "cron") {
    console.warn(JSON.stringify({ event: "automatic_backup_cron_not_enabled" }));
    process.exitCode = 1;
  } else {
    await connectDatabase();
    await ensureBackupIndexes();
    const counts = await runAutomaticBackupSweep();
    console.log(JSON.stringify({ event: "automatic_backup_cron_completed", counts }));
    if (["FAILED", "ERROR", "UNCONFIGURED", "DATABASE_UNAVAILABLE", "LIMIT_REACHED", "ATTEMPTS_EXHAUSTED"].some(key => (counts[key] ?? 0) > 0)) process.exitCode = 1;
  }
} catch {
  console.error(JSON.stringify({ event: "automatic_backup_cron_failed" }));
  process.exitCode = 1;
} finally {
  await disconnectDatabase().catch(() => { process.exitCode = 1; });
}
