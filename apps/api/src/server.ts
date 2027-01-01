import { drainWorkspaceNotices, ensureWorkspaceNoticeIndexes } from "./modules/auth/workspace-notices.js";
import { SecurityAuditModel } from "./modules/audit/audit.model.js";
import { drainSecurityAudit } from "./modules/audit/audit.middleware.js";
import { AuthSecurityEventModel } from "./modules/auth/auth-security.model.js";
import { AuthSessionModel } from "./modules/auth/auth-session.model.js";
import { drainAuthSecurity } from "./modules/auth/auth-security.service.js";
import { ensureFileIndexes } from "./modules/files/files.model.js";
import { startFileCleanup } from "./modules/files/files.service.js";
import { cleanExports, drainFileExports } from "./modules/files/files.export.js";
import { TaskNoticeModel } from "./modules/tasks/task-notifications.js";
import { closeTaskNotificationStreams } from "./modules/tasks/task-notification-events.js";
import {
  PayrollModel,
  PayrollDeliveryModel,
} from "./modules/payroll/payroll.model.js";
import { AgentPhotoAsset } from "./modules/agents/agent-photo.js";
import { startAgentPhotoCleanup } from "./modules/agents/agent-photo.js";
import type { Server } from "node:http";
import { app } from "./app.js";
import { connectDatabase, disconnectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { ensureTrainingIndexes } from "./modules/trainings/training.bootstrap.js";
import { startSettingsLogoCleanupWorker } from "./modules/settings/settings-logo.storage.js";
import { ensureRecruitmentIndexes } from "./modules/recruitment/recruitment.bootstrap.js";
import { ensureBackupIndexes } from "./modules/backups/backup.model.js";
import { drainBackupOperations } from "./modules/backups/backup.service.js";
import { startAutomaticBackupScheduler } from "./modules/backups/backup.scheduler.js";
import { startPerformanceMonitoring } from "./core/performance-metrics.js";
import { ensureSaasIndexes } from "./modules/saas/saas.models.js";
import { ensurePlatformSettingsIndexes } from "./modules/saas/saas-platform-settings.model.js";
import { ensureComplianceIndexes } from "./modules/saas/saas-compliance.model.js";
import { StorageQuotaModel } from "./modules/saas/saas-storage-quota.js";
import { ensureStorageExtensionIndexes } from "./modules/saas/saas-storage-extensions.model.js";
import { StorageVaultModel } from "./modules/saas/saas-storage-vault.service.js";
import { ensureSaasContractIndexes } from "./modules/saas/saas-contracts.model.js";
import { ensureSaasContractFollowupIndexes } from "./modules/saas/saas-contract-renewals.model.js";
import { ensureSaasCrmIndexes } from "./modules/saas/saas-crm.models.js";
import { ensureSaasAlertIndexes } from "./modules/saas/saas-alerts.models.js";
import { ensureSaasCostIndexes } from "./modules/saas/saas-finance-costs.js";
import { ensureSaasStrategyIndexes } from "./modules/saas/saas-strategy.settings.js";
import { ensureSaasSupervisionIndexes } from "./modules/saas/saas-supervision.model.js";
import { ensureSaasMaintenanceIndexes } from "./modules/saas/saas-maintenance.model.js";
import { observeSupervision, drainSupervision } from "./modules/saas/saas-supervision.service.js";
import { initializeSaasOwner } from "./modules/saas/saas-owner-bootstrap.js";
import { initializeSaasCatalog } from "./modules/saas/saas-catalog-bootstrap.js";
import { TenantModel } from "./modules/tenants/tenant.model.js";
import { UserModel } from "./modules/users/user.model.js";
import { TenantRegistrationAuditModel } from "./modules/tenants/tenant-registration.model.js";


let stopFiles: (() => Promise<void>) | undefined;
let exportCleanupTimer: ReturnType<typeof setInterval> | undefined;
let exportCleanup: Promise<void> | undefined;
let stopPhotoCleanup: (() => void) | undefined;
let stopLogoCleanup: (() => Promise<void>) | undefined;
let stopAutomaticBackups: (() => Promise<void>) | undefined;
let httpServer: Server | undefined;
let stopPerformanceMonitoring: (() => void) | undefined;

async function bootstrap(): Promise<void> {
  console.log("🚀 Initialisation de  API...");
  console.log(`🌐 Environnement : ${env.nodeEnv}`);

  await connectDatabase();
  // The public registration transaction requires its collections and unique constraints to exist.
  await Promise.all([TenantModel.createIndexes(), UserModel.createIndexes(), TenantRegistrationAuditModel.createIndexes()]);
  await ensureBackupIndexes();
  await ensureSaasIndexes();
  await ensurePlatformSettingsIndexes();
  await ensureComplianceIndexes();
  await StorageQuotaModel.createIndexes();
  await ensureStorageExtensionIndexes();
  await StorageVaultModel.createIndexes();
  await ensureSaasContractIndexes();
  await ensureSaasContractFollowupIndexes();
  await ensureSaasCostIndexes();
  await ensureSaasStrategyIndexes();
  await ensureSaasSupervisionIndexes();
  await ensureSaasMaintenanceIndexes();
  await ensureSaasCrmIndexes();
  await ensureSaasAlertIndexes();
  await initializeSaasOwner();
  await initializeSaasCatalog();
  await ensureFileIndexes();
  await SecurityAuditModel.createIndexes();
  await Promise.all([AuthSessionModel.createIndexes(), AuthSecurityEventModel.createIndexes()]);
  stopFiles = startFileCleanup();
  await cleanExports();
  exportCleanupTimer = setInterval(() => { if (!exportCleanup) exportCleanup = cleanExports().catch(() => {}).finally(() => { exportCleanup = undefined; }); }, 60000);
  exportCleanupTimer.unref();
  await ensureRecruitmentIndexes();
  await ensureTrainingIndexes();
  await TaskNoticeModel.createIndexes();
  await ensureWorkspaceNoticeIndexes();
  // Ensure uniqueness before accepting concurrent payroll writes.
  await PayrollModel.createIndexes();
  await PayrollDeliveryModel.createIndexes();
  await AgentPhotoAsset.createIndexes();
  stopPhotoCleanup = startAgentPhotoCleanup();
  stopLogoCleanup = startSettingsLogoCleanupWorker();
//await drainBackupOperations(); disconnectDatabase
  httpServer = app.listen(env.port, () => {
    stopPerformanceMonitoring = startPerformanceMonitoring(observeSupervision);
    stopAutomaticBackups = startAutomaticBackupScheduler();
    console.log(`✅ API disponible sur http://localhost:${env.port}`);
  });
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} reçu. Arrêt sécurisé du serveur...`);
  try {
    const automaticBackups = stopAutomaticBackups?.();
    closeTaskNotificationStreams();
    stopPerformanceMonitoring?.();
    if (httpServer)
      await new Promise<void>((resolve, reject) =>
        httpServer!.close((error) => (error ? reject(error) : resolve())),
      );
    stopPhotoCleanup?.();
    await stopLogoCleanup?.();
    await automaticBackups;
    await drainBackupOperations();
    await stopFiles?.();
    if (exportCleanupTimer) clearInterval(exportCleanupTimer);
    await exportCleanup;
    await drainFileExports();
    await drainSecurityAudit();
    await drainAuthSecurity();
    await drainSupervision();
    await drainWorkspaceNotices();
    await disconnectDatabase();
    console.log("Serveur HTTP arrêté.");
    process.exit(0);
  } catch (error) {
    console.error("Erreur lors de l’arrêt :", error);
    process.exit(1);
  }
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

bootstrap().catch((error: unknown) => {
  console.error("❌ Impossible de démarrer le serveur :", error);
  process.exit(1);
});
