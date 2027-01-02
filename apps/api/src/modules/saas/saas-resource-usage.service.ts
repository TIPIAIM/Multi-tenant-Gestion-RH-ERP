import mongoose, { Schema } from "mongoose";
import { v2 as cloudinary } from "cloudinary";
import { getCloudinaryConfig } from "../../config/env.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { addCloudAsset, addMongoGroup, addVolume, checkedVolume, emptyCloud, emptyMongo, owningTenant,
  RESOURCE_LIMITS as limits, ResourceLimitError, ResourceNotConfiguredError, ResourceUsageMonitor,
  type CloudUsage, type MongoUsage, type ResourceTenant, type SavedResourceUsage, type Volume } from "./saas-resource-usage.policy.js";

type Database = NonNullable<typeof mongoose.connection.db>;
type Group = { _id: string | null; bytes: number; count: number };
type Source = { collection: string; owner: string | null; backup?: boolean; gridfs?: boolean; chunks?: boolean };
type Stage = Record<string, unknown>;
const blank = (): Volume => ({ bytes: 0, count: 0 });
const oid = /^[a-f\d]{24}$/i;
function within(deadline: number) {
  if (Date.now() >= deadline) throw new ResourceLimitError("Measurement time limit");
}
const ownerKey = (path: string | null) => path === null ? null : { $convert: { input: path, to: "string", onError: null, onNull: null } };

export function modelInventory(): Source[] {
  const registered = new Map<string, Source>();
  for (const model of Object.values(mongoose.models)) {
    const collection = model.collection.name;
    const owner = model.modelName === TenantModel.modelName ? "$_id" : model.schema.path("tenantId") ? "$tenantId" : null;
    if (!registered.has(collection) || owner) registered.set(collection, { collection, owner });
  }
  // GridFS is not a Mongoose model. Attribute its actual BSON to its own file metadata.
  for (const bucket of ["rhBackupFiles", "rhFileExports"]) {
    registered.set(bucket + ".files", { collection: bucket + ".files", owner: "$metadata.tenantId", gridfs: true, backup: bucket === "rhBackupFiles" });
    registered.set(bucket + ".chunks", { collection: bucket + ".chunks", owner: null, gridfs: true, backup: bucket === "rhBackupFiles", chunks: true });
  }
  return [...registered.values()].sort((a, b) => a.collection.localeCompare(b.collection));
}

export function mongoVolumePipeline(source: Source): Stage[] {
  if (source.chunks) return [
    { $group: { _id: "$files_id", bytes: { $sum: { $bsonSize: "$$ROOT" } }, count: { $sum: 1 } } },
    { $lookup: { from: source.collection.replace(/\.chunks$/, ".files"), localField: "_id", foreignField: "_id", as: "owner", pipeline: [{ $project: { _id: 0, "metadata.tenantId": 1 } }] } },
    { $group: { _id: { $convert: { input: { $arrayElemAt: ["$owner.metadata.tenantId", 0] }, to: "string", onError: null, onNull: null } }, bytes: { $sum: "$bytes" }, count: { $sum: "$count" } } },
    { $limit: limits.groups + 1 },
  ];
  return [
    { $group: { _id: ownerKey(source.owner), bytes: { $sum: { $bsonSize: "$$ROOT" } }, count: { $sum: 1 } } },
    { $limit: limits.groups + 1 },
  ];
}

