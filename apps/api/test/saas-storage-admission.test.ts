import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import multer from "multer";
import mongoose, { Types } from "mongoose";
import { v2 as cloudinary } from "cloudinary";
import { checkStorageCapacity, cloudFileDemand, databaseFileDemand } from "../src/modules/saas/saas-storage-admission.policy.js";

Object.assign(process.env, {
  NODE_ENV: "development", WEB_URL: "http://localhost:5173",
  MONGODB_URI: "mongodb://127.0.0.1:27017/storage_admission_mock_only",
  JWT_ACCESS_SECRET: "storage-admission-test-access-key-only", JWT_REFRESH_SECRET: "storage-admission-test-refresh-key-only",
  JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h",
  CLOUDINARY_CLOUD_NAME: "storage-test-mock", CLOUDINARY_API_KEY: "test-key", CLOUDINARY_API_SECRET: "test-secret",
});
mongoose.set("bufferCommands", false);
const { guardCloudUpload, withStorageAdmission, StorageAdmissionLease, storageAdmissionIO, measureTenantCloudBytes } = await import("../src/modules/saas/saas-storage-admission.js");
const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
const { errorMiddleware } = await import("../src/middlewares/error.middleware.js");
const a = "a".repeat(24), b = "b".repeat(24), MiB = 1024 ** 2;
const query = <T>(value: T) => ({ lean: () => query(value), select: () => query(value), exec: async () => value });

test("exact fit, projected overflow, unlimited, unknown measurements and whole batch", () => {
  assert.doesNotThrow(() => checkStorageCapacity("CLOUDINARY", 1, MiB - 4, 4));
  assert.throws(() => checkStorageCapacity("CLOUDINARY", 1, MiB - 4, 5), { code: "STORAGE_QUOTA_EXCEEDED" });
  assert.throws(() => checkStorageCapacity("MONGODB", 1, MiB, 1), { code: "STORAGE_QUOTA_EXCEEDED" });
  assert.throws(() => checkStorageCapacity("MONGODB", 1, null, 1), { code: "STORAGE_QUOTA_UNAVAILABLE" });
  assert.doesNotThrow(() => checkStorageCapacity("CLOUDINARY", null, null, 5));
  assert.equal(cloudFileDemand([4, 7]).cloudBytes, 11);
  assert.equal(cloudFileDemand([4], 100).cloudBytes, 100);
  assert.ok(databaseFileDemand([MiB]).mongoBytes > MiB);
  assert.deepEqual(cloudFileDemand([]), { mongoBytes: 0, cloudBytes: 0 });
});

test("admission Cloudinary scan restricts both namespaces, follows pagination and rejects foreign assets", async t => {
  const scopes = new Set<string>();
  let foreign = false;
  t.mock.method(cloudinary.api, "resources", async (options: { prefix: string; resource_type: string; type: string; next_cursor?: string }) => {
    assert.ok(options.prefix === "fades-rh/client-a/" || options.prefix === `rh-platform/tenants/${a}/`);
    scopes.add(`${options.prefix}:${options.resource_type}:${options.type}`);
    if (foreign) return { resources: [{ public_id: `rh-platform/tenants/${b}/other.png`, bytes: 11 }] };
    if (options.resource_type !== "raw") return { resources: [] };
    const item = { public_id: options.prefix + "document.pdf", bytes: 10 };
    return options.next_cursor ? { resources: [item, { public_id: options.prefix + "second.pdf", bytes: 5 }] }
      : { resources: [item], next_cursor: "next-page" };
  });
  assert.equal(await measureTenantCloudBytes(a, "client-a"), 30);
  assert.equal(scopes.size, 8);
  foreign = true;
  await assert.rejects(measureTenantCloudBytes(a, "client-a"), { code: "STORAGE_QUOTA_UNAVAILABLE" });
});

