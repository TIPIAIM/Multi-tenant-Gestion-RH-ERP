import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import { buildStrategyMetrics, defaultStrategySettings, editableStrategyMonth, strategyRiskQuerySchema, strategySettingsSchema, type StrategySettings } from "../src/modules/saas/saas-strategy.policy.js";
import { getStrategyRisks, strategyHistoryPipeline, strategyPortfolioPipeline, strategyRiskStages } from "../src/modules/saas/saas-strategy.service.js";
import { getStrategySettings, SaasStrategySettingsModel, updateStrategySettings } from "../src/modules/saas/saas-strategy.settings.js";
import { SaasEventModel } from "../src/modules/saas/saas.models.js";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";

const now = new Date("2026-12-23T12:00:00Z");
const ownerId = new Types.ObjectId("a".repeat(24));
const settings: StrategySettings = { ...defaultStrategySettings("2026-12"), targetRevenueHtGnf: 600000, targetNewPaidClients: 4,
  retentionBps: 9000, additionalMrrHtGnf: 20000, fixedCostHtGnf: 100000, variableCostBps: 2000 };
const sample = { now, settings, portfolio: { activePaid: 2, known: 2, mrrHtGnf: 100000 }, registrations: [{ _id: "2026-12", count: 3 }],
  acquisitions: [{ _id: "2026-12", count: 1 }], cohort: { opening: 4, retained: 3 }, confirmed: { htGnf: 100000, unallocatedGnf: 0, unallocatedCount: 0 },
  risks: { total: 3, high: 1, pendingOld: 1, declared: 0, renewals: 2 }, costHistory: { amountHtGnf: 180000, count: 3, monthsWithCosts: 2 } };

test("planning validates whole GNF, optional goals, explicit costs, revision and future calendar months", () => {
  assert.deepEqual(strategySettingsSchema.parse(settings), settings);
  for (const field of [{ targetRevenueHtGnf: 0 }, { targetRevenueHtGnf: 1.5 }, { targetNewPaidClients: -1 }, { retentionBps: 10001 }, { variableCostBps: 10000 },
    { month: "2026-13" }, { revision: -1 }, { tenantId: "foreign" }, { fixedCostHtGnf: -20 }]) assert.equal(strategySettingsSchema.safeParse({ ...settings, ...field }).success, false);
  assert.equal(strategySettingsSchema.safeParse(defaultStrategySettings("2026-12")).success, true);
  assert.equal(editableStrategyMonth("2027-12", now), true);
  assert.equal(editableStrategyMonth("2027-01", now), true);
  assert.equal(editableStrategyMonth("2027-13", now), false);
  assert.equal(editableStrategyMonth("2026-11", now), false);
});

test("forecast is normalized HT not a second collection, with 3/6/12 month sums and adjustable assumptions", () => {
  const result = buildStrategyMetrics(sample);
  assert.equal(result.forecastMonths[0]?.month, "2027-01");
  assert.deepEqual(result.forecastMonths.slice(0, 3).map(row => row.scenarioHtGnf), [110000, 119000, 127100]);
  assert.deepEqual(result.forecast.map(row => row.horizon), [3, 6, 12]);
  assert.equal(result.forecast[0]?.baselineHtGnf, 300000);
  assert.equal(result.forecast[0]?.scenarioHtGnf, 356100);
  assert.equal(result.forecast[2]?.scenarioHtGnf, result.forecastMonths.reduce((sum, row) => sum + row.scenarioHtGnf, 0));
  assert.equal(result.growth.length, 12); assert.equal(result.growth[11]?.registered, 3); assert.equal(result.goals.newPaid, 1);
  assert.equal(result.retention.month, "2026-11"); assert.equal(result.retention.retentionPct, 75); assert.equal(result.retention.churnPct, 25);
  assert.equal(result.breakEven.thresholdHtGnf, 125000); assert.equal(result.breakEven.gapHtGnf, -25000);
  assert.equal(result.costHistory.averageHtGnf, 90000); // Missing month is not falsely treated as zero.
  assert.ok(result.signals.some(signal => signal.code === "BREAK_EVEN"));
  assert.ok(result.signals.some(signal => signal.code === "REVENUE_TARGET"));
});

test("unknown historical figures do not imply zero churn, a complete forecast or a false break-even conclusion", () => {
  const result = buildStrategyMetrics({ ...sample, portfolio: { activePaid: 2, known: 1, mrrHtGnf: 50000 },
    cohort: { opening: 0, retained: 0 }, confirmed: { htGnf: 100000, unallocatedGnf: 40000, unallocatedCount: 1 }, costHistory: { amountHtGnf: 0, count: 0, monthsWithCosts: 0 } });
  assert.equal(result.portfolio.complete, false); assert.equal(result.retention.churnPct, null); assert.equal(result.retention.retentionPct, null);
  assert.equal(result.breakEven.gapHtGnf, null); assert.equal(result.costHistory.averageHtGnf, null);
  assert.ok(!result.signals.some(signal => signal.code === "BREAK_EVEN" || signal.code === "REVENUE_TARGET"));
  assert.ok(result.signals.some(signal => signal.code === "MRR_INCOMPLETE"));
  const empty = buildStrategyMetrics({ ...sample, settings: defaultStrategySettings("2026-12"), portfolio: { activePaid: 0, known: 0, mrrHtGnf: 0 } });
  assert.equal(empty.breakEven.thresholdHtGnf, null); assert.equal(empty.goals.revenueProgressPct, null); assert.equal(empty.forecast[2]?.scenarioHtGnf, 0);
});

