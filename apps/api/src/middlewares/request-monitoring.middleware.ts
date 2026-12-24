import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

/** Operational logs only: no request bodies, credentials, tenant names or URLs. */
export const requestMonitoring: RequestHandler = (request, response, next) => {
  const requestId = randomUUID();
  const started = performance.now();
  response.setHeader("X-Request-ID", requestId);
  response.once("finish", () => {
    const durationMs = Math.round(performance.now() - started);
    const status = response.statusCode;
    // Readiness is polled frequently and already reports state to its monitor.
    if (["/ready", "/health", "/api/v1/ready", "/api/v1/health"].includes(request.path)) return;
    if (status >= 500 || durationMs >= 3_000) {
      const event = { event: status >= 500 ? "http_error" : "slow_request", requestId, method: request.method, status, durationMs };
      if (status >= 500) console.error(JSON.stringify(event));
      else console.warn(JSON.stringify(event));
    }
  });
  next();
};
