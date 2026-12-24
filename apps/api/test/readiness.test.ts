import assert from "node:assert/strict";
import { test } from "node:test";
import { createReadinessCheck } from "../src/core/readiness.js";

test("readiness requires a responsive database, not merely an open connection", async () => {
  let state = 0;
  let calls = 0;
  let clock = 0;
  let fail = false;
  const check = createReadinessCheck(() => ({ state, status: state === 1 ? "connected" : "disconnected" }), async () => {
    calls++;
    if (fail) throw new Error("test-only database timeout");
  }, 5_000, () => clock);
  assert.equal((await check()).ready, false);
  assert.equal(calls, 0);
  state = 1;
  const results = await Promise.all([check(), check(), check()]);
  assert.ok(results.every((item) => item.ready));
  assert.equal(calls, 1);
  assert.equal((await check()).ready, true);
  assert.equal(calls, 1);
  fail = true;
  clock = 5_001;
  const failure = await check();
  assert.equal(failure.ready, false);
  assert.equal(failure.database.reachable, false);
  assert.equal(calls, 2);
  state = 0;
  await check();
  fail = false;
  state = 1;
  assert.equal((await check()).ready, true);
  assert.equal(calls, 3);
});
