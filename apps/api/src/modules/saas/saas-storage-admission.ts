import mongoose, { Schema, Types } from "mongoose";
import { randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import type { RequestHandler } from "express";
import { getCloudinaryConfig } from "../../config/env.js";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { companyQuotaRows } from "./saas-storage-quota.js";
import { modelInventory } from "./saas-resource-usage.service.js";
import { checkStorageCapacity, cloudFileDemand, storageUnavailable, type StorageDemand } from "./saas-storage-admission.policy.js";

// One durable admission lease per company, shared by all API instances.
// The Cloudinary floor includes reserved uploads until a new inventory can safely
// reconcile them. A failed or interrupted upload may temporarily reserve space.
type Lease = { _id: string; owner: string; expiresAt: Date; cloudBytes?: number; cloudMeasuredAt?: Date; cloudLastWriteAt?: Date; cloudSlug?: string; cloudUnmeteredBytes?: number; cloudUnmeteredAt?: Date };
const schema = new Schema<Lease>({ _id: String, owner: String, expiresAt: Date,
  cloudBytes: Number, cloudMeasuredAt: Date, cloudLastWriteAt: Date, cloudSlug: String,
  cloudUnmeteredBytes: Number, cloudUnmeteredAt: Date }, { versionKey: false });
export const StorageAdmissionLease = mongoose.model("SaasStorageAdmissionLease", schema);
const leaseMs = 15 * 60_000, cloudFreshMs = 60_000, visibilityMs = 120_000;
const busy = () => new AppError("Un autre enregistrement de fichier est en cours pour votre entreprise. Réessayez dans quelques instants.", 429, "STORAGE_UPLOAD_BUSY");

const validBytes = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw storageUnavailable();
  return value;
};

/** Scoped logical BSON consumption, including both GridFS buckets. */
export async function measureTenantMongoBytes(id: string) {
  const db = mongoose.connection.db;
  if (!db) throw storageUnavailable();
  const owners = [new Types.ObjectId(id), id];
  const deadline = Date.now() + 45_000;
  const sources = modelInventory().filter(source => source.owner && !source.chunks);
  if (sources.length > 100) throw storageUnavailable();
  let total = 0;
  for (let i = 0; i < sources.length; i += 6) {
    if (Date.now() >= deadline) throw storageUnavailable();
    const amounts = await Promise.all(sources.slice(i, i + 6).map(async source => {
      const match = { [source.owner!.slice(1)]: { $in: owners } };
      const stages: Record<string, unknown>[] = [{ $match: match }];
      if (source.gridfs) {
        // Sum chunks on the server; never transfer attachment contents or
        // materialize an entire GridFS file in a single BSON document.
        stages.push({ $project: { fileBytes: { $bsonSize: "$$ROOT" } } },
          { $lookup: { from: source.collection.replace(/\.files$/, ".chunks"), localField: "_id", foreignField: "files_id",
            pipeline: [{ $group: { _id: null, bytes: { $sum: { $bsonSize: "$$ROOT" } } } }], as: "chunkTotals" } },
          { $group: { _id: null, bytes: { $sum: { $add: ["$fileBytes", { $ifNull: [{ $arrayElemAt: ["$chunkTotals.bytes", 0] }, 0] }] } } } });
      } else stages.push({ $group: { _id: null, bytes: { $sum: { $bsonSize: "$$ROOT" } } } });
      const [result] = await db.collection(source.collection).aggregate<{ bytes: number }>(stages, {
        maxTimeMS: Math.min(8000, Math.max(1, deadline - Date.now())), allowDiskUse: false,
      }).toArray();
      return validBytes(result?.bytes ?? 0);
    }));
    total = validBytes(total + amounts.reduce((a, b) => a + b, 0));
  }
  return total;
}

