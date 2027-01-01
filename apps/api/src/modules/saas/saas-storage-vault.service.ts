import mongoose, { Schema, Types } from "mongoose";
import { Readable } from "node:stream";
import { AppError } from "../../core/errors/app-error.js";
import { withStorageAdmission } from "./saas-storage-admission.js";
import { cloudFileDemand, databaseFileDemand } from "./saas-storage-admission.policy.js";
import { encryptionKey } from "../backups/backup.crypto.js";
import { BackupArchive, BackupLease } from "../backups/backup.model.js";
import { safeName } from "../files/files.rules.js";
import { SaasSupportAttachmentModel } from "./saas-crm.models.js";
import { SaasEventModel } from "./saas.models.js";
import { assertRemovable, contentHash, fileRevision, mongoFileKey, mongoRevision, sameAsset, sealPiece, unsealPiece, VAULT_MAX_ASSETS, VAULT_MAX_FILE_BYTES, VAULT_MAX_TOTAL_BYTES,
  type CloudAsset, type filesQuery } from "./saas-storage-vault.policy.js";
import { deleteCloudAsset, openCloudAsset, readCurrentAsset, tenantCloudInventory, uploadCloudAsset, type CompanyStorageScope } from "./saas-storage-provider.js";
import type { z } from "zod";

type State = "ACTIVE" | "ARCHIVED" | "TRASHED";
type Vault = { tenantId: Types.ObjectId; key: string; asset: CloudAsset; state: State; fileId?: Types.ObjectId; copyBytes?: number; hash?: string; copiedAt?: Date; updatedAt: Date; actorId: Types.ObjectId; revision: number };
const vaultSchema = new Schema<Vault>({ tenantId: { type: Schema.Types.ObjectId, required: true }, key: { type: String, required: true }, asset: { type: Schema.Types.Mixed, required: true },
  state: { type: String, required: true, enum: ["ACTIVE", "ARCHIVED", "TRASHED"] }, fileId: Schema.Types.ObjectId, copyBytes: Number, hash: String, copiedAt: Date,
  actorId: { type: Schema.Types.ObjectId, required: true }, revision: { type: Number, required: true, default: 0 } }, { timestamps: true, versionKey: false });
vaultSchema.index({ tenantId: 1, key: 1 }, { unique: true });
export const StorageVaultModel = mongoose.model("SaasStorageVault", vaultSchema);
const missing = () => new AppError("Pièce introuvable dans cette entreprise.", 404, "VAULT_NOT_FOUND");
const conflict = () => new AppError("La pièce a changé depuis son relevé. Actualisez l'inventaire.", 409, "VAULT_CHANGED");
const unavailable = () => new AppError("Le stockage ou la sauvegarde est indisponible.", 503, "VAULT_UNAVAILABLE");
const secret = () => { try { return encryptionKey(); } catch { throw new AppError("Configurez RH_BACKUP_ENCRYPTION_KEY avant de sauvegarder ou restaurer une pièce.", 503, "VAULT_ENCRYPTION_REQUIRED"); } };
const bucket = () => { if (!mongoose.connection.db) throw unavailable(); return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: "rhBackupFiles" }); };
export const storageVaultIO = { bucket, list: tenantCloudInventory, current: readCurrentAsset, open: openCloudAsset, remove: deleteCloudAsset, upload: uploadCloudAsset, referenced: stillReferenced };
type Scope = CompanyStorageScope;
const tenantFilter = (tenant: Scope) => ({ tenantId: new Types.ObjectId(tenant.id) });
let mutationBusy = false, downloads = 0;

async function event(tenant: Scope, actor: string, action: string, key: string, reason?: string) {
  await SaasEventModel.create({ tenantId: tenant.id, actorUserId: actor, action: `STORAGE_FILE_${action}`, targetId: key, details: reason ? { reason } : {} });
}

