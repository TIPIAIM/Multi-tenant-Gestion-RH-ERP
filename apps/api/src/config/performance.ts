function boundedInteger(value: string | undefined, fallback: number, min: number, max: number, name: string): number {
  if (value === undefined || value.trim() === "") return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`${name} doit être un entier compris entre ${min} et ${max}.`);
  }
  return number;
}

/** Conservative per-instance defaults; tune using staging measurements. */
export function performanceConfig(source: NodeJS.ProcessEnv = process.env) {
  return {
    mongoPoolSize: boundedInteger(source.MONGO_MAX_POOL_SIZE, 20, 5, 100, "MONGO_MAX_POOL_SIZE"),
    mongoWaitMs: boundedInteger(source.MONGO_WAIT_QUEUE_TIMEOUT_MS, 5000, 1000, 30000, "MONGO_WAIT_QUEUE_TIMEOUT_MS"),
    maxStreams: boundedInteger(source.API_MAX_NOTIFICATION_STREAMS, 150, 10, 2000, "API_MAX_NOTIFICATION_STREAMS"),
    maxStreamsPerAccount: boundedInteger(source.API_MAX_STREAMS_PER_ACCOUNT, 4, 1, 20, "API_MAX_STREAMS_PER_ACCOUNT"),
    metricsIntervalMs: boundedInteger(source.API_METRICS_INTERVAL_MS, 60000, 10000, 300000, "API_METRICS_INTERVAL_MS"),
  };
}
