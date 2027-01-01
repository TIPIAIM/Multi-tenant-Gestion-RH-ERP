import assert from "node:assert/strict";
import { test } from "node:test";
import { analyseProfitability, defaultProfitabilitySettings, profitabilityQuery, profitabilitySettingsInput, selectProfitabilityRows, sourceUsage, MIB, type CompanyCostInput } from "../src/modules/saas/saas-profitability.policy.js";
import { emptyCloud, emptyMongo, type SavedResourceUsage } from "../src/modules/saas/saas-resource-usage.policy.js";

Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/profitability_mock_only",
  JWT_ACCESS_SECRET: "profitability-test-access-only-not-production", JWT_REFRESH_SECRET: "profitability-test-refresh-only-not-production", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h" });
const { getProfitability, profitabilityRevenuePipeline, ProfitabilitySettingsModel, saveProfitabilitySettings } = await import("../src/modules/saas/saas-profitability.service.js");
const { ResourceUsageSnapshotModel } = await import("../src/modules/saas/saas-resource-usage.service.js");
const { StorageQuotaModel } = await import("../src/modules/saas/saas-storage-quota.js");
const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
const { SaasBillingModel, SaasEventModel } = await import("../src/modules/saas/saas.models.js");
const { Types, default: mongoose } = await import("mongoose");
const now = new Date("2026-12-31T12:00:00Z"), date = now.toISOString();
const a = "a".repeat(24), b = "b".repeat(24), owner = "c".repeat(24), actor = "d".repeat(24);
const base = (): CompanyCostInput[] => [
  { id: a, name: "Alpha", status: "ACTIVE", planName: "Professionnel", licenseKind: "PAID", activePaid: true, mrrGnf: 500_000, cashHtGnf: 0, unallocatedCount: 0, mongoLimitMiB: 100, cloudLimitMiB: 1000 },
  { id: b, name: "Beta", status: "SUSPENDED", planName: "VIP", licenseKind: "VIP", activePaid: false, mrrGnf: 0, cashHtGnf: 0, unallocatedCount: 0, mongoLimitMiB: null, cloudLimitMiB: 100 },
];
function snapshot(): SavedResourceUsage {
  const mongo = (n: number) => ({ ...emptyMongo(), bytes: n * MIB }), cloud = (n: number) => ({ ...emptyCloud(), bytes: n * MIB });
  return { version: 1, startedAt: now.getTime(), tenants: [], mongo: { state: "OK", snapshot: { asOf: date, total: mongo(200), unattributed: mongo(20), physical: null, rows: [[a, mongo(90)], [b, mongo(60)], [owner, mongo(30)]] } },
    cloud: { state: "OK", snapshot: { asOf: date, total: cloud(200), unattributed: cloud(10), rows: [[a, cloud(75)], [b, cloud(95)], [owner, cloud(20)]] } } };
}
const params = { ...defaultProfitabilitySettings(), hostingGnf: 100_000, mongoGnf: 200_000, cloudGnf: 200_000, mongoCapacityMiB: 300, cloudCapacityMiB: 200,
  mongoGrowthBps: 1000, cloudGrowthBps: 0 };

test("configured costs and logical capacities are strict; free is distinct from missing", () => {
  assert.ok(profitabilitySettingsInput.safeParse(params).success);
  assert.equal(profitabilitySettingsInput.safeParse({...params, hostingGnf: -1}).success, false);
  assert.equal(profitabilitySettingsInput.safeParse({...params, mongoCapacityMiB: 0}).success, false);
  assert.equal(profitabilitySettingsInput.safeParse({...params, cloudGrowthBps: 10001}).success, false);
  assert.equal(profitabilitySettingsInput.safeParse({...params, tenantId: a}).success, false);
  assert.equal(profitabilityQuery.safeParse({page: 1001}).success, false);
  const empty = analyseProfitability(base(), defaultProfitabilitySettings(), null, now.getTime());
  assert.equal(empty.summary.configuredCostGnf, null); assert.equal(empty.rows[0]?.marginGnf, null); assert.equal(empty.summary.incompleteCount, 2);
  const free = analyseProfitability(base(), {...params, hostingGnf: 0, mongoGnf: 0, cloudGnf: 0}, null, now.getTime());
  assert.equal(free.rows[0]?.costGnf, 0); assert.equal(free.rows[0]?.marginGnf, 500_000); assert.equal(free.rows[1]?.marginRate, null);
});

test("allocation reconciles to budgets without allocating internal usage, includes paused VIP and computes margin", () => {
  const result = analyseProfitability(base(), params, snapshot(), now.getTime());
  const [first, second] = result.rows;
  assert.equal(first?.hostingGnf, 50_000); assert.equal(first?.mongoCostGnf, 90_000); assert.equal(first?.cloudCostGnf, 75_000);
  assert.equal(first?.costGnf, 215_000); assert.equal(first?.marginGnf, 285_000); assert.equal(first?.marginRate, 57);
  assert.equal(second?.costGnf, 205_000); assert.equal(second?.marginGnf, -205_000); assert.equal(second?.marginRate, null);
  assert.equal(result.summary.lossCount, 1); assert.equal(result.summary.quotaCount, 2); assert.equal(result.summary.allocatedCostGnf, 420_000);
  assert.deepEqual(result.summary.unallocated, {hostingGnf: 0, mongoGnf: 50_000, cloudGnf: 30_000});
  assert.equal(result.summary.balanceGnf, 0);
  assert.equal(selectProfitabilityRows(result.rows, profitabilityQuery.parse({sort:"margin"})).items[0]?.id, b);
  assert.equal(selectProfitabilityRows(result.rows, profitabilityQuery.parse({filter:"VIP"})).total, 1);
  assert.equal(selectProfitabilityRows(result.rows, profitabilityQuery.parse({sort:"cloud", q:"alpha"})).items[0]?.id, a);
});