type PublicFile = { key: string; version: string; copyVersion?: string; name: string; category: string; bytes: number; createdAt: string; source: "CLOUD" | "SUPPORT" | "BACKUP"; state: State; present: boolean | null; backedUp: boolean; copyBytes: number; canBackup: boolean; canDelete: boolean; canRestore: boolean; canArchive: boolean };
function categoryOf(asset: CloudAsset) {
  const parts = asset.publicId.split("/"), module = parts[0] === "fades-rh" ? parts[2] : parts[3];
  return ({ agents: asset.resourceType === "image" ? "Photos d’agents" : "Documents agents", "piece-transfers": "Communication", logos: "Identité visuelle", "document-marks": "Signatures et cachets", "employment-documents": "Documents RH", tasks: "Tâches", roadmaps: "Feuilles de route" } as Record<string,string>)[module ?? ""] ?? "Autre pièce";
}
const cloudRow = (asset: CloudAsset, row: Vault | undefined, present: boolean | null): PublicFile => ({ key: asset.key, version: fileRevision(asset), ...(row?.fileId ? { copyVersion: fileRevision(row.asset) } : {}), name: asset.name, category: categoryOf(asset), bytes: asset.bytes, createdAt: asset.createdAt, source: "CLOUD", state: row?.state ?? "ACTIVE",
  present, backedUp: !!row?.fileId, copyBytes: row?.copyBytes ?? 0, canBackup: present === true && asset.bytes > 0 && asset.bytes <= VAULT_MAX_FILE_BYTES && !row?.fileId,
  canDelete: present === true && recognizedPath(asset) && row?.state === "ARCHIVED" && !!row.fileId,
  canRestore: !!row && ((present === true && row.state !== "ACTIVE") || (present !== true && !!row.fileId)), canArchive: present === true && (!row || row.state === "ACTIVE") });

async function mongoPieces(tenant: Scope, source: "SUPPORT" | "BACKUP") {
  if (source === "SUPPORT") return (await SaasSupportAttachmentModel.find(tenantFilter(tenant)).select("_id name size createdAt").sort({ createdAt: -1 }).limit(VAULT_MAX_ASSETS + 1).lean().exec())
    .map(row => ({ id: row._id, name: safeName(row.name), bytes: row.size, createdAt: row.createdAt.toISOString() }));
  return (await BackupArchive.find(tenantFilter(tenant)).select("_id label bytes createdAt").sort({ createdAt: -1 }).limit(VAULT_MAX_ASSETS + 1).lean().exec())
    .map(row => ({ id: row._id, name: safeName((row.label || "Sauvegarde ERP") + ".rhbackup"), bytes: row.bytes, createdAt: row.createdAt.toISOString() }));
}
export async function listCompanyFiles(tenant: Scope, query: z.infer<typeof filesQuery>, actor: string) {
  const rows: PublicFile[] = []; let cloudComplete: boolean | null = null, cloudAt: string | null = null;
  if (query.source === "ALL" || query.source === "CLOUD") {
    const saved = await StorageVaultModel.find(tenantFilter(tenant)).limit(VAULT_MAX_ASSETS + 1).lean().exec();
    if (saved.length > VAULT_MAX_ASSETS) throw new AppError("Registre d'archives trop volumineux.", 413, "VAULT_SCAN_LIMIT");
    const byKey = new Map(saved.map(row => [row.key, row]));
    const inventory = await storageVaultIO.list(tenant).catch(() => null);
    cloudComplete = !!inventory; cloudAt = inventory?.at ?? null;
    const found = new Set<string>();
    for (const asset of inventory?.rows ?? []) { found.add(asset.key); rows.push(cloudRow(asset, byKey.get(asset.key), true)); }
    for (const row of saved) if (!found.has(row.key)) rows.push(cloudRow(row.asset, row, inventory ? false : null));
  }
  for (const source of ["SUPPORT", "BACKUP"] as const) if (query.source === "ALL" || query.source === source) {
    const pieces = await mongoPieces(tenant, source);
    if (pieces.length > VAULT_MAX_ASSETS) throw new AppError("Registre de pièces trop volumineux.", 413, "VAULT_SCAN_LIMIT");
    for (const item of pieces) { const key = mongoFileKey(source, String(item.id)); rows.push({ key, version: mongoRevision(key, item.bytes, item.createdAt), name: item.name, category: source === "SUPPORT" ? "Assistance" : "Sauvegardes ERP", bytes: item.bytes, createdAt: item.createdAt, source, state: "ACTIVE", present: true,
      backedUp: false, copyBytes: 0, canBackup: false, canDelete: false, canRestore: false, canArchive: false });
    }
  }
  // Access to the inventory itself is audited; no filenames, paths or URLs enter the journal.
  if (query.page === 1 && !query.q) await event(tenant, actor, "LISTED", tenant.id);
  const term = query.q.toLocaleLowerCase("fr"), filtered = rows.filter(row => (query.state === "ALL" || row.state === query.state) && `${row.name} ${row.category}`.toLocaleLowerCase("fr").includes(term))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.key.localeCompare(b.key));
  const limit = 20;
  let encryptionConfigured = false; try { secret(); encryptionConfigured = true; } catch { /* show configuration state */ }
  return { company: { id: tenant.id, name: tenant.name }, cloudComplete, cloudAt, limit, page: query.page, total: filtered.length, items: filtered.slice((query.page - 1) * limit, query.page * limit),
    encryptionConfigured, maxFileBytes: VAULT_MAX_FILE_BYTES, counts: { cloud: rows.filter(r => r.source === "CLOUD").length, support: rows.filter(r => r.source === "SUPPORT").length, backups: rows.filter(r => r.source === "BACKUP").length, archived: rows.filter(r => r.state === "ARCHIVED").length, trashed: rows.filter(r => r.state === "TRASHED").length } };
}

