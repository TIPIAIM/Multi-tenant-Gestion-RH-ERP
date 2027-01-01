import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import { automaticBackupDecision, dueBackupDay, getBackupSchedulePolicy, RETRY_DELAY_MS } from "../src/modules/backups/backup.schedule.js";
import { BackupArchive, BackupLease, BackupOperation } from "../src/modules/backups/backup.model.js";
import { createAutomaticBackup, create, drainBackupOperations, importFile } from "../src/modules/backups/backup.service.js";
import { modelsFor, schemaFingerprint } from "../src/modules/backups/backup.catalog.js";
import { StorageAdmissionLease, storageAdmissionIO } from "../src/modules/saas/saas-storage-admission.js";
import "../src/modules/settings/settings.model.js";
import { seal, unseal } from "../src/modules/backups/backup.crypto.js";

mongoose.set("bufferCommands", false);
const policy = getBackupSchedulePolicy({ NODE_ENV: "production", RH_BACKUP_AUTOMATIC_ENABLED: "true" });

test("automatic backups are opt-in, production-only and have bounded settings", () => {
  assert.equal(getBackupSchedulePolicy({ NODE_ENV: "production" }).enabled, false);
  assert.equal(getBackupSchedulePolicy({ NODE_ENV: "development", RH_BACKUP_AUTOMATIC_ENABLED: "true" }).enabled, false);
  assert.deepEqual(policy, { enabled: true, utcHour: 2, maxCopies: 7, mode: "worker" });
  assert.equal(getBackupSchedulePolicy({ RH_BACKUP_AUTOMATIC_MODE: "cron" }).mode, "cron");
  assert.equal(getBackupSchedulePolicy({ RH_BACKUP_AUTOMATIC_MAX_COPIES: "9999" }).maxCopies, 7);
  assert.equal(getBackupSchedulePolicy({ RH_BACKUP_AUTOMATIC_HOUR_UTC: "-1" }).utcHour, 2);
  assert.equal(dueBackupDay(new Date("2026-12-23T01:59:00Z"), 2), null);
  assert.equal(dueBackupDay(new Date("2026-12-23T02:00:00Z"), 2), "2026-12-23");
  assert.equal(dueBackupDay(new Date("2026-12-23T17:00:00Z"), 2), "2026-12-23");
});

test("scheduler prevents duplicates, limits storage without deleting, and bounds retries", () => {
  const now = new Date("2026-12-23T04:00:00Z");
  const input = { policy, now, day: "2026-12-23", alreadyArchived: false, copies: 0, attempts: 0 };
  assert.equal(automaticBackupDecision(input), "DUE");
  assert.equal(automaticBackupDecision({ ...input, alreadyArchived: true }), "UP_TO_DATE");
  assert.equal(automaticBackupDecision({ ...input, copies: 7 }), "LIMIT_REACHED");
  assert.equal(automaticBackupDecision({ ...input, attempts: 3 }), "ATTEMPTS_EXHAUSTED");
  assert.equal(automaticBackupDecision({ ...input, lastAttempt: { status: "FAILED", createdAt: now } }), "WAIT_RETRY");
  assert.equal(automaticBackupDecision({ ...input, attempts: 1, lastAttempt: { status: "FAILED", createdAt: new Date(now.getTime() - RETRY_DELAY_MS) } }), "DUE");
  assert.equal(automaticBackupDecision({ ...input, lastAttempt: { status: "COMPLETED", createdAt: now } }), "UP_TO_DATE");
  const index = BackupArchive.schema.indexes().find(([spec]) => spec.tenantId === 1 && spec.scheduledDay === 1);
  assert.equal(index?.[1].unique, true);
  assert.deepEqual(index?.[1].partialFilterExpression, { origin: "AUTOMATIC", scheduledDay: { $type: "string" } });
});

