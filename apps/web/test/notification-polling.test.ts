import assert from "node:assert/strict";
import { test } from "node:test";
import { notificationPollingInterval } from "../src/features/notifications/polling-interval";

test("notification polling recovers normal cadence and slows network failures", () => {
  assert.equal(notificationPollingInterval({ error: null, errorUpdateCount: 10 }, 5000), 5000);
  assert.equal(notificationPollingInterval({ error: new Error("offline"), errorUpdateCount: 1 }, 5000), 15000);
  assert.equal(notificationPollingInterval({ error: new Error("offline"), errorUpdateCount: 20 }, 5000), 60000);
  for (const status of [401, 403]) {
    assert.equal(notificationPollingInterval({ error: { response: { status } }, errorUpdateCount: 1 }, 5000), false);
  }
});
