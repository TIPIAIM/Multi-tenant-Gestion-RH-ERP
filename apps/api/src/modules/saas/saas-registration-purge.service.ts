import mongoose, { Types, type ClientSession } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasEventModel } from "./saas.models.js";

// Explicit allowlist. New tenant-scoped models are protection checks, never
// added automatically to the destructive operation.
const removable = new Set([
  "User", "AuthSession", "TenantRegistrationAudit", "AuthSecurityEvent", "SecurityAuditEvent",
  "SaasEvent", "SaasBilling", "SaasComplianceEvidence", "SaasCompliancePreference",
  "TenantSettings", "WorkspaceNoticeRead", "WorkspaceNoticeItemRead", "SaasPaymentSimulation",
]);
const protection = (message: string) => new AppError(message, 409, "SAAS_REGISTRATION_PURGE_PROTECTED");
const unavailable = () => new AppError("Impossible de vérifier toutes les données de cette inscription. Aucune suppression définitive n'a été effectuée.", 503, "SAAS_REGISTRATION_PURGE_UNAVAILABLE");

export const registrationPurgeIO = {
  collection(name: string) {
    const db = mongoose.connection.db;
    if (!db) throw unavailable();
    return db.collection<{ _id: Types.ObjectId | string; [key: string]: any }>(name);
  },
  models() { return Object.values(mongoose.models); },
};

/** Verify every registered tenant-scoped collection before deleting only
 * known registration records. GridFS/Cloudinary-bearing records and business
 * models block the operation; this is not a general-purpose tenant cascade. */
export async function purgeArchivedRegistrationData(value: string, session: ClientSession) {
  const tenantId = new Types.ObjectId(value);
  const scope = { tenantId: { $in: [tenantId, value] } };
  const models = new Map(registrationPurgeIO.models().map(model => [model.modelName, model]));
  const collection = (model: string) => {
    const registered = models.get(model);
    if (!registered) throw unavailable();
    return registrationPurgeIO.collection(registered.collection.name);
  };
  const opts = { session, projection: { _id: 1 }, maxTimeMS: 5000 };

  // Cancelled, unreported invoices are registration artefacts; any financial
  // evidence, commercial entitlement or historical payment confirmation is not.
  if (await collection("SaasBilling").findOne({ ...scope, $or: [
    { status: { $ne: "CANCELLED" } }, { open: { $ne: false } },
    { paidAt: { $ne: null } }, { declaredAt: { $ne: null } }, { paymentKey: { $ne: null } },
    { paymentReference: { $ne: null } }, { paymentPayerPhone: { $ne: null } },
  ] }, opts)) throw protection("Une facture ou une preuve de règlement doit être conservée. Suppression définitive refusée.");
  if (await collection("SaasEvent").findOne({ ...scope, action: { $in: ["PAYMENT_CONFIRMED", "PAYMENT_DECLARED", "PAYMENT_TEST_VOIDED", "LICENSE_TRIAL", "VIP_GRANT", "STORAGE_EXTENSION_PAYMENT_CONFIRMED", "STORAGE_EXTENSION_GRANTED"] } }, opts))
    throw protection("Un historique de paiement, d'essai ou d'attribution commerciale existe. Suppression définitive refusée.");
  if (await collection("TenantSettings").findOne({ ...scope, $or: [
    { activeVersion: { $ne: 1 } }, { editRevision: { $ne: 0 } }, { draft: { $ne: null } },
    { "active.branding.logoUrl": { $exists: true, $nin: [null, ""] } },
  ] }, opts)) throw protection("Une configuration personnalisée ou un logo existe. Suppression définitive refusée.");

  const scoped = [...models.values()].filter(model => model.schema.path("tenantId"));
  if (scoped.length > 120) throw unavailable();
  for (const model of scoped) {
    if (removable.has(model.modelName)) continue;
    if (await registrationPurgeIO.collection(model.collection.name).findOne(scope, opts))
      throw protection("Des données métier, de support, de confidentialité, de stockage ou de sauvegarde sont liées à cette inscription. Elles doivent être traitées avant tout effacement.");
  }
  for (const bucket of ["rhBackupFiles", "rhFileExports"]) {
    if (await registrationPurgeIO.collection(`${bucket}.files`).findOne({ "metadata.tenantId": scope.tenantId }, opts))
      throw protection("Un fichier ou une sauvegarde existe pour cette inscription. Suppression définitive refusée.");
  }
  // A storage/backup lease may represent an upload or restore not yet reflected
  // in the usual collections. Refuse rather than orphaning external files.
  if (await collection("SaasStorageAdmissionLease").findOne({ _id: value }, opts) ||
      await collection("BackupLease").findOne({ $or: [{ _id: value }, { _id: "saas-file-vault-global", expiresAt: { $gt: new Date() } }] }, opts))
    throw protection("Une opération de stockage ou de sauvegarde a été enregistrée. Suppression définitive refusée.");

  let deletedRecords = 0;
  for (const model of scoped) {
    if (!removable.has(model.modelName)) continue;
    const result = await registrationPurgeIO.collection(model.collection.name).deleteMany(scope, { session });
    deletedRecords += result.deletedCount;
  }
  // These two registration-adjacent collections use differently named keys.
  deletedRecords += (await collection("SaasStorageQuota").deleteMany({ scope: "TENANT", targetId: tenantId }, { session })).deletedCount;
  deletedRecords += (await collection("SaasAlertReceipt").deleteMany({ recipientTenantId: tenantId }, { session })).deletedCount;

  // Remove identifying rows from the shared resource snapshot, never other companies.
  const snapshots = collection("SaasResourceUsageSnapshot");
  const saved = await snapshots.findOne({ _id: "latest-v1", "snapshot.tenants.id": value }, { session });
  if (saved?.snapshot) {
    const snapshot = saved.snapshot;
    if (!Array.isArray(snapshot.tenants)) throw unavailable();
    snapshot.tenants = snapshot.tenants.filter((row: { id: string }) => row.id !== value);
    for (const kind of ["mongo", "cloud"]) {
      const source = snapshot[kind]?.snapshot;
      if (source && Array.isArray(source.rows)) source.rows = source.rows.filter((row: [string, unknown]) => row[0] !== value);
    }
    await snapshots.updateOne({ _id: "latest-v1" }, { $set: { snapshot } }, { session });
  }
  const removed = await TenantModel.deleteOne({ _id: tenantId, status: "ARCHIVED", saasRegistrationDeletedAt: { $ne: null }, saasInternal: { $ne: true } }, { session }).exec();
  if (removed.deletedCount !== 1) throw protection("L'inscription a changé. Aucune suppression définitive n'a été effectuée.");
  return deletedRecords + removed.deletedCount;
}

// Keep only a non-identifying administrative trace, not the deleted tenant ID,
// name, slug, email, reason or account credentials.
export async function recordRegistrationPurge(actorUserId: string, deletedRecords: number, session: ClientSession) {
  await SaasEventModel.create([{ actorUserId, action: "REGISTRATION_PURGED", targetId: String(new Types.ObjectId()), details: { deletedRecords } }], { session });
}