test("failure, stale source, inconsistent source and newly created customer never become zero costs", () => {
  const saved = snapshot(); saved.mongo.state = "UNAVAILABLE";
  saved.cloud.snapshot!.asOf = new Date(now.getTime() - 3600_001).toISOString();
  const result = analyseProfitability(base(), params, saved, now.getTime());
  assert.equal(result.rows[0]?.mongoBytes, 90 * MIB); assert.equal(result.rows[0]?.costGnf, null); assert.equal(result.rows[0]?.quotaReview, false);
  assert.equal(result.capacity.mongo.projections[0]?.bytes, null); assert.equal(result.summary.incompleteCount, 2);
  const changed = snapshot(); changed.mongo.snapshot!.total.bytes = 1;
  assert.equal(sourceUsage(changed, "mongo", now.getTime()).fresh, false);
  const newborn = {...base()[0]!, id: "e".repeat(24), mrrGnf: null};
  assert.equal(analyseProfitability([newborn], params, snapshot(), now.getTime()).rows[0]?.costGnf, null);
});

test("capacity projections use explicit assumptions and show only supported saturation windows", () => {
  const result = analyseProfitability(base(), params, snapshot(), now.getTime());
  assert.equal(result.capacity.mongo.saturationMonth, 5); assert.equal(result.capacity.cloud.saturationMonth, 0);
  assert.equal(result.capacity.mongo.projections[0]?.bytes, Math.round(200 * MIB * 1.1 ** 3));
  assert.equal(analyseProfitability(base(), {...params, mongoGrowthBps: null}, snapshot(), now.getTime()).capacity.mongo.projections[2]?.bytes, null);
});

function query<T>(value: T) { return { select: () => query(value), sort: () => query(value), limit: () => query(value), maxTimeMS: () => query(value), lean: () => query(value), session: () => query(value), option: () => query(value), exec: async () => value }; }
test("settings are owner-audited and optimistic revision prevents lost updates", async t => {
  let row: Record<string, unknown> | null = null; const events: unknown[] = [];
  t.mock.method(ProfitabilitySettingsModel, "createCollection", async () => undefined);
  t.mock.method(ProfitabilitySettingsModel, "findById", () => query(row));
  t.mock.method(ProfitabilitySettingsModel, "findOneAndUpdate", (_filter: unknown, update: {$set: Record<string, unknown>}) => {row = update.$set; return query(row);});
  t.mock.method(mongoose.connection, "transaction", async (fn: (session: unknown) => Promise<unknown>) => fn({}));
  t.mock.method(SaasEventModel, "create", async (input: unknown[]) => { events.push(...input); return input; });
  const result = await saveProfitabilitySettings(params, actor); assert.equal(result.revision, 1);
  await assert.rejects(saveProfitabilitySettings(params, actor), {code:"SAAS_PROFITABILITY_CONFLICT"});
  const next = await saveProfitabilitySettings({...result, hostingGnf: 0}, actor); assert.equal(next.revision, 2); assert.equal(next.hostingGnf, 0); assert.equal(events.length, 2);
});

test("revenue queries select only confirmed periods, reconcile HT and exclude future paid periods", () => {
  const stages = profitabilityRevenuePipeline([new Types.ObjectId(a)], now), serialized = JSON.stringify(stages);
  assert.match(serialized, /"status":"PAID"/); assert.match(serialized, /"periodStart":\{"\$lte"/); assert.match(serialized, /"periodEnd":\{"\$gt"/);
  assert.match(serialized, /"\$first":"\$\$ROOT"/); assert.match(serialized, /"\$add":\["\$netHtGnf","\$vatGnf"\]/); assert.match(serialized, /2026-12-01/);
});

test("service reads only snapshots and bounded current clients; a paid missing invoice stays unknown", async t => {
  const previous = process.env.SAAS_OPERATOR_ACCOUNTS;
  process.env.SAAS_OPERATOR_ACCOUNTS = `${owner}:${actor}`;
  try {
    const tenants = [{ _id: new Types.ObjectId(a), name: "Alpha", status: "ACTIVE", saasLicense: {kind:"PAID", planName:"Pro", endsAt:new Date("2027-01-31"), suspended:false} },
      { _id: new Types.ObjectId(b), name: "Beta", status: "SUSPENDED", saasLicense: {kind:"VIP", planName:"VIP"} }];
    t.mock.method(TenantModel,"find",(filter:Record<string,unknown>)=>{assert.ok(filter.saasInternal); return query(tenants);});
    t.mock.method(ProfitabilitySettingsModel,"findById",()=>query({...params,revision:1}));
    t.mock.method(ResourceUsageSnapshotModel,"findById",()=>query({snapshot:snapshot()}));
    t.mock.method(StorageQuotaModel,"find",()=>query([]));
    t.mock.method(SaasBillingModel,"aggregate",(stages:unknown[])=>{assert.match(JSON.stringify(stages[0]),new RegExp(a));assert.doesNotMatch(JSON.stringify(stages[0]),new RegExp(owner));return query([{cash:[{_id: tenants[0]!._id, htGnf:12345,unallocatedCount:1}],recurring:[]}]);});
    const result = await getProfitability(profitabilityQuery.parse({sort:"name"}), now);
    assert.equal(result.items[0]?.mrrGnf,null); assert.equal(result.items[0]?.cashHtGnf,12345); assert.equal(result.items[1]?.mrrGnf,0); assert.equal(result.summary.mrrGnf,null);
  } finally { if(previous===undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS=previous; }
});
