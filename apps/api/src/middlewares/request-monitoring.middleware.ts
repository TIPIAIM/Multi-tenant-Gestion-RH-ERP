import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { requestMetrics } from "../core/performance-metrics.js";

/** Operational logs only: no request bodies, credentials, tenant names or URLs. */
export const requestMonitoring: RequestHandler = (request, response, next) => {
  const requestId = randomUUID();
  const started = performance.now();
  response.setHeader("X-Request-ID", requestId);
  const readiness = ["/ready", "/health", "/api/v1/ready", "/api/v1/health"].includes(request.path);
  const stream = /^\/tasks\/notifications\/events\/?$/i.test(request.path);
  const complete = readiness ? undefined : requestMetrics.begin(stream);
  response.once("close", () => complete?.(performance.now() - started, response.statusCode, !response.writableFinished));
  response.once("finish", () => {
    const durationMs = Math.round(performance.now() - started);
    const status = response.statusCode;
    // Readiness is polled frequently and already reports state to its monitor.
    if (readiness) return;
    complete?.(durationMs, status);
    if (status >= 500 || (!stream && durationMs >= 3_000)) {
      const event = { event: status >= 500 ? "http_error" : "slow_request", requestId, method: request.method, status, durationMs };
      if (status >= 500) console.error(JSON.stringify(event));
      else console.warn(JSON.stringify(event));
    }
  });
  next();
};
