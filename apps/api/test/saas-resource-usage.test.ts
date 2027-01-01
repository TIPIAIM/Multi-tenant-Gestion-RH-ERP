import assert from "node:assert/strict";
import { test } from "node:test";
import { ResourceUsageMonitor, RESOURCE_LIMITS, ResourceLimitError, resourceUsageQuery, owningTenant, emptyMongo, addMongoGroup, emptyCloud, addCloudAsset,
  type ResourceTenant, type MongoUsage, type CloudUsage } from "../src/modules/saas/saas-resource-usage.policy.js";

Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/resource_usage_mock_only",
  JWT_ACCESS_SECRET: "resource-test-access-secret-only", JWT_REFRESH_SECRET: "resource-test-refresh-secret-only", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h" });
const { measureCloudInventory, cloudInventoryScopes, measureMongo, modelInventory, mongoVolumePipeline } = await import("../src/modules/saas/saas-resource-usage.service.js");
const a = "a".repeat(24), b = "b".repeat(24), c = "c".repeat(24);
const tenants: ResourceTenant[] = [{ id: a, slug: "client-a", name: "Alpha", status: "ACTIVE", internal: false },
  { id: b, slug: "client-b", name: "Beta", status: "SUSPENDED", internal: false }, { id: c, slug: "internal", name: "Interne", status: "ACTIVE", internal: true }];
const input = resourceUsageQuery.parse({});

test("resource filters and cloud path ownership use exact tenant IDs or slugs", () => {
  assert.equal(resourceUsageQuery.safeParse({ sort: "unknown" }).success, false);
  assert.equal(resourceUsageQuery.safeParse({ tenantId: a }).success, false);
  assert.equal(resourceUsageQuery.safeParse({ page: 0 }).success, false);
  const ids = new Set([a, b]), slugs = new Map([["client-a", a], ["client-b", b]]);
  assert.equal(owningTenant(`rh-platform/tenants/${a}/agents/one`, ids, slugs), a);
  assert.equal(owningTenant("fades-rh/client-b/piece-transfers/one", ids, slugs), b);
  assert.equal(owningTenant(`rh-platform/tenants/${a}1/agents/one`, ids, slugs), undefined);
  assert.equal(owningTenant("fades-rh/client-a-other/agents/one", ids, slugs), undefined);
  assert.equal(owningTenant(`outside/rh-platform/tenants/${a}/agents/one`, ids, slugs), undefined);
});

test("Mongo counts complete BSON once, includes GridFS chunks, classifies unknown owners and reports physical sizes separately", async () => {
  const sources = modelInventory();
  assert.equal(new Set(sources.map(s => s.collection)).size, sources.length);
  const tenant = sources.find(s => s.owner === "$_id")!;
  assert.ok(tenant);
  assert.ok(JSON.stringify(mongoVolumePipeline(tenant)).includes('"$bsonSize":"$$ROOT"'));
  const chunks = sources.find(s => s.chunks)!;
  assert.ok(chunks);
  assert.ok(JSON.stringify(mongoVolumePipeline(chunks)).includes('"foreignField":"_id"'));
  const mockDb = { collection: (name: string) => ({ aggregate: (pipeline: unknown[], options: { maxTimeMS: number; allowDiskUse: boolean }) => {
    assert.ok(options.maxTimeMS <= RESOURCE_LIMITS.queryMs); assert.equal(options.allowDiskUse, false);
    assert.ok(JSON.stringify(pipeline).includes('"$bsonSize":"$$ROOT"'));
    return { toArray: async () => name === tenant.collection ? [{ _id: a.toUpperCase(), bytes: 100, count: 1 }, { _id: b, bytes: 30, count: 1 }, { _id: null, bytes: 9, count: 1 }] : name === "rhBackupFiles.chunks" ? [{ _id: a, bytes: 200, count: 2 }] : name === "rhBackupFiles.files" ? [{ _id: a, bytes: 15, count: 1 }, { _id: "unknown", bytes: 10, count: 1 }] : [] };
  } }), command: async () => ({ dataSize: 500, storageSize: 800, indexSize: 100 }) };
  const m = await measureMongo(mockDb as unknown as Parameters<typeof measureMongo>[0], tenants);
  assert.equal(m.rows.get(a)?.bytes, 315); assert.equal(m.rows.get(a)?.backupBytes, 215); assert.equal(m.rows.get(a)?.count, 4);
  assert.equal(m.rows.get(b)?.bytes, 30); assert.equal(m.rows.get(c)?.bytes, 0);
  assert.deepEqual(m.unattributed, { bytes: 19, count: 2 }); assert.equal(m.total.bytes, 364);
  assert.deepEqual(m.physical, { dataBytes: 500, allocatedBytes: 800, indexBytes: 100 });
  const top = emptyMongo(); for (let i = 1; i <= 10; i++) addMongoGroup(top, String(i), { bytes: i, count: 1 });
  assert.equal(top.bytes, 55); assert.equal(top.collections.length, 5); assert.equal(top.collections[0]?.bytes, 10);
});

