import { env } from "./env.js";
import type { Request } from "express";

const configuredOrigin = new URL(env.webUrl);
const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isTrustedWebOrigin(origin: string): boolean {
  try {
    const candidate = new URL(origin);
    if (candidate.origin === configuredOrigin.origin) return true;
    return env.nodeEnv !== "production"
      && loopbackHosts.has(configuredOrigin.hostname)
      && loopbackHosts.has(candidate.hostname)
      && candidate.protocol === configuredOrigin.protocol
      && candidate.port === configuredOrigin.port;
  } catch {
    return false;
  }
}

export function isTrustedRequestOrigin(request: Request): boolean {
  const origin = request.get("origin");
  if (!origin) return request.get("sec-fetch-site") !== "cross-site";
  if (isTrustedWebOrigin(origin)) return true;
  // The API can serve the built frontend itself. Same-origin requests do not
  // depend on the separate-development-server WEB_URL setting.
  const host = request.get("host");
  if (!host) return false;
  try {
    return new URL(origin).origin === new URL(`${request.protocol}://${host}`).origin;
  } catch {
    return false;
  }
}