export async function measureMongo(db: Database, tenants: ResourceTenant[]): Promise<MongoUsage> {
  const deadline = Date.now() + limits.sourceMs;
  const rows = new Map(tenants.map(tenant => [tenant.id, emptyMongo()]));
  const total = blank(), unattributed = blank();
  const sources = modelInventory();
  if (sources.length > limits.collections) throw new ResourceLimitError("Too many collections");
  for (const source of sources) {
    within(deadline);
    // Only grouped numeric results leave MongoDB, never the contents of records.
    const groups = await db.collection(source.collection).aggregate<Group>(mongoVolumePipeline(source), {
      maxTimeMS: Math.min(limits.queryMs, Math.max(1, deadline - Date.now())), allowDiskUse: false,
    }).toArray();
    if (groups.length > limits.groups) throw new ResourceLimitError("Too many tenant groups");
    for (const group of groups) {
      const volume = checkedVolume(group.bytes, group.count);
      const target = typeof group._id === "string" && oid.test(group._id) ? rows.get(group._id.toLowerCase()) : undefined;
      addVolume(total, volume.bytes, volume.count);
      if (!target) addVolume(unattributed, volume.bytes, volume.count);
      else addMongoGroup(target, source.collection, volume, source.backup);
    }
  }
  within(deadline);
  // Physical sizes are database-wide and optional (Atlas roles can deny dbStats).
  let physical: MongoUsage["physical"] = null;
  try {
    const stats = await db.command({ dbStats: 1, scale: 1 }, { timeoutMS: Math.min(3000, Math.max(1, deadline - Date.now())) });
    if ([stats.dataSize, stats.storageSize, stats.indexSize].every(v => typeof v === "number" && Number.isSafeInteger(v) && v >= 0)) {
      physical = { dataBytes: stats.dataSize, allocatedBytes: stats.storageSize, indexBytes: stats.indexSize };
    }
  } catch { /* optional only; BSON measurements remain valid */ }
  return { asOf: new Date().toISOString(), rows, total, unattributed, physical };
}

// All current application upload paths use these two namespaces and four delivery pairs.
export const cloudInventoryScopes = ["fades-rh/", "rh-platform/tenants/"].flatMap(prefix => [
  { prefix, resource_type: "raw", type: "private" },
  { prefix, resource_type: "image", type: "private" },
  { prefix, resource_type: "image", type: "authenticated" },
  { prefix, resource_type: "image", type: "upload" },
] as const);

type CloudPage = { resources: { public_id: string; bytes: number }[]; next_cursor?: string | null };
type CloudPageReader = (scope: typeof cloudInventoryScopes[number], cursor: string | undefined, timeout: number) => Promise<CloudPage>;