/** Read only the relevant company's Cloudinary namespaces and original bytes. */
export async function measureTenantCloudBytes(id: string, slug: string) {
  const c = getCloudinaryConfig();
  const credentials = { cloud_name: c.cloudName, api_key: c.apiKey, api_secret: c.apiSecret };
  const scopes = [`fades-rh/${slug}/`, `rh-platform/tenants/${id}/`].flatMap(prefix => [
    { prefix, resource_type: "raw", type: "private" },
    { prefix, resource_type: "image", type: "private" },
    { prefix, resource_type: "image", type: "authenticated" },
    { prefix, resource_type: "image", type: "upload" },
  ]);
  const deadline = Date.now() + 45_000;
  let pages = 0;
  const totals = await Promise.all(scopes.map(async scope => {
    let cursor: string | undefined, bytes = 0;
    const cursors = new Set<string>(), seen = new Set<string>();
    do {
      if (++pages > 60 || Date.now() >= deadline) throw storageUnavailable();
      const page = await cloudinary.api.resources({ ...credentials, ...scope, max_results: 500, fields: "public_id,bytes",
        ...(cursor ? { next_cursor: cursor } : {}), timeout: Math.min(8000, Math.max(1, deadline - Date.now())) });
      if (!Array.isArray(page.resources) || page.resources.length > 500) throw storageUnavailable();
      for (const asset of page.resources) {
        if (typeof asset.public_id !== "string" || !asset.public_id.startsWith(scope.prefix)) throw storageUnavailable();
        if (!seen.has(asset.public_id)) { seen.add(asset.public_id); bytes = validBytes(bytes + validBytes(asset.bytes)); }
      }
      cursor = page.next_cursor ?? undefined;
      if (cursor !== undefined) {
        if (typeof cursor !== "string" || !cursor || cursor.length > 4096 || cursors.has(cursor)) throw storageUnavailable();
        cursors.add(cursor);
      }
    } while (cursor);
    return bytes;
  }));
  return validBytes(totals.reduce((a, b) => a + b, 0));
}

type Quota = { mongoMiB: number | null; cloudMiB: number | null };
// Cloud writes retain a lightweight lease even when the cap is disabled:
// otherwise reactivating the cap could reuse an obsolete inventory or overlook
// an ongoing upload started while the cloud capacity was unlimited.
const requiresLease = (quota: Quota | undefined, demand: StorageDemand) =>
  !!quota && (demand.cloudBytes > 0 || (demand.mongoBytes > 0 && quota.mongoMiB !== null));
async function quotaFor(id: string): Promise<Quota | undefined> { return (await companyQuotaRows([id])).get(id)?.effective; }
// Keep provider/DB reads individually mockable without using production services.
export const storageAdmissionIO = { quotaFor, measureTenantMongoBytes, measureTenantCloudBytes };

/**
 * Guard an entire storage operation, before any content or upload metadata is
 * written. Text-only and unlimited Mongo-only operations remain unaffected;
 * unlimited Cloudinary uploads use a lease but do not require an inventory.
 */