test("multipart HTTP admission refuses the complete upload before any writes; isolates companies; serializes concurrent sends", async t => {
  const rows = new Map<string, Record<string, any>>();
  const quota = new Map<string, { mongoMiB: number | null; cloudMiB: number | null }>([
    [a, { mongoMiB: 1, cloudMiB: 1 }], [b, { mongoMiB: null, cloudMiB: null }]]);
  let mongoUsed = 0, cloudUsed = MiB - 6, cloudReads = 0, writes = 0;
  t.mock.method(storageAdmissionIO, "quotaFor", async (id: string) => quota.get(id));
  t.mock.method(storageAdmissionIO, "measureTenantMongoBytes", async (id: string) => { assert.equal(id, a); return mongoUsed; });
  t.mock.method(storageAdmissionIO, "measureTenantCloudBytes", async (id: string) => {
    assert.ok(id === a || id === b); cloudReads++; return id === a ? cloudUsed : MiB - 7;
  });
  t.mock.method(TenantModel, "findById", (id: string) => query({ slug: "company-" + id }));
  t.mock.method(StorageAdmissionLease, "findOneAndUpdate", (filter: { _id: string }, update: { $set: Record<string, unknown> }) => {
    const row = rows.get(filter._id);
    if (row && +row.expiresAt > Date.now()) throw Object.assign(new Error("duplicate"), { code: 11000 });
    const next = { ...row, ...update.$set, _id: filter._id }; rows.set(filter._id, next);
    return query({ ...next });
  });
  t.mock.method(StorageAdmissionLease, "updateOne", (filter: { _id: string; owner: string }, update: { $set: Record<string, unknown> }) => {
    const row = rows.get(filter._id); if (row?.owner !== filter.owner) return query({ matchedCount: 0 });
    Object.assign(row!, update.$set); return query({ matchedCount: 1 });
  });
  const app = express();
  app.post("/:tenant", (req, _res, next) => {
    req.tenant = { _id: new Types.ObjectId(req.params.tenant) } as typeof req.tenant; next();
  }, multer({ storage: multer.memoryStorage() }).array("files", 3), guardCloudUpload(async (_req, res) => {
    writes++; res.status(201).json({ success: true });
  }));
  app.use(errorMiddleware);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const address = server.address() as { port: number };
  async function post(id: string, sizes: number[]) {
    const body = new FormData();
    for (const size of sizes) body.append("files", new Blob([new Uint8Array(size)]), "example.bin");
    if (!sizes.length) body.append("message", "message sans fichier");
    return fetch(`http://127.0.0.1:${address.port}/${id}`, { method: "POST", body });
  }
  let res = await post(a, [4, 4]); assert.equal(res.status, 409);
  const rejected = await res.json();
  assert.equal(rejected.error.code, "STORAGE_QUOTA_EXCEEDED"); assert.equal(rejected.error.details.resource, "CLOUDINARY");
  assert.equal(rejected.error.details.requestedBytes, 8); assert.equal(writes, 0);
  res = await post(a, [6]); assert.equal(res.status, 201); assert.equal(writes, 1);
  // Listing is stale after an accepted upload; the durable reservation still blocks.
  res = await post(a, [1]); assert.equal(res.status, 409); assert.equal(writes, 1);
  res = await post(b, [8]); assert.equal(res.status, 201); assert.equal(writes, 2);
  // The owner can enable a cap immediately after an unlimited upload. A
  // delayed provider listing must neither reuse the old cache nor lose that
  // recently written reservation.
  quota.set(b, { mongoMiB: null, cloudMiB: 1 });
  res = await post(b, [1]); assert.equal(res.status, 409);
  assert.equal((await res.json()).error.details.usedBytes, MiB + 1); assert.equal(writes, 2);
  res = await post(a, []); assert.equal(res.status, 201); assert.equal(writes, 3);
  mongoUsed = MiB; const readsBefore = cloudReads;
  res = await post(a, [1]); assert.equal(res.status, 409);
  assert.equal((await res.json()).error.details.resource, "MONGODB"); assert.equal(cloudReads, readsBefore); assert.equal(writes, 3);
  mongoUsed = 0; quota.set(a, { mongoMiB: 1, cloudMiB: 2 });
  res = await post(a, [1]); assert.equal(res.status, 201); assert.equal(writes, 4);
  let release!: () => void, entered!: () => void;
  const waiting = new Promise<void>(resolve => { entered = resolve; });
  const first = withStorageAdmission(a, { mongoBytes: 1, cloudBytes: 0 }, async () => {
    entered(); await new Promise<void>(resolve => { release = resolve; });
  });
  await waiting;
  await assert.rejects(withStorageAdmission(a, { mongoBytes: 1, cloudBytes: 0 }, async () => { throw new Error("must not run"); }), { code: "STORAGE_UPLOAD_BUSY" });
  release(); await first;
  // Failed provider measurement is not falsely reported as a saturated quota.
  rows.delete(a);
  t.mock.method(storageAdmissionIO, "measureTenantCloudBytes", async () => { throw new Error("provider unavailable"); });
  res = await post(a, [1]); assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, "STORAGE_QUOTA_UNAVAILABLE"); assert.equal(writes, 4);
});
