import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import { AppError } from "../../core/errors/app-error.js";
import { captureAuthEvent } from "./auth-security.service.js";

type Rule = { key: string; limit: number };
type Bucket = { count: number; until: number };

// Bounded per-process throttling. No raw email/IP/credential is written to disk.
export function createAttemptLimiter(windowMs = 15 * 60_000, maxKeys = 20_000, now = Date.now) {
  const buckets = new Map<string, Bucket>();
  let nextCleanup = 0;
  return (rules: Rule[]): number => {
    const time = now();
    if (time >= nextCleanup) {
      for (const [key, value] of buckets) if (value.until <= time) buckets.delete(key);
      nextCleanup = time + 60_000;
    }
    let wait = 0;
    for (const rule of rules) {
      const bucket = buckets.get(rule.key);
      if (bucket && bucket.until > time && bucket.count >= rule.limit) {
        wait = Math.max(wait, Math.ceil((bucket.until - time) / 1000));
      }
    }
    if (wait) return wait;
    if (buckets.size + rules.filter(rule => !buckets.has(rule.key)).length > maxKeys) return 60;
    for (const rule of rules) {
      const bucket = buckets.get(rule.key);
      if (!bucket || bucket.until <= time) buckets.set(rule.key, { count: 1, until: time + windowMs });
      else bucket.count++;
    }
    return 0;
  };
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
const loginLimit = createAttemptLimiter();
const changeLimit = createAttemptLimiter();
let loginInFlight = 0;
const lastLimitLog = new Map<string, number>();

function reject(response: Parameters<RequestHandler>[1], next: Parameters<RequestHandler>[2], retry: number, action: string) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Retry-After", String(retry));
  const now = Date.now();
  if (now - (lastLimitLog.get(action) ?? 0) >= 60_000) {
    lastLimitLog.set(action, now);
    console.warn(JSON.stringify({ event: "auth_rate_limited", action, retryAfterSeconds: retry }));
  }
  // No identifiers or credentials in the response.
  next(new AppError("Trop de tentatives. Veuillez patienter avant de réessayer.", 429, `AUTH_${action}_RATE_LIMITED`));
}

export const limitLoginAttempts: RequestHandler = (request, response, next) => {
  const ip = digest(request.ip || "unknown");
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase().slice(0, 180) : "";
  const rules = [{ key: `ip:${ip}`, limit: 60 }];
  if (email) {
    const account = digest(email);
    rules.push({ key: `account:${account}`, limit: 30 }, { key: `pair:${ip}:${account}`, limit: 8 });
  }
  const wait = loginLimit(rules);
  if (wait) { captureAuthEvent("LOGIN_LIMITED", {}, request.get("user-agent"), "RATE_LIMIT"); return reject(response, next, wait, "LOGIN"); }
  next();
};

// Occupy a work slot until bcrypt/database work actually finishes, even if the
// client disconnects early. Abort traffic must not defeat the concurrency cap.
export function acquireLoginSlot(): (() => void) | null {
  if (loginInFlight >= 8) return null;
  loginInFlight++;
  let released = false;
  return () => { if (!released) { released = true; loginInFlight--; } };
}

export const limitPasswordChanges: RequestHandler = (request, response, next) => {
  const account = digest(`${request.auth?.tenantId}:${request.auth?.userId}`);
  const wait = changeLimit([{ key: account, limit: 8 }]);
  if (wait) return reject(response, next, wait, "PASSWORD_CHANGE");
  next();
};