export async function withStorageAdmission<T>(tenantId: string | Types.ObjectId, demand: StorageDemand, operation: () => Promise<T>): Promise<T> {
  validBytes(demand.mongoBytes); validBytes(demand.cloudBytes);
  if (!demand.mongoBytes && !demand.cloudBytes) return operation();
  const id = String(tenantId).toLowerCase();
  let quota: Quota | undefined;
  try { quota = await storageAdmissionIO.quotaFor(id); } catch { throw storageUnavailable(); }
  if (!requiresLease(quota, demand)) return operation();
  const owner = randomUUID(), filter = { _id: id, owner };
  let lease: Lease | null;
  try {
    lease = await StorageAdmissionLease.findOneAndUpdate({ _id: id, expiresAt: { $lte: new Date() } },
      { $set: { owner, expiresAt: new Date(Date.now() + leaseMs) } }, { upsert: true, returnDocument: "after" }).lean().exec();
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw busy();
    throw storageUnavailable();
  }
  if (!lease) throw busy();
  let cloudReserved = false, unmeteredReserved = false;
  const heartbeat = setInterval(() => { void StorageAdmissionLease.updateOne(filter, { $set: { expiresAt: new Date(Date.now() + leaseMs) } }).exec().catch(() => {}); }, 30_000);
  heartbeat.unref();
  try {
    try {
      // Re-read limits under the lease: pending/expired extensions never count.
      quota = await storageAdmissionIO.quotaFor(id);
      if (quota && demand.mongoBytes && quota.mongoMiB !== null)
        checkStorageCapacity("MONGODB", quota.mongoMiB, await storageAdmissionIO.measureTenantMongoBytes(id), demand.mongoBytes);
      if (quota && demand.cloudBytes && quota.cloudMiB === null) {
        // No provider calls or commercial limit while unlimited. Preserve a
        // conservative record of recently sent bytes in case the owner enables
        // the quota before Cloudinary's listing has caught up.
        const recent = !!lease.cloudUnmeteredAt && Date.now() - +lease.cloudUnmeteredAt < visibilityMs;
        const pending = recent ? validBytes(lease.cloudUnmeteredBytes ?? 0) : 0;
        const marked = await StorageAdmissionLease.updateOne(filter, { $set: {
          cloudUnmeteredBytes: validBytes(pending + demand.cloudBytes), cloudUnmeteredAt: new Date(), cloudMeasuredAt: new Date(0),
        } }).exec();
        if (marked.matchedCount !== 1) throw busy();
        unmeteredReserved = true;
      }
      if (quota && demand.cloudBytes && quota.cloudMiB !== null) {
        const tenant = await TenantModel.findById(id).select("slug").lean().exec();
        if (!tenant) throw storageUnavailable();
        const now = Date.now();
        const cached = lease.cloudSlug === tenant.slug && typeof lease.cloudBytes === "number" &&
          !!lease.cloudMeasuredAt && now - +lease.cloudMeasuredAt < cloudFreshMs;
        const recentWrite = !!lease.cloudLastWriteAt && now - +lease.cloudLastWriteAt < visibilityMs;
        const recentUnmetered = !!lease.cloudUnmeteredAt && now - +lease.cloudUnmeteredAt < visibilityMs;
        let measuredAt = lease.cloudMeasuredAt, used = cached ? validBytes(lease.cloudBytes) : 0;
        // Refresh at the boundary after a quiet period, so deletions release space.
        if (!cached || recentUnmetered || (!recentWrite && now - +(lease.cloudMeasuredAt ?? 0) >= 15_000 && used + demand.cloudBytes > quota.cloudMiB * 1024 ** 2)) {
          used = await storageAdmissionIO.measureTenantCloudBytes(id, tenant.slug);
          if (recentWrite && lease.cloudSlug === tenant.slug) used = Math.max(used, validBytes(lease.cloudBytes ?? 0));
          if (recentUnmetered) used = validBytes(used + validBytes(lease.cloudUnmeteredBytes ?? 0));
          measuredAt = new Date();
          const refreshed = await StorageAdmissionLease.updateOne(filter, { $set: {
            cloudBytes: used, cloudSlug: tenant.slug, cloudMeasuredAt: measuredAt,
            cloudUnmeteredAt: new Date(0), cloudUnmeteredBytes: 0,
            ...(recentUnmetered ? { cloudLastWriteAt: new Date(Math.max(+(lease.cloudLastWriteAt ?? 0), +lease.cloudUnmeteredAt!)) } : {}),
          } }).exec();
          if (refreshed.matchedCount !== 1) throw busy();
        }
        checkStorageCapacity("CLOUDINARY", quota.cloudMiB, used, demand.cloudBytes);
        // Persist reservation BEFORE sending data to Cloudinary, even if the
        // process subsequently crashes or the provider's listing is delayed.
        const reserved = await StorageAdmissionLease.updateOne(filter, { $set: { cloudBytes: validBytes(used + demand.cloudBytes),
          cloudSlug: tenant.slug, cloudMeasuredAt: measuredAt, cloudLastWriteAt: new Date() } }).exec();
        if (reserved.matchedCount !== 1) throw busy();
        cloudReserved = true;
      }
      const fenced = await StorageAdmissionLease.updateOne(filter, { $set: { expiresAt: new Date(Date.now() + leaseMs) } }).exec();
      if (fenced.matchedCount !== 1) throw busy();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw storageUnavailable();
    }
    return await operation();
  } finally {
    clearInterval(heartbeat);
    // Extend the visibility window through the actual end of upload. Do not
    // release on client disconnect while a provider write is still in flight.
    await StorageAdmissionLease.updateOne(filter, { $set: { owner: "", expiresAt: new Date(0),
      ...(cloudReserved ? { cloudLastWriteAt: new Date() } : {}),
      ...(unmeteredReserved ? { cloudUnmeteredAt: new Date() } : {}) } }).exec().catch(() => {});
  }
}

/** Wrap existing awaited controllers, after multer but before persistence. */
export function guardCloudUpload(handler: RequestHandler, minimumImageBytes = 0): RequestHandler {
  return async (req, res, next) => {
    try {
      const files = [...(req.file ? [req.file] : []), ...(Array.isArray(req.files) ? req.files : Object.values(req.files ?? {}).flat())];
      if (!files.length) return await handler(req, res, next);
      if (!req.tenant) throw new AppError("Authentification requise.", 401, "AUTH_REQUIRED");
      const demand = cloudFileDemand(files.map(file => file.buffer.length), minimumImageBytes, Buffer.byteLength(JSON.stringify(req.body ?? {})));
      await withStorageAdmission(req.tenant._id, demand, async () => { await handler(req, res, next); });
    } catch (error) { next(error); }
  };
}
