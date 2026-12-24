import assert from "node:assert/strict";
import { test } from "node:test";
import { createAttemptLimiter, acquireLoginSlot } from "../src/modules/auth/auth-attempts.js";
import { activeSessionFilter, renewedSessionExpiration, SESSION_MAX_AGE_MS } from "../src/modules/auth/auth-session-policy.js";
import { newPasswordSchema, generateTemporaryPassword } from "../src/modules/auth/password-policy.js";

test("login quotas cannot be bypassed by varying per-account or per-network keys and recover after deadline", () => {
  let time = 10_000;
  const take = createAttemptLimiter(60_000, 20, () => time);
  assert.equal(take([{ key: "account:a", limit: 2 }, { key: "ip:1", limit: 5 }]), 0);
  assert.equal(take([{ key: "account:a", limit: 2 }, { key: "ip:2", limit: 5 }]), 0);
  assert.equal(take([{ key: "account:a", limit: 2 }, { key: "ip:3", limit: 5 }]), 60);
  assert.equal(take([{ key: "account:b", limit: 2 }, { key: "ip:3", limit: 5 }]), 0);
  time += 60_000;
  assert.equal(take([{ key: "account:a", limit: 2 }]), 0);
  const bounded = createAttemptLimiter(60_000, 1, () => time);
  assert.equal(bounded([{ key: "one", limit: 3 }]), 0);
  assert.equal(bounded([{ key: "two", limit: 3 }]), 60);
});

test("bcrypt login work is bounded and slots are reusable", () => {
  const slots = Array.from({ length: 8 }, () => acquireLoginSlot());
  assert.ok(slots.every(Boolean));
  assert.equal(acquireLoginSlot(), null);
  slots.forEach(release => release?.());
  const release = acquireLoginSlot();
  assert.ok(release);
  release();
});

test("a revoked or expired session cannot be renewed indefinitely", () => {
  const created = new Date("2026-01-01T00:00:00Z");
  const sixDaysLater = created.getTime() + 6 * 24 * 60 * 60_000;
  assert.equal(renewedSessionExpiration(created, 3 * 24 * 60 * 60_000, sixDaysLater).getTime(), created.getTime() + SESSION_MAX_AGE_MS);
  const filter = activeSessionFilter(new Date(sixDaysLater));
  assert.equal(filter.revokedAt, null);
  assert.ok(filter.createdAt.$gt < created);
  assert.equal(filter.expiresAt.$gt.getTime(), sixDaysLater);
});

test("new passwords respect bcrypt byte boundaries and temporary passwords are random", () => {
  assert.equal(newPasswordSchema.safeParse("short").success, false);
  assert.equal(newPasswordSchema.safeParse("a".repeat(72)).success, true);
  assert.equal(newPasswordSchema.safeParse("é".repeat(37)).success, false);
  assert.equal(newPasswordSchema.safeParse("🙂".repeat(19)).success, false);
  const passwords = new Set(Array.from({length: 100}, () => generateTemporaryPassword()));
  assert.equal(passwords.size, 100);
  assert.ok([...passwords].every(p => newPasswordSchema.safeParse(p).success && p.length === 20));
});
