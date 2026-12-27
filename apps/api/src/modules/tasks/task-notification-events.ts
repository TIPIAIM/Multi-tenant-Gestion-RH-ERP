import { EventEmitter } from "node:events";
import type { Response } from "express";
import { performanceConfig } from "../../config/performance.js";



// Les événements ne contiennent aucune tâche ni identité : ils invitent à relire l'API protégée.
const events = new EventEmitter();
events.setMaxListeners(0);
const streams = new Set<Response>();
const accounts = new Map<string, number>();

export function closeTaskNotificationStreams(): void {
  for (const response of streams) response.end();
  streams.clear();
}

export function publishTaskNotificationChange(tenantId: string): void {
  events.emit(`tenant:${tenantId}`);
}

export function openTaskNotificationStream(tenantId: string, userId: string, response: Response): void {
  if (response.destroyed || response.writableEnded) return;
  const accountKey = JSON.stringify([tenantId, userId]);
  const config = performanceConfig();
  const accountCount = accounts.get(accountKey) ?? 0;
  if (streams.size >= config.maxStreams || accountCount >= config.maxStreamsPerAccount) {
    response.setHeader("Retry-After", "30");
    response.status(503).json({ success: false, error: {
      code: "NOTIFICATION_STREAM_BUSY",
      message: "Flux temporairement indisponible. Les notifications restent accessibles.",
    } });
    return;
  }
  streams.add(response);
  accounts.set(accountKey, accountCount + 1);
  response.status(200);
  response.setHeader("Content-Type", "text/event-stream");
  response.setHeader("Cache-Control", "no-cache, no-transform");
  response.setHeader("Connection", "keep-alive");
  response.setHeader("X-Accel-Buffering", "no");
  const write = (chunk: string) => {
    if (!response.destroyed && !response.writableEnded) {
      // The event only invalidates a query. Disconnect slow clients instead of
      // buffering indefinitely; reconnect / polling will retrieve current state.
      try { if (!response.write(chunk)) response.destroy(); }
      catch { response.destroy(); }
    }
  };
  const send = () => write("event: tasks-changed\ndata: {}\n\n");
  events.on(`tenant:${tenantId}`, send);
  const heartbeat = setInterval(() => {
    write(": heartbeat\n\n");
  }, 20_000);
  // Une reconnexion périodique refait les contrôles d'authentification et du module.
  const lifetime = setTimeout(() => response.end(), 5 * 60_000);
  response.once("close", () => {
    streams.delete(response);
    const remaining = (accounts.get(accountKey) ?? 1) - 1;
    if (remaining <= 0) accounts.delete(accountKey);
    else accounts.set(accountKey, remaining);
    clearInterval(heartbeat);
    clearTimeout(lifetime);
    events.off(`tenant:${tenantId}`, send);
  });
  response.on("error", () => response.destroy());
  response.flushHeaders();
  write("retry: 5000\n\n");
  send();
}