test("Cloudinary inventory is paginated, isolates namespaces and counts re-shared asset once", async () => {
  let requests = 0;
  const m = await measureCloudInventory(tenants, async (scope, cursor, timeout) => {
    requests++; assert.ok(timeout <= RESOURCE_LIMITS.queryMs);
    if (scope.prefix === "fades-rh/" && scope.resource_type === "raw") {
      const asset = { public_id: "fades-rh/client-a/piece-transfers/one.pdf", bytes: 150 };
      return cursor ? { resources: [asset, { public_id: "fades-rh/unknown/agents/two.pdf", bytes: 50 }] } : { resources: [asset], next_cursor: "next" };
    }
    if (scope.prefix === "rh-platform/tenants/" && scope.type === "authenticated") return { resources: [{ public_id: `rh-platform/tenants/${b}/document-marks/one.png`, bytes: 90 }] };
    return { resources: [], next_cursor: null };
  });
  assert.equal(requests, cloudInventoryScopes.length + 1);
  assert.equal(m.rows.get(a)?.bytes, 150); assert.equal(m.rows.get(a)?.documents, 1);
  assert.equal(m.rows.get(b)?.bytes, 90); assert.equal(m.rows.get(b)?.media, 1); assert.equal(m.rows.get(c)?.count, 0);
  assert.deepEqual(m.unattributed, { bytes: 50, count: 1 }); assert.deepEqual(m.total, { bytes: 290, count: 3 });
  await assert.rejects(measureCloudInventory(tenants, async () => ({ resources: [], next_cursor: "repeat" })), /cursor/);
  await assert.rejects(measureCloudInventory(tenants, async scope => ({ resources: [{ public_id: `${scope.prefix}client-a/agents/file`, bytes: -1 }] })), ResourceLimitError);
  let page = 0;
  await assert.rejects(measureCloudInventory(tenants, async () => ({ resources: [], next_cursor: String(++page) })), ResourceLimitError);
  assert.equal(page, RESOURCE_LIMITS.cloudPages);
});

test("resource job is single-flight, paginated and retains previous complete measurement on source failure", async () => {
  let now = Date.parse("2026-12-31T10:00:00Z"), fail = false, scans = 0;
  const monitor = new ResourceUsageMonitor(async () => ({ tenants, mongo: async (): Promise<MongoUsage> => {
    scans++;
    if (fail) throw new ResourceLimitError("test limit");
    const rows = new Map(tenants.map(t => [t.id, emptyMongo()]));
    addMongoGroup(rows.get(a)!, "tasks", { bytes: 50, count: 1 }); addMongoGroup(rows.get(b)!, "users", { bytes: 100, count: 1 }); addMongoGroup(rows.get(c)!, "internal", { bytes: 999, count: 1 });
    return { asOf: new Date(now).toISOString(), rows, total: { bytes: 1149, count: 3 }, unattributed: { bytes: 0, count: 0 }, physical: null };
  }, cloud: async (): Promise<CloudUsage> => {
    const rows = new Map(tenants.map(t => [t.id, emptyCloud()])); addCloudAsset(rows.get(a)!, true, 500);
    return { asOf: new Date(now).toISOString(), rows, total: { bytes: 500, count: 1 }, unattributed: { bytes: 0, count: 0 } };
  } }), () => now);
  assert.equal(monitor.read(input).mongo.total, null);
  assert.equal(monitor.refresh(), true); assert.equal(monitor.refresh(), false); assert.equal(monitor.read(input).running, true);
  await monitor.drain(); assert.equal(monitor.read(input).running, false); assert.equal(scans, 1);
  const first = monitor.read(input); assert.equal(first.items[0]?.id, c); assert.deepEqual(first.leaders.mongo.map(r => r.id), [b, a]);
  assert.equal(first.leaders.cloud[0]?.id, a); assert.equal("slug" in first.items[0]!, false);
  assert.equal(monitor.read(resourceUsageQuery.parse({ q: "beta", sort: "cloud" })).items[0]?.id, b);
  assert.equal(monitor.refresh(), false);
  now += RESOURCE_LIMITS.cooldownMs; fail = true; assert.equal(monitor.refresh(), true); await monitor.drain();
  const after = monitor.read(input); assert.equal(after.mongo.state, "LIMITED"); assert.equal(after.mongo.asOf, first.mongo.asOf); assert.equal(after.mongo.total?.bytes, first.mongo.total?.bytes); assert.equal(after.cloud.state, "OK");
  const persisted = JSON.parse(JSON.stringify(monitor.snapshot()));
  const restored = new ResourceUsageMonitor(async () => { throw new Error("No scan during restore"); }, () => now);
  assert.equal(restored.restore(persisted), true); assert.equal(restored.read(input).persisted, true);
  assert.equal(restored.read(input).items[0]?.mongo?.bytes, after.items[0]?.mongo?.bytes);
  assert.equal(restored.refresh(), false); // cooldown survives a Render restart
  assert.equal(restored.restore(persisted), false);
});

test("a failed persistence does not present a storage scan as durably saved", async () => {
  const monitor = new ResourceUsageMonitor(async () => { throw new Error("test database unavailable"); }, Date.now, async () => { throw new Error("test write unavailable"); });
  assert.equal(monitor.refresh(), true); await monitor.drain();
  const state = monitor.read(input); assert.equal(state.persisted, false); assert.equal(state.mongo.state, "UNAVAILABLE"); assert.equal(state.mongo.total, null);
});
