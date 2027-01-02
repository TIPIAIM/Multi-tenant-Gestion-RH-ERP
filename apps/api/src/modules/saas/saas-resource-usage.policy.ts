import { z } from "zod";

// The monitoring job is intentionally bounded for small Render/Atlas instances.
export const RESOURCE_LIMITS = { tenants: 2000, groups: 3000, collections: 100, cloudPages: 60, cloudPageSize: 500, cooldownMs: 15 * 60_000, sourceMs: 120_000, queryMs: 8_000 } as const;
export const resourceUsageQuery = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), q: z.string().trim().max(80).default(""),
  sort: z.enum(["mongo", "cloud", "name"]).default("mongo") }).strict();
export type ResourceUsageQuery = z.infer<typeof resourceUsageQuery>;
export type ResourceTenant = { id: string; slug: string; name: string; internal: boolean; status: string };
export type Volume = { bytes: number; count: number };
export type MongoVolume = Volume & { backupBytes: number; collections: { name: string; bytes: number; count: number }[] };
export type CloudVolume = Volume & { documents: number; media: number; documentBytes: number; mediaBytes: number };
export type ResourceSource<T> = { asOf: string; rows: Map<string, T>; unattributed: Volume; total: Volume; };
export type MongoUsage = ResourceSource<MongoVolume> & { physical: { dataBytes: number; allocatedBytes: number; indexBytes: number } | null };
export type CloudUsage = ResourceSource<CloudVolume>;
export type ResourceState = "NOT_MEASURED" | "RUNNING" | "OK" | "UNAVAILABLE" | "LIMITED" | "NOT_CONFIGURED";
export class ResourceLimitError extends Error {}
export class ResourceNotConfiguredError extends Error {}

export function checkedVolume(bytes: unknown, count: unknown): Volume {
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0 || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
    throw new ResourceLimitError("Invalid or excessive measurement");
  }
  return { bytes, count };
}
export function addVolume<T extends Volume>(target: T, bytes: number, count: number) {
  const next = checkedVolume(target.bytes + bytes, target.count + count);
  target.bytes = next.bytes; target.count = next.count;
}
export function emptyMongo(): MongoVolume { return { bytes: 0, count: 0, backupBytes: 0, collections: [] }; }
export function emptyCloud(): CloudVolume { return { bytes: 0, count: 0, documents: 0, media: 0, documentBytes: 0, mediaBytes: 0 }; }

// Match complete path segments, not a substring or a name supplied by the browser.
export function owningTenant(publicId: string, ids: ReadonlySet<string>, slugs: ReadonlyMap<string, string>) {
  const parts = publicId.split("/");
  if (parts[0] === "rh-platform" && parts[1] === "tenants" && parts.length >= 5 && parts[3] && parts[4] && ids.has(parts[2]!)) return parts[2]!;
  if (parts[0] === "fades-rh" && parts.length >= 4 && parts[2] && parts[3]) return slugs.get(parts[1]!);
  return undefined;
}

export function addMongoGroup(target: MongoVolume, name: string, volume: Volume, backup = false) {
  addVolume(target, volume.bytes, volume.count);
  if (backup) target.backupBytes += volume.bytes;
  if (volume.count) {
    target.collections.push({ name, ...volume });
    target.collections.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
    if (target.collections.length > 5) target.collections.pop();
  }
}

export function addCloudAsset(target: CloudVolume, raw: boolean, bytes: number) {
  addVolume(target, bytes, 1);
  if (raw) { target.documents++; target.documentBytes += bytes; }
  else { target.media++; target.mediaBytes += bytes; }
}