async function resolveCloud(tenant: Scope, key: string, requireOriginal = true, allowChanged = false) {
  const row = await StorageVaultModel.findOne({ ...tenantFilter(tenant), key }).lean().exec();
  let asset = row?.asset;
  if (!asset) asset = (await storageVaultIO.list(tenant)).rows.find(a => a.key === key);
  if (!asset) throw missing();
  const original = await storageVaultIO.current(asset, tenant);
  if (requireOriginal && !original) throw missing();
  if (row && original && !sameAsset(row.asset, original) && !allowChanged) throw conflict();
  if (!row && original && !sameAsset(asset, original)) throw conflict();
  return { row, asset: original ?? asset, original };
}
async function collect(stream: Readable, max = VAULT_MAX_FILE_BYTES) {
  const chunks: Buffer[] = []; let size = 0;
  const timer = setTimeout(() => stream.destroy(unavailable()), 45_000); timer.unref();
  try { for await (const chunk of stream) { const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += value.length; if (size > max) throw new AppError("Cette pièce dépasse la capacité de sauvegarde.", 413, "VAULT_SIZE"); chunks.push(value); } return Buffer.concat(chunks); }
  finally { clearTimeout(timer); stream.destroy(); }
}
async function readBackup(tenant: Scope, row: Vault) {
  if (!row.fileId || !row.hash) throw new AppError("Aucune copie vérifiée n'est disponible.", 409, "VAULT_BACKUP_REQUIRED");
  const store = storageVaultIO.bucket();
  if (!await store.find({ _id: row.fileId, "metadata.tenantId": tenant.id, "metadata.vaultKey": row.key }).hasNext()) throw unavailable();
  try { const encrypted = await collect(store.openDownloadStream(row.fileId), VAULT_MAX_FILE_BYTES + 128);
    const data = unsealPiece(encrypted, tenant.id, row.key, secret()); if (contentHash(data) !== row.hash || data.length !== row.asset.bytes) throw unavailable(); return data;
  } catch (error) { if (error instanceof AppError) throw error; throw unavailable(); }
}
async function saveRow(tenant: Scope, asset: CloudAsset, actor: string, current: (Vault & { _id?: Types.ObjectId }) | null, fields: Partial<Vault>) {
  const filter = { ...tenantFilter(tenant), key: asset.key, ...(current ? { revision: current.revision } : { revision: { $exists: false } }) };
  const row = await StorageVaultModel.findOneAndUpdate(filter, { $set: { asset, actorId: actor, ...fields, revision: (current?.revision ?? 0) + 1 }, $setOnInsert: { tenantId: tenant.id, key: asset.key } },
    { upsert: !current, returnDocument: "after", runValidators: true }).exec(); if (!row) throw conflict(); return row;
}

