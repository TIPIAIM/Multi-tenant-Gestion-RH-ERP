export type DatabaseStatus = { state: number; status: string };
export type ReadinessResult = { ready: boolean; database: DatabaseStatus & { reachable: boolean } };

/** Coalesce health probes and reuse their results briefly to avoid flooding MongoDB. */
export function createReadinessCheck(
  getStatus: () => DatabaseStatus,
  ping: () => Promise<unknown>,
  cacheMs = 5_000,
  now: () => number = Date.now,
) {
  let cached: { result: ReadinessResult; expiresAt: number } | undefined;
  let pending: Promise<ReadinessResult> | undefined;
  return async (): Promise<ReadinessResult> => {
    const status = getStatus();
    if (status.state !== 1) {
      cached = undefined;
      return { ready: false, database: { ...status, reachable: false } };
    }
    if (cached && cached.expiresAt > now()) return cached.result;
    if (pending) return pending;
    pending = (async () => {
      let reachable = false;
      try { await ping(); reachable = true; } catch { /* never expose connection details */ }
      const current = getStatus();
      const ready = reachable && current.state === 1;
      const result = { ready, database: { ...current, reachable: ready } };
      if (current.state === 1) cached = { result, expiresAt: now() + cacheMs };
      return result;
    })().finally(() => { pending = undefined; });
    return pending;
  };
}
