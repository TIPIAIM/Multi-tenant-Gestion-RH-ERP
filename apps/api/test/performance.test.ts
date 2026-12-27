import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { Response } from "express";
import { performanceConfig } from "../src/config/performance.js";
import { RequestMetrics } from "../src/core/performance-metrics.js";
import { openTaskNotificationStream, publishTaskNotificationChange, closeTaskNotificationStreams } from "../src/modules/tasks/task-notification-events.js";

test("performance limits have bounded defaults and reject invalid values", () => {
  assert.equal(performanceConfig({}).mongoPoolSize, 20);
  assert.equal(performanceConfig({ MONGO_MAX_POOL_SIZE: "40" }).mongoPoolSize, 40);
  for (const value of ["0", "101", "12.5", "12abc", "Infinity"]) {
    assert.throws(() => performanceConfig({ MONGO_MAX_POOL_SIZE: value }), /MONGO_MAX_POOL_SIZE/);
  }
});

test("metrics count completions once, track concurrent requests and separate SSE", () => {
  const metrics = new RequestMetrics();
  const first = metrics.begin();
  const second = metrics.begin();
  const stream = metrics.begin(true);
  first(9, 200);
  first(90000, 500);
  second(240, 503);
  const aborted = metrics.begin();
  aborted(10, 200, true);
  const result = metrics.snapshotAndReset();
  assert.equal(result.completed, 2);
  assert.equal(result.failures, 1);
  assert.equal(result.rejected, 1);
  assert.equal(result.aborted, 1);
  assert.equal(result.peakConcurrent, 2);
  assert.equal(result.streams, 1);
  assert.equal(result.p50Ms, 10);
  assert.equal(result.p95Ms, 240);
  stream(300000, 200);
  const next = metrics.snapshotAndReset();
  assert.equal(next.completed, 0);
  assert.equal(next.streams, 0);
  assert.equal(next.p95Ms, null);
});

class FakeStream extends EventEmitter {
  destroyed = false;
  writableEnded = false;
  statusCode = 0;
  chunks: string[] = [];
  headers: Record<string, string> = {};
  backpressure = false;
  status(code: number) { this.statusCode = code; return this; }
  setHeader(key: string, value: string) { this.headers[key] = value; }
  flushHeaders() {}
  json() { this.end(); }
  write(chunk: string) { this.chunks.push(chunk); return !this.backpressure; }
  end() { this.writableEnded = true; this.emit("close"); }
  destroy() { this.destroyed = true; this.emit("close"); }
}

test("notification streams respect account limits, tenant isolation and backpressure", (t) => {
  t.after(closeTaskNotificationStreams);
  const open = (tenant: string, user: string) => {
    const stream = new FakeStream();
    openTaskNotificationStream(tenant, user, stream as unknown as Response);
    return stream;
  };
  const previous = process.env.API_MAX_STREAMS_PER_ACCOUNT;
  process.env.API_MAX_STREAMS_PER_ACCOUNT = "2";
  t.after(() => { if (previous === undefined) delete process.env.API_MAX_STREAMS_PER_ACCOUNT; else process.env.API_MAX_STREAMS_PER_ACCOUNT = previous; });
  const a = open("tenant-a", "user");
  const a2 = open("tenant-a", "user");
  assert.equal(open("tenant-a", "user").statusCode, 503);
  const b = open("tenant-b", "user");
  assert.equal(b.statusCode, 200);
  const before = b.chunks.length;
  a.backpressure = true;
  publishTaskNotificationChange("tenant-a");
  assert.equal(a.destroyed, true);
  assert.equal(b.chunks.length, before);
  assert.equal(open("tenant-a", "user").statusCode, 200);
  a2.end();
});