// Direct references as well as legacy links; check every tenant, not just the selected tenant.
const referencePaths: Record<string, string[]> = {
  AgentDocumentFile: ["storagePublicId"], PieceTransfer: ["storagePublicId"], PieceTransferMessage: ["attachment.storagePublicId", "attachments.storagePublicId", "body"],
  Task: ["kpis.file.storagePublicId", "kpis.file.fileUrl", "description"], Roadmap: ["items.kpiFile.storagePublicId", "items.kpiFile.fileUrl", "items.description", "description"], EmploymentDocument: ["storageId"],
  AgentPhotoAsset: ["publicId"], TenantDocumentMarkAsset: ["publicId"], SettingsLogoAsset: ["publicId", "url"], Agent: ["documents.fileUrl"],
  Tenant: ["branding.logoUrl"], TenantSettings: ["active.branding.logoUrl", "active.branding.printLogoUrl", "active.branding.compactLogoUrl", "active.branding.faviconUrl", "active.branding.loginBackgroundUrl", "active.branding.flagUrl", "active.branding.countryWordmarkUrl", "draft.branding.logoUrl", "draft.branding.printLogoUrl", "draft.branding.compactLogoUrl", "draft.branding.faviconUrl", "draft.branding.loginBackgroundUrl", "draft.branding.flagUrl", "draft.branding.countryWordmarkUrl"],
  Evaluation: ["evidenceLinks.url", "criteria.evidenceLinks.url"], TrainingEnrollment: ["externalCertificateUrl"], RecruitmentApplication: ["cvUrl"], FileDeletion: ["storage.id"],
};
const esc = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function referenceFilter(asset: CloudAsset, fields: string[]) {
  const variants = [...new Set([asset.publicId, encodeURI(asset.publicId), encodeURIComponent(asset.publicId)])];
  return { $or: fields.map(field => ({ [field]: { $regex: variants.map(esc).join("|") } })) };
}
export function recognizedPath(asset: CloudAsset) {
  // Public images/identity marks may be embedded outside the database; don't delete them here.
  if (asset.resourceType !== "raw" || asset.delivery !== "private") return false;
  const segments = asset.publicId.split("/");
  return segments[0] === "fades-rh" ? segments.length >= 5 && ["agents", "piece-transfers"].includes(segments[2]!) : segments[0] === "rh-platform" && segments[1] === "tenants" && segments.length >= 5 && ["employment-documents", "tasks", "roadmaps", "agents"].includes(segments[3]!);
}
async function stillReferenced(asset: CloudAsset) {
  if (!recognizedPath(asset)) return true;
  for (const [model, paths] of Object.entries(referencePaths)) {
    const source = mongoose.models[model];
    if (!source) throw new AppError("Le contrôle de toutes les références n'est pas disponible.", 503, "VAULT_REFERENCE_CHECK");
    if (await source.collection.findOne(referenceFilter(asset, paths), { projection: { _id: 1 }, maxTimeMS: 2000 })) return true;
  }
  return false;
}

