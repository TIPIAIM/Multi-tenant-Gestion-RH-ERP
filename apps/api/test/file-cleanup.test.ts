import assert from "node:assert/strict";
import { test } from "node:test";

// Database and storage are simulated; do not start the real server or workers.
Object.assign(process.env, {
  NODE_ENV: "development",
  WEB_URL: "http://localhost:5173",
  MONGODB_URI: "mongodb://127.0.0.1:27017/isolated_cleanup_tests",
  JWT_ACCESS_SECRET: "isolated-access-secret-for-cleanup-tests",
  JWT_REFRESH_SECRET: "isolated-refresh-secret-for-cleanup-tests",
  AGENT_CONTRACT_ALERT_SCHEDULER: "false",
});

const { FileDeletion } = await import("../src/modules/files/files.model.js");
const { startFileCleanup } = await import("../src/modules/files/files.service.js");

test("file cleanup stops after the first empty claim", async (t) => {
  const claim = t.mock.method(FileDeletion, "findOneAndUpdate", () => ({
    lean: () => ({ exec: async () => null }),
  }));
  await startFileCleanup()();
  assert.equal(claim.mock.callCount(), 1);
  assert.deepEqual(claim.mock.calls[0]?.arguments[2], { returnDocument: "after" });
});

test("file cleanup drains available work and keeps its ten-job limit", async (t) => {
  // A link deletion needs no remote or local storage operation.
  const job = {
    _id: "job-id", tenantId: "tenant-id", slug: "test",
    storage: { kind: "link", url: "https://example.invalid" },
    leaseUntil: new Date(), attempts: 1,
  };
  let remaining = 2;
  const claim = t.mock.method(FileDeletion, "findOneAndUpdate", () => ({
    lean: () => ({ exec: async () => remaining-- > 0 ? job : null }),
  }));
  const update = t.mock.method(FileDeletion, "updateOne", async () => ({ modifiedCount: 1 }));
  await startFileCleanup()();
  assert.equal(claim.mock.callCount(), 3);
  assert.equal(update.mock.callCount(), 2);
  assert.deepEqual(update.mock.calls[0]?.arguments[1], { $set: { state: "DONE", lastError: "" } });

  remaining = 12;
  await startFileCleanup()();
  assert.equal(claim.mock.callCount(), 13);
  assert.equal(update.mock.callCount(), 12);
  assert.equal(remaining, 2);
});