type Status<T> = { state: ResourceState; snapshot?: T; attemptedAt?: string };
type SavedSource<T> = Omit<ResourceSource<T>, "rows"> & { rows: [string, T][] };
type SavedMongo = SavedSource<MongoVolume> & { physical: MongoUsage["physical"] };
export type SavedResourceUsage = { version: 1; startedAt: number; tenants: ResourceTenant[]; mongo: Status<SavedMongo>; cloud: Status<SavedSource<CloudVolume>> };
type Collected = { tenants: ResourceTenant[]; mongo: (tenants: ResourceTenant[]) => Promise<MongoUsage>; cloud: (tenants: ResourceTenant[]) => Promise<CloudUsage> };
type Reader = () => Promise<Collected>;
const failureState = (error: unknown): ResourceState => error instanceof ResourceLimitError ? "LIMITED" : error instanceof ResourceNotConfiguredError ? "NOT_CONFIGURED" : "UNAVAILABLE";

/** One in-flight job per API instance. No external I/O on ordinary GET/pagination. */
export class ResourceUsageMonitor {
  private tenants: ResourceTenant[] = [];
  private mongo: Status<MongoUsage> = { state: "NOT_MEASURED" };
  private cloud: Status<CloudUsage> = { state: "NOT_MEASURED" };
  private job?: Promise<void>;
  private startedAt: number | null = null;
  private saved: boolean | null = null;
  private forgottenDuringJob = new Set<string>();
  constructor(private readonly reader: Reader, private readonly clock = Date.now, private readonly persist?: (snapshot: SavedResourceUsage) => Promise<void>) {}

  // Only aggregate sizes, tenant identifiers and company names are persisted.
  snapshot(): SavedResourceUsage | null {
    if (this.startedAt === null) return null;
    const mongo = this.mongo.snapshot, cloud = this.cloud.snapshot;
    return { version: 1, startedAt: this.startedAt, tenants: this.tenants,
      mongo: { state: this.mongo.state, ...(this.mongo.attemptedAt ? { attemptedAt: this.mongo.attemptedAt } : {}), ...(mongo ? { snapshot: { ...mongo, rows: [...mongo.rows] } } : {}) },
      cloud: { state: this.cloud.state, ...(this.cloud.attemptedAt ? { attemptedAt: this.cloud.attemptedAt } : {}), ...(cloud ? { snapshot: { ...cloud, rows: [...cloud.rows] } } : {}) } };
  }
  restore(saved: SavedResourceUsage) {
    if (this.job || saved.version !== 1 || !Number.isSafeInteger(saved.startedAt) || saved.startedAt < 0 || saved.startedAt > this.clock() + 60_000 ||
      (this.startedAt !== null && saved.startedAt <= this.startedAt) || saved.tenants.length > RESOURCE_LIMITS.tenants) return false;
    const mongo = saved.mongo.snapshot, cloud = saved.cloud.snapshot;
    if ((mongo?.rows.length ?? 0) > RESOURCE_LIMITS.tenants || (cloud?.rows.length ?? 0) > RESOURCE_LIMITS.tenants) return false;
    // A persisted result is written only after the job has ended; never revive an in-flight job.
    this.mongo = { state: saved.mongo.state === "RUNNING" ? "UNAVAILABLE" : saved.mongo.state, attemptedAt: saved.mongo.attemptedAt,
      ...(mongo ? { snapshot: { ...mongo, rows: new Map(mongo.rows) } } : {}) };
    this.cloud = { state: saved.cloud.state === "RUNNING" ? "UNAVAILABLE" : saved.cloud.state, attemptedAt: saved.cloud.attemptedAt,
      ...(cloud ? { snapshot: { ...cloud, rows: new Map(cloud.rows) } } : {}) };
    this.tenants = saved.tenants; this.startedAt = saved.startedAt; this.saved = true;
    return true;
  }

  /** Evict a permanently removed registration from the local measurement cache. */
  forgetTenant(id: string) {
    if (this.job) this.forgottenDuringJob.add(id);
    this.tenants = this.tenants.filter(tenant => tenant.id !== id);
    this.mongo.snapshot?.rows.delete(id);
    this.cloud.snapshot?.rows.delete(id);
  }