export async function changeCompanyFile(tenant: Scope, key: string, actor: string, action: "archive" | "backup" | "delete" | "restore", reason: string, version: string, confirmation?: string) {
  if (mutationBusy) throw new AppError("Une opération de stockage est déjà en cours.", 429, "VAULT_BUSY");
  mutationBusy = true;
  const leaseId = "saas-file-vault-global", owner = new Types.ObjectId().toHexString(); let acquired = false;
  try {
    try { acquired = !!await BackupLease.findOneAndUpdate({ _id: leaseId, expiresAt: { $lte: new Date() } }, { $set: { owner, expiresAt: new Date(Date.now() + 10 * 60_000) }, $inc: { revision: 1 } }, { upsert: true, returnDocument: "after" }).exec(); }
    catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
    if (!acquired) throw new AppError("Une opération de stockage est déjà en cours.", 429, "VAULT_BUSY");
    const { row, asset, original } = await resolveCloud(tenant, key, action !== "restore", action === "restore");
    if (fileRevision(asset) !== version) throw conflict();
    await event(tenant, actor, `${action.toUpperCase()}_REQUESTED`, key, reason);
    if (action === "archive") {
      if (!original) throw missing(); await saveRow(tenant, asset, actor, row, { state: "ARCHIVED" });
    } else if (action === "backup") {
      const encryption = secret();
      if (row?.fileId) { await readBackup(tenant, row); return { message: "La copie existante a été vérifiée." }; }
      if (!original || original.bytes <= 0 || original.bytes > VAULT_MAX_FILE_BYTES) throw new AppError("Sauvegarde limitée à 10 Mio par pièce.", 413, "VAULT_SIZE");
      const totals = await StorageVaultModel.aggregate<{ bytes: number }>([{ $match: { fileId: { $exists: true } } }, { $group: { _id: null, bytes: { $sum: "$copyBytes" } } }]).option({ maxTimeMS: 4000 }).exec();
      if ((totals[0]?.bytes ?? 0) + original.bytes + 128 > VAULT_MAX_TOTAL_BYTES) throw new AppError("Capacité de sauvegarde de pièces atteinte (100 Mio).", 413, "VAULT_CAPACITY");
      const data = await collect(await storageVaultIO.open(original, tenant));
      if (data.length !== original.bytes) throw conflict();
      const latest = await storageVaultIO.current(original, tenant); if (!latest || !sameAsset(original, latest)) throw conflict();
      const hash = contentHash(data), encoded = sealPiece(data, tenant.id, key, encryption);
      await withStorageAdmission(tenant.id, databaseFileDemand([encoded.length]), async () => {
        const fileId = new Types.ObjectId(), store = storageVaultIO.bucket();
        let committed = false;
        try {
          const stream = store.openUploadStreamWithId(fileId, "piece.rharchive", { metadata: { tenantId: tenant.id, vaultKey: key } });
          await new Promise<void>((resolve, reject) => { stream.once("finish", resolve); stream.once("error", reject); stream.end(encoded); });
          const check = await collect(store.openDownloadStream(fileId), VAULT_MAX_FILE_BYTES + 128);
          if (contentHash(unsealPiece(check, tenant.id, key, encryption)) !== hash) throw unavailable();
          await saveRow(tenant, original, actor, row, { state: row?.state ?? "ACTIVE", fileId, copyBytes: encoded.length, hash, copiedAt: new Date() }); committed = true;
        } catch (error) { if (!committed) await store.delete(fileId).catch(() => {}); throw error; }
      });
    } else if (action === "delete") {
      if (!row || !original) throw missing();
      if (!recognizedPath(original)) throw new AppError("Cette pièce doit être administrée par son module d'origine.", 409, "VAULT_PROTECTED");
      assertRemovable({ archived: row.state === "ARCHIVED", copied: !!row.fileId, referenced: false, createdAt: original.createdAt, confirmation });
      const copy = await readBackup(tenant, row);
      const live = await collect(await storageVaultIO.open(original, tenant));
      if (contentHash(copy) !== contentHash(live)) throw conflict();
      assertRemovable({ archived: true, copied: true, referenced: await storageVaultIO.referenced(original), createdAt: original.createdAt, confirmation });
      const latest = await storageVaultIO.current(original, tenant); if (!latest || !sameAsset(original, latest)) throw conflict();
      const lock = await BackupLease.updateOne({ _id: leaseId, owner, expiresAt: { $gt: new Date() } }, { $set: { expiresAt: new Date(Date.now() + 10 * 60_000) } }).exec();
      if (!lock.matchedCount) throw new AppError("Autorisation temporaire expirée.", 409, "VAULT_BUSY");
      await storageVaultIO.remove(latest, tenant);
      await saveRow(tenant, asset, actor, row, { state: "TRASHED" });
    } else {
      if (confirmation !== "RESTAURER" || !row) throw new AppError("Confirmez la restauration.", 422, "VAULT_CONFIRMATION");
      if (original) {
        if (!sameAsset(row.asset, original)) {
          // A provider upload may have succeeded before a prior response was lost. Only adopt an exact copy, never overwrite.
          const expected = await readBackup(tenant, row), present = await collect(await storageVaultIO.open(original, tenant));
          if (contentHash(expected) !== contentHash(present)) throw conflict();
        }
        await saveRow(tenant, original, actor, row, { state: "ACTIVE" });
      }
      else {
          const data = await readBackup(tenant, row);
          await withStorageAdmission(tenant.id, cloudFileDemand([data.length]), async () => {
            const restored = await storageVaultIO.upload(asset, tenant, data);
            const verified = await collect(await storageVaultIO.open(restored, tenant)); if (contentHash(verified) !== row.hash) throw unavailable();
            await saveRow(tenant, restored, actor, row, { state: "ACTIVE" });
          });
      }
    }
    await event(tenant, actor, `${action.toUpperCase()}_COMPLETED`, key);
    return { message: action === "archive" ? "Pièce archivée sans modifier ses références." : action === "backup" ? "Copie chiffrée et vérifiée." : action === "delete" ? "Original supprimé, copie récupérable conservée." : "Pièce restaurée." };
  } finally { if (acquired) await BackupLease.updateOne({ _id: leaseId, owner }, { $set: { expiresAt: new Date(0) } }).exec().catch(() => {}); mutationBusy = false; }
}

