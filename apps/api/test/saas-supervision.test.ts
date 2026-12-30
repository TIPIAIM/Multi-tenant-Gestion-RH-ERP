import test from "node:test";
import assert from "node:assert/strict";
import { SupervisionTelemetry, type PerformanceSample } from "../src/core/supervision-telemetry.js";
import { backupState, supervisionCompanyQuery, supervisionJournalQuery } from "../src/modules/saas/saas-supervision.policy.js";

const sample = (overrides: Partial<PerformanceSample> = {}): PerformanceSample => ({
  at: "2026-12-30T10:00:00.000Z", intervalSeconds: 60, completed: 50, failures: 0,
  rejected: 0, aborted: 0, active: 0, peakConcurrent: 2, streams: 1, peakStreams: 2,
  p95Ms: 100, requestsPerSecond: 0.8, rssMb: 60, heapUsedMb: 30,
  cpuPercentOneCore: 10, eventLoopP95Ms: 25, memoryLimitMb: 512, ...overrides,
});
test("technical signals require consecutive sufficient samples and recover once", () => {
  const state = new SupervisionTelemetry();
  state.record(sample({ p95Ms: 1500 }));
  assert.equal(state.overview().active.length, 0);
  state.record(sample({ p95Ms: 1400 }));
  assert.equal(state.batch()[0]?.code, "LATENCY");
  state.record(sample({ completed: 0, p95Ms: null }));
  assert.equal(state.overview().active.length, 1);
  state.record(sample());
  state.record(sample());
  state.record(sample());
  assert.deepEqual(state.batch().map(e => e.transition), ["OPENED", "RECOVERED"]);
  state.acknowledge(new Set(state.batch().map(e => e._id)));
  assert.equal(state.overview().pending, 0);
});
test("database transitions are immediate and memory usage stays bounded", () => {
  const state = new SupervisionTelemetry();
  for (let i = 0; i < 200; i++) { state.database(i % 2 === 0); state.record(sample()); }
  assert.equal(state.overview().samples.length, 60);
  assert.equal(state.overview().pending, 100);
  assert.ok(state.overview().dropped > 0);
  assert.equal(state.batch().length, 30);
});
test("backup state never claims success without a scheduled archive", () => {
  const now = new Date("2026-12-30T10:00:00Z");
  const base = {configured:true,policy:{enabled:true,mode:"worker" as const,utcHour:2,maxCopies:7},day:"2026-12-30",now,alreadyArchived:false,copies:2};
  assert.equal(backupState(base), "DUE");
  assert.equal(backupState({...base,alreadyArchived:true}), "UP_TO_DATE");
  assert.equal(backupState({...base,lastAttempt:{status:"COMPLETED",createdAt:now}}), "TO_CHECK");
  assert.equal(backupState({...base,lastAttempt:{status:"RUNNING",createdAt:now,heartbeatAt:new Date(0)}}), "TO_CHECK");
  assert.equal(backupState({...base,lastAttempt:{status:"FAILED",createdAt:now}}), "FAILED");
});
test("supervision filters are strictly bounded", () => {
  assert.equal(supervisionCompanyQuery.parse({}).page, 1);
  assert.equal(supervisionCompanyQuery.safeParse({page:10001}).success, false);
  assert.equal(supervisionCompanyQuery.safeParse({tenantId:"forged"}).success, false);
  assert.equal(supervisionJournalQuery.safeParse({days:31}).success, false);
});
