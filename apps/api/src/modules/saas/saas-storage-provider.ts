import { v2 as cloudinary } from "cloudinary";
import { extname } from "node:path";
import type { Readable } from "node:stream";
import { getCloudinaryConfig } from "../../config/env.js";
import { AppError } from "../../core/errors/app-error.js";
import { publicStream } from "../files/files.storage.js";
import { safeName } from "../files/files.rules.js";
import { assetKey, scopedAsset, VAULT_MAX_ASSETS, type CloudAsset } from "./saas-storage-vault.policy.js";

export type CompanyStorageScope = { id: string; slug: string; name: string };
const pairs = [{ resource_type: "raw", type: "private" }, { resource_type: "image", type: "private" }, { resource_type: "image", type: "upload" }, { resource_type: "image", type: "authenticated" }] as const;
const unavailable = () => new AppError("Inventaire Cloudinary indisponible. Réessayez plus tard.", 503, "VAULT_CLOUD_UNAVAILABLE");
function credentials() { const c = getCloudinaryConfig(); return { cloud_name: c.cloudName, api_key: c.apiKey, api_secret: c.apiSecret, secure: true }; }
const configure = () => cloudinary.config(credentials());
type Pair = typeof pairs[number];
type ProviderRow = { public_id?: unknown; asset_id?: unknown; version?: unknown; bytes?: unknown; format?: unknown; created_at?: unknown; original_filename?: unknown };
function normalize(row: ProviderRow, pair: Pair, tenant: CompanyStorageScope): CloudAsset {
  if (typeof row.public_id !== "string" || row.public_id.length > 1024 || !scopedAsset(row.public_id, tenant) || typeof row.asset_id !== "string" || !row.asset_id ||
    typeof row.version !== "number" || !Number.isSafeInteger(row.version) || typeof row.bytes !== "number" || !Number.isSafeInteger(row.bytes) || row.bytes < 0 || typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at))) throw unavailable();
  const fallback = extname(row.public_id).slice(1).toLowerCase();
  const format = typeof row.format === "string" && /^[a-z\d]{1,12}$/i.test(row.format) ? row.format.toLowerCase() : /^[a-z\d]{1,12}$/i.test(fallback) ? fallback : "bin";
  const basename = row.public_id.split("/").at(-1)!.replace(/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}-/i, "");
  const name = safeName(pair.resource_type === "image" && !extname(basename) ? `${basename}.${format}` : basename);
  return { key: assetKey(pair.resource_type, pair.type, row.public_id), publicId: row.public_id, assetId: row.asset_id, resourceType: pair.resource_type, delivery: pair.type,
    format, version: row.version, bytes: row.bytes, name, createdAt: row.created_at };
}
const cache = new Map<string, { slug: string; expires: number; rows: CloudAsset[]; at: string }>();
let scan: { id: string; work: Promise<{ rows: CloudAsset[]; at: string }> } | undefined;
export function invalidateCompanyFiles(id: string) { cache.delete(id); }
export async function tenantCloudInventory(tenant: CompanyStorageScope) {
  const hit = cache.get(tenant.id);
  if (hit && hit.slug === tenant.slug && hit.expires > Date.now()) return hit;
  if (scan) {
    if (scan.id === tenant.id) return scan.work;
    throw new AppError("Un inventaire de fichiers est en cours. Réessayez.", 429, "VAULT_SCAN_BUSY");
  }
  const work = (async () => {
    const rows = new Map<string, CloudAsset>(); let pages = 0;
    const config = credentials(), deadline = Date.now() + 60_000;
    for (const prefix of [`fades-rh/${tenant.slug}/`, `rh-platform/tenants/${tenant.id}/`]) for (const pair of pairs) {
      let cursor: string | undefined; const cursors = new Set<string>();
      do {
        if (++pages > 40 || Date.now() >= deadline) throw new AppError("Inventaire trop volumineux pour cette instance. Contactez le support.", 413, "VAULT_SCAN_LIMIT");
        const result = await cloudinary.api.resources({ ...config, ...pair, prefix, max_results: 500, fields: "public_id,asset_id,version,bytes,format,created_at", ...(cursor ? { next_cursor: cursor } : {}), timeout: Math.min(8000, Math.max(1, deadline - Date.now())) });
        if (!Array.isArray(result.resources) || result.resources.length > 500) throw unavailable();
        for (const value of result.resources as ProviderRow[]) {
          if (typeof value.public_id !== "string" || !value.public_id.startsWith(prefix)) throw unavailable();
          const row = normalize(value, pair, tenant); rows.set(row.key, row);
          if (rows.size > VAULT_MAX_ASSETS) throw new AppError("Inventaire trop volumineux.", 413, "VAULT_SCAN_LIMIT");
        }
        cursor = result.next_cursor ?? undefined;
        if (cursor !== undefined) { if (typeof cursor !== "string" || !cursor || cursor.length > 4096 || cursors.has(cursor)) throw unavailable(); cursors.add(cursor); }
      } while (cursor);
    }
    const data = { rows: [...rows.values()], at: new Date().toISOString(), slug: tenant.slug, expires: Date.now() + 120_000 };
    if (cache.size >= 5) cache.delete(cache.keys().next().value!);
    cache.set(tenant.id, data); return data;
  })().catch(error => { if (error instanceof AppError) throw error; throw unavailable(); }).finally(() => { scan = undefined; });
  scan = { id: tenant.id, work }; return work;
}
function assertScope(asset: CloudAsset, tenant: CompanyStorageScope) {
  if (!scopedAsset(asset.publicId, tenant) || assetKey(asset.resourceType, asset.delivery, asset.publicId) !== asset.key) throw new AppError("Pièce introuvable.", 404, "VAULT_NOT_FOUND");
}
export async function readCurrentAsset(asset: CloudAsset, tenant: CompanyStorageScope): Promise<CloudAsset | null> {
  assertScope(asset, tenant);
  try {
    const pair = pairs.find(p => p.resource_type === asset.resourceType && p.type === asset.delivery);
    if (!pair) throw unavailable();
    const current = await cloudinary.api.resource(asset.publicId, { ...credentials(), ...pair, timeout: 8000 });
    return normalize(current, pair, tenant);
  } catch (error) {
    const code = (error as { http_code?: number; error?: { http_code?: number } }).http_code ?? (error as { error?: { http_code?: number } }).error?.http_code;
    if (code === 404) return null; throw unavailable();
  }
}
export async function openCloudAsset(asset: CloudAsset, tenant: CompanyStorageScope): Promise<Readable> {
  assertScope(asset, tenant); configure();
  const url = asset.delivery === "upload" ? cloudinary.url(asset.publicId, { resource_type: asset.resourceType, type: asset.delivery, secure: true, version: asset.version, format: asset.format, sign_url: true }) :
    cloudinary.utils.private_download_url(asset.publicId, asset.format, { resource_type: asset.resourceType, type: asset.delivery, expires_at: Math.floor(Date.now() / 1000) + 120 });
  return publicStream(url);
}
export async function deleteCloudAsset(asset: CloudAsset, tenant: CompanyStorageScope) {
  assertScope(asset, tenant); configure();
  // The SDK's destroy implementation forwards timeout to the HTTP request,
  // although its narrower TypeScript overload does not declare that option.
  const options = { resource_type: asset.resourceType, type: asset.delivery, invalidate: true, timeout: 15_000 };
  const result = await cloudinary.uploader.destroy(asset.publicId, options);
  if (!["ok", "not found"].includes(result.result)) throw unavailable();
  if (await readCurrentAsset(asset, tenant)) throw unavailable();
  invalidateCompanyFiles(tenant.id);
}
export async function uploadCloudAsset(asset: CloudAsset, tenant: CompanyStorageScope, buffer: Buffer) {
  assertScope(asset, tenant); configure();
  await new Promise<void>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({ public_id: asset.publicId, resource_type: asset.resourceType, type: asset.delivery, overwrite: false, invalidate: true, timeout: 30_000 }, (error, result) => {
      if (error || !result || result.public_id !== asset.publicId) reject(unavailable()); else resolve();
    });
    stream.once("error", () => reject(unavailable())); stream.end(buffer);
  });
  invalidateCompanyFiles(tenant.id);
  const restored = await readCurrentAsset(asset, tenant); if (!restored) throw unavailable(); return restored;
}