export async function downloadCompanyFile(tenant: Scope, key: string, actor: string, reason: string, version: string, copy: boolean) {
  if (downloads >= 2) throw new AppError("Téléchargements en cours, réessayez.", 429, "VAULT_BUSY");
  downloads++; let done = false;
  const release = () => { if (!done) { done = true; downloads--; } };
  try {
    await event(tenant, actor, copy ? "COPY_DOWNLOAD_REQUESTED" : "DOWNLOAD_REQUESTED", key, reason);
    const found = await StorageVaultModel.findOne({ ...tenantFilter(tenant), key }).lean().exec();
    let stream: Readable | undefined, name: string | undefined;
    if (copy) { if (!found) throw missing(); if (fileRevision(found.asset) !== version) throw conflict(); stream = Readable.from(await readBackup(tenant, found)); name = found.asset.name; }
    else {
      for (const source of ["SUPPORT", "BACKUP"] as const) {
        const row = (await mongoPieces(tenant, source)).find(item => mongoFileKey(source, String(item.id)) === key);
        if (!row) continue;
        if (mongoRevision(key, row.bytes, row.createdAt) !== version) throw conflict();
        name = row.name;
        if (source === "SUPPORT") { const attachment = await SaasSupportAttachmentModel.findOne({ ...tenantFilter(tenant), _id: row.id }).select("+content").exec(); if (!attachment) throw missing(); stream = Readable.from(attachment.content); }
        else { const archive = await BackupArchive.findOne({ ...tenantFilter(tenant), _id: row.id }).select("fileId").lean().exec(); if (!archive) throw missing(); const store = storageVaultIO.bucket(); if (!await store.find({ _id: archive.fileId, "metadata.tenantId": tenant.id }).hasNext()) throw missing(); stream = store.openDownloadStream(archive.fileId); }
        break;
      }
      if (!stream) { const { asset } = await resolveCloud(tenant, key); if (fileRevision(asset) !== version) throw conflict(); stream = await storageVaultIO.open(asset, tenant); name = asset.name; }
    }
    stream.once("end", release); stream.once("close", release); stream.once("error", release);
    return { stream, name: safeName(name ?? "document"), release };
  } catch (error) { release(); throw error; }
}