  refresh() {
    const now = this.clock();
    if (this.job || (this.startedAt !== null && now - this.startedAt < RESOURCE_LIMITS.cooldownMs)) return false;
    this.startedAt = now;
    const attemptedAt = new Date(now).toISOString();
    this.mongo = { ...this.mongo, state: "RUNNING", attemptedAt };
    this.cloud = { ...this.cloud, state: "RUNNING", attemptedAt };
    this.job = Promise.resolve().then(async () => {
      let collected: Collected;
      try { collected = await this.reader(); }
      catch (error) { this.mongo.state = this.cloud.state = failureState(error); return; }
      this.tenants = collected.tenants;
      // Sequential so the Cloudinary inventory cannot compete with the Mongo scan.
      try { this.mongo = { ...this.mongo, state: "OK", snapshot: await collected.mongo(this.tenants) }; }
      catch (error) { this.mongo.state = failureState(error); }
      try { this.cloud = { ...this.cloud, state: "OK", snapshot: await collected.cloud(this.tenants) }; }
      catch (error) { this.cloud.state = failureState(error); }
    }).then(async () => {
      for (const id of this.forgottenDuringJob) this.forgetTenant(id);
      const snapshot = this.snapshot();
      if (!this.persist || !snapshot) return;
      try { await this.persist(snapshot); this.saved = true; } catch { this.saved = false; }
    }).finally(() => { this.job = undefined; this.forgottenDuringJob.clear(); });
    return true;
  }
  async drain() { await this.job; }
  companyUsage(id: string) {
    const mongo = this.mongo.snapshot, cloud = this.cloud.snapshot;
    return { mongo: { bytes: mongo?.rows.get(id)?.bytes ?? null, state: this.mongo.state, asOf: mongo?.asOf ?? null },
      cloud: { bytes: cloud?.rows.get(id)?.bytes ?? null, state: this.cloud.state, asOf: cloud?.asOf ?? null } };
  }
  customerDirectory() { return this.tenants.filter(t => !t.internal).map(t => ({ id: t.id, name: t.name, status: t.status })); }
  read(query: ResourceUsageQuery) {
    const mongo = this.mongo.snapshot, cloud = this.cloud.snapshot;
    const rows = this.tenants.map(({ slug: _slug, ...tenant }) => ({ ...tenant, mongo: mongo?.rows.get(tenant.id) ?? null, cloud: cloud?.rows.get(tenant.id) ?? null }));
    const sorted = (kind: "mongo" | "cloud", values = rows) => [...values].sort((a, b) => (b[kind]?.bytes ?? -1) - (a[kind]?.bytes ?? -1) || a.name.localeCompare(b.name, "fr") || a.id.localeCompare(b.id));
    const leaders = (kind: "mongo" | "cloud") => sorted(kind).filter(r => !r.internal && r[kind] !== null && r[kind]!.bytes > 0).slice(0, 5)
      .map(r => ({ id: r.id, name: r.name, bytes: r[kind]!.bytes }));
    const term = query.q.toLocaleLowerCase("fr");
    const matching = rows.filter(row => row.name.toLocaleLowerCase("fr").includes(term));
    const ordered = query.sort === "name" ? matching.sort((a, b) => a.name.localeCompare(b.name, "fr") || a.id.localeCompare(b.id)) : sorted(query.sort, matching);
    const pageSize = 20;
    const summarize = <T extends Volume>(status: Status<ResourceSource<T>>) => ({ state: status.state, attemptedAt: status.attemptedAt ?? null,
      asOf: status.snapshot?.asOf ?? null, total: status.snapshot?.total ?? null, unattributed: status.snapshot?.unattributed ?? null });
    return { running: !!this.job, persisted: this.saved, nextRefreshAt: this.startedAt === null ? null : new Date(this.startedAt + RESOURCE_LIMITS.cooldownMs).toISOString(),
      mongo: { ...summarize(this.mongo), physical: mongo?.physical ?? null }, cloud: summarize(this.cloud),
      leaders: { mongo: leaders("mongo"), cloud: leaders("cloud") },
      total: ordered.length, page: query.page, limit: pageSize, items: ordered.slice((query.page - 1) * pageSize, query.page * pageSize) };
  }
}