export async function measureCloudInventory(tenants: ResourceTenant[], readPage: CloudPageReader): Promise<CloudUsage> {
  const deadline = Date.now() + limits.sourceMs;
  const rows = new Map(tenants.map(tenant => [tenant.id, emptyCloud()]));
  const ids = new Set(rows.keys()), slugs = new Map(tenants.map(t => [t.slug, t.id]));
  const total = blank(), unattributed = blank(), seen = new Set<string>();
  let pages = 0;
  for (const scope of cloudInventoryScopes) {
    let cursor: string | undefined;
    const cursors = new Set<string>();
    do {
      within(deadline);
      if (++pages > limits.cloudPages) throw new ResourceLimitError("Cloudinary page limit");
      const page = await readPage(scope, cursor, Math.min(limits.queryMs, Math.max(1, deadline - Date.now())));
      if (!Array.isArray(page.resources) || page.resources.length > limits.cloudPageSize) throw new ResourceLimitError("Invalid Cloudinary page");
      for (const asset of page.resources) {
        if (typeof asset.public_id !== "string" || !asset.public_id.startsWith(scope.prefix) || asset.public_id.length > 1024) throw new Error("Unexpected asset scope");
        const { bytes } = checkedVolume(asset.bytes, 1);
        const key = `${scope.resource_type}/${scope.type}/${asset.public_id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const owner = owningTenant(asset.public_id, ids, slugs), target = owner ? rows.get(owner) : undefined;
        addVolume(total, bytes, 1);
        if (target) addCloudAsset(target, scope.resource_type === "raw", bytes);
        else addVolume(unattributed, bytes, 1);
      }
      cursor = page.next_cursor ?? undefined;
      if (cursor !== undefined) {
        if (typeof cursor !== "string" || !cursor || cursor.length > 4096 || cursors.has(cursor)) throw new Error("Invalid Cloudinary cursor");
        cursors.add(cursor);
      }
    } while (cursor);
  }
  within(deadline);
  return { asOf: new Date().toISOString(), rows, total, unattributed };
}

async function measureCloud(tenants: ResourceTenant[]) {
  let config: ReturnType<typeof getCloudinaryConfig>;
  try { config = getCloudinaryConfig(); } catch { throw new ResourceNotConfiguredError("Cloudinary not configured"); }
  // Pass credentials only to the existing SDK. Do not change the shared upload configuration.
  return measureCloudInventory(tenants, (scope, cursor, timeout) => cloudinary.api.resources({
    cloud_name: config.cloudName, api_key: config.apiKey, api_secret: config.apiSecret,
    ...scope, max_results: limits.cloudPageSize, fields: "public_id,bytes", ...(cursor ? { next_cursor: cursor } : {}), timeout,
  }));
}

const snapshotSchema = new Schema<{ _id: string; snapshot: SavedResourceUsage }>({ _id: String, snapshot: { type: Schema.Types.Mixed, required: true } }, { versionKey: false, bufferCommands: false });
export const ResourceUsageSnapshotModel = mongoose.model("SaasResourceUsageSnapshot", snapshotSchema);
const Snapshot = ResourceUsageSnapshotModel;
const snapshotId = "latest-v1";
async function persistSnapshot(snapshot: SavedResourceUsage) {
  // A measurement can finish after an inscription has been archived or purged.
  // Recheck the directory before storing its names, slugs and per-company rows.
  const current = await TenantModel.find({ _id: { $in: snapshot.tenants.map(t => t.id) }, saasRegistrationDeletedAt: null }).select("_id").lean().maxTimeMS(3000).exec();
  const allowed = new Set(current.map(row => String(row._id)));
  snapshot.tenants = snapshot.tenants.filter(tenant => allowed.has(tenant.id));
  if (snapshot.mongo.snapshot) snapshot.mongo.snapshot.rows = snapshot.mongo.snapshot.rows.filter(([id]) => allowed.has(id));
  if (snapshot.cloud.snapshot) snapshot.cloud.snapshot.rows = snapshot.cloud.snapshot.rows.filter(([id]) => allowed.has(id));
  // Keep a single compact, bounded result in MongoDB; no file IDs or content.
  if (mongoose.mongo.BSON.calculateObjectSize(snapshot) > 4 * 1024 * 1024) throw new ResourceLimitError("Snapshot too large");
  await Snapshot.updateOne({ _id: snapshotId, "snapshot.startedAt": { $lte: snapshot.startedAt } }, { $set: { snapshot } }, { upsert: true }).maxTimeMS(3000).exec();
}

export const resourceUsageMonitor = new ResourceUsageMonitor(async () => {
  const db = mongoose.connection.db;
  if (!db || mongoose.connection.readyState !== 1) throw new Error("Database unavailable");
  const docs = await TenantModel.collection.find({ saasRegistrationDeletedAt: null }, { projection: { _id: 1, name: 1, slug: 1, saasInternal: 1, status: 1 },
    limit: limits.tenants + 1, maxTimeMS: limits.queryMs }).toArray();
  if (docs.length > limits.tenants) throw new ResourceLimitError("Too many companies");
  const tenants: ResourceTenant[] = docs.map(t => ({ id: String(t._id), name: t.name, slug: t.slug, status: t.status, internal: t.saasInternal === true }));
  return { tenants, mongo: companies => measureMongo(db, companies), cloud: measureCloud };
}, Date.now, persistSnapshot);

let hydrated = false, hydration: Promise<void> | undefined, nextHydrationAttempt = 0;
export async function hydrateResourceUsage() {
  if (hydrated || mongoose.connection.readyState !== 1 || Date.now() < nextHydrationAttempt) return;
  if (!hydration) hydration = (async () => {
    const doc = await Snapshot.findById(snapshotId).select("snapshot").maxTimeMS(3000).lean().exec();
    if (doc?.snapshot) resourceUsageMonitor.restore(doc.snapshot);
    hydrated = true;
  })().catch(() => { nextHydrationAttempt = Date.now() + 60_000; /* Preserve in-process results. */ }).finally(() => { hydration = undefined; });
  await hydration;
}