test("scheduled backup decision queries only the selected tenant and never starts when full or already backed up", async (t) => {
  const oldKey = process.env.RH_BACKUP_ENCRYPTION_KEY;
  process.env.RH_BACKUP_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString("hex");
  t.after(() => {
    if (oldKey === undefined) delete process.env.RH_BACKUP_ENCRYPTION_KEY;
    else process.env.RH_BACKUP_ENCRYPTION_KEY = oldKey;
  });
  const tenantId = new Types.ObjectId("111111111111111111111111");
  const day = new Date().toISOString().slice(0, 10);
  let existing = true;
  const scope = t.mock.method(BackupArchive, "exists", async (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), String(tenantId));
    assert.equal(filter.origin, "AUTOMATIC");
    assert.equal(filter.scheduledDay, day);
    return existing ? { _id: new Types.ObjectId() } : null;
  });
  const count = t.mock.method(BackupArchive, "countDocuments", async (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), String(tenantId));
    assert.equal(filter.origin, "AUTOMATIC");
    return 7;
  });
  const lock = t.mock.method(BackupLease, "findOneAndUpdate", () => { throw new Error("must not start work"); });
  assert.equal(await createAutomaticBackup(tenantId, day, { ...policy, utcHour: 0 }), "UP_TO_DATE");
  existing = false;
  assert.equal(await createAutomaticBackup(tenantId, day, { ...policy, utcHour: 0 }), "LIMIT_REACHED");
  assert.equal(scope.mock.callCount(), 2);
  assert.equal(count.mock.callCount(), 1);
  assert.equal(lock.mock.callCount(), 0);
});

test("encrypted copies detect tampering without a live database or cloud account", async () => {
  const key = Buffer.alloc(32, 9);
  const backup = await seal("synthetic HR backup", "tenant-test", key);
  assert.equal(await unseal(backup, "tenant-test", key), "synthetic HR backup");
  const corrupted = Buffer.from(backup);
  corrupted[corrupted.length - 1] = (corrupted[corrupted.length - 1] ?? 0) ^ 1;
  await assert.rejects(unseal(corrupted, "tenant-test", key));
  await assert.rejects(unseal(backup, "wrong-tenant", key));
});

test("full MongoDB quota refuses backup import and marks a manual backup failed without creating an archive", async t => {
  const previousKey = process.env.RH_BACKUP_ENCRYPTION_KEY;
  process.env.RH_BACKUP_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString("hex");
  t.after(() => {
    if (previousKey === undefined) delete process.env.RH_BACKUP_ENCRYPTION_KEY;
    else process.env.RH_BACKUP_ENCRYPTION_KEY = previousKey;
  });
  const actor = { tenantId: new Types.ObjectId("a".repeat(24)), userId: new Types.ObjectId("b".repeat(24)), fullName: "Recette fictive", role: "TENANT_ADMIN" };
  const descriptors = modelsFor(["settings"]); assert.ok(descriptors.length);
  const snapshot = { format: 1, tenantId: String(actor.tenantId), createdAt: new Date().toISOString(), modules: ["settings"],
    collections: descriptors.map(({ model }) => ({ model: model.modelName, schema: schemaFingerprint(model), documents: [] })) };
  const file = await seal(mongoose.mongo.BSON.EJSON.stringify(snapshot, { relaxed: false }), String(actor.tenantId));
  const query = <T>(value: T) => ({ lean: () => query(value), exec: async () => value });
  t.mock.method(storageAdmissionIO, "quotaFor", async () => ({ mongoMiB: 1, cloudMiB: null }));
  t.mock.method(storageAdmissionIO, "measureTenantMongoBytes", async id => { assert.equal(id, String(actor.tenantId)); return 1024 ** 2; });
  t.mock.method(StorageAdmissionLease, "findOneAndUpdate", () => query({}));
  t.mock.method(StorageAdmissionLease, "updateOne", () => query({ matchedCount: 1 }));
  const archiveWrites = t.mock.method(BackupArchive, "create", async () => { throw new Error("no archive may be created"); });
  await assert.rejects(importFile(actor, file, "copie fictive"), { code: "STORAGE_QUOTA_EXCEEDED" });
  assert.equal(archiveWrites.mock.callCount(), 0);

  t.mock.method(BackupLease, "findOneAndUpdate", () => query({}));
  t.mock.method(BackupLease, "updateOne", () => query({ matchedCount: 1 }));
  t.mock.method(BackupOperation, "create", async () => ({}));
  const states: Record<string, unknown>[] = [];
  t.mock.method(BackupOperation, "updateOne", (_filter: unknown, update: { $set: Record<string, unknown> }) => {
    states.push(update.$set); return query({ matchedCount: 1 });
  });
  t.mock.method(mongoose, "startSession", async () => ({
    withTransaction: async (work: () => Promise<unknown>) => work(), endSession: async () => {},
  }));
  for (const { model } of descriptors) t.mock.method(model.collection, "find", (filter: { tenantId: Types.ObjectId }) => {
    assert.equal(String(filter.tenantId), String(actor.tenantId)); return [];
  });
  await create(actor, ["settings"], "copie fictive");
  await drainBackupOperations();
  const failed = states.find(value => value.status === "FAILED");
  assert.equal(failed?.errorCode, "STORAGE_QUOTA_EXCEEDED");
  assert.equal(archiveWrites.mock.callCount(), 0);
});