test("database calculations exclude operators, group invoice history by company and select only one confirmed current coverage", () => {
  const history = strategyHistoryPipeline(now, [ownerId]);
  const first = history[0] as any;
  assert.deepEqual(first.$match.tenantId.$nin, [ownerId]); assert.equal(first.$match.status, "PAID");
  assert.equal((history[3] as any).$group._id, "$tenantId");
  assert.equal((history[3] as any).$group.firstPaidAt.$min, "$paidAt");
  assert.ok(JSON.stringify(history).includes("2026-11-01T00:00:00.000Z"));
  const portfolio = strategyPortfolioPipeline(now, [ownerId]);
  assert.equal((portfolio[0] as any).$match.saasInternal.$ne, true);
  const lookup = (portfolio[2] as any).$lookup;
  assert.equal(lookup.localField, "_id"); assert.equal(lookup.foreignField, "tenantId");
  assert.equal(lookup.pipeline[0].$match.periodStart.$lte, now); assert.equal(lookup.pipeline[0].$match.periodEnd.$gt, now);
  assert.equal(lookup.pipeline[2].$limit, 1);
  assert.ok(JSON.stringify(portfolio).includes('"$divide":["$coverage.netHtGnf","$coverage.months"]'));
  // Coverage is still a known paid amount if the owner changed the license's
  // entitlement, because the historical invoice remains valid.
  assert.ok(!JSON.stringify(portfolio).includes('"$eq":["$coverage.planId","$saasLicense.planId"]'));
});

test("risk search is literal, reasons are deduplicated by tenant aggregation and page size is bounded", async t => {
  const input = strategyRiskQuerySchema.parse({ q: "[x]", severity: "high", page: 2 });
  const pipeline = strategyRiskStages(now, [ownerId], input);
  assert.equal((pipeline[0] as any).$match.$or[0].name.$regex, "\\[x\\]");
  assert.equal((pipeline.at(-1) as any).$match.severity, 3);
  assert.ok(!JSON.stringify(pipeline).includes('"$unwind"'));
  t.mock.method(TenantModel, "distinct", () => ({ exec: async () => [ownerId] }));
  let actual: any[] = [];
  t.mock.method(TenantModel, "aggregate", (stages: any[]) => { actual = stages; return { option: () => ({ exec: async () => [{ items: [], total: [{ count: 21 }] }] }) }; });
  assert.deepEqual(await getStrategyRisks(input, now), { items: [], total: 21, page: 2, limit: 20, asOf: now.toISOString() });
  assert.equal(actual.at(-1).$facet.items[1].$skip, 20); assert.equal(actual.at(-1).$facet.items[2].$limit, 20);
});

test("owner objectives use optimistic revisions and transactional audit without any persistent test database", async t => {
  let row: any = null; const audit: any[] = []; const session = {};
  const chain = (value: unknown) => ({ session: () => chain(value), lean: () => chain(value), exec: async () => value });
  t.mock.method(mongoose.connection, "transaction", async (work: (session: unknown) => Promise<unknown>) => work(session));
  t.mock.method(SaasStrategySettingsModel, "findById", () => chain(row));
  t.mock.method(SaasStrategySettingsModel, "findOneAndUpdate", (filter: any, update: any, options: any) => {
    assert.equal(options.session, session);
    if (row ? row.revision !== filter.revision : !options.upsert) return chain(null);
    row = { _id: filter._id, ...update.$set, revision: filter.revision + 1 }; return chain(row);
  });
  t.mock.method(SaasEventModel, "create", async (items: any[], options: any) => { assert.equal(options.session, session); audit.push(...items); return items; });
  assert.deepEqual(await getStrategySettings(settings.month), defaultStrategySettings(settings.month));
  const saved = await updateStrategySettings(settings, String(ownerId), now);
  assert.equal(saved.revision, 1); assert.equal(saved.targetRevenueHtGnf, 600000);
  assert.equal(audit[0].details.previous.revision, 0); assert.equal(audit[0].details.current.revision, 1);
  await assert.rejects(updateStrategySettings(settings, String(ownerId), now), { code: "SAAS_STRATEGY_CONFLICT" });
  await assert.rejects(updateStrategySettings({ ...settings, month: "2026-11" }, String(ownerId), now), { code: "SAAS_STRATEGY_MONTH" });
  assert.equal(audit.length, 1);
});
