import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { performanceConfig } from "../config/performance.js";
import type { PerformanceSample } from "./supervision-telemetry.js";

// Fixed histogram: constant memory, regardless of request volume or tenant count.
const bounds = [5, 10, 25, 50, 100, 200, 300, 500, 750, 1000, 2000, 3000, 5000, 10000, 30000, 60000];

export class RequestMetrics {
  private histogram = new Array<number>(bounds.length + 1).fill(0);
  private active = 0;
  private streams = 0;
  private peak = 0;
  private peakStreams = 0;
  private completed = 0;
  private failures = 0;
  private aborted = 0;
  private rejected = 0;
  private streamDisconnects = 0;
  private streamRejected = 0;
  private maxMs = 0;

  begin(stream = false) {
    if (stream) this.peakStreams = Math.max(this.peakStreams, ++this.streams);
    else this.peak = Math.max(this.peak, ++this.active);
    let ended = false;
    return (durationMs: number, status: number, aborted = false) => {
      if (ended) return;
      ended = true;
      if (stream) this.streams--;
      else this.active--;
      if (stream) {
        if (aborted) this.streamDisconnects++;
        else if (status >= 400) this.streamRejected++;
        return;
      }
      if (aborted) { this.aborted++; return; }
      if (status >= 500) this.failures++;
      if (status === 429 || status === 503) this.rejected++;
      // Long-lived streams are counted separately from normal HTTP latency.
      this.completed++;
      this.maxMs = Math.max(this.maxMs, durationMs);
      const index = bounds.findIndex(bound => durationMs <= bound);
      const bucket = index < 0 ? bounds.length : index;
      this.histogram[bucket] = (this.histogram[bucket] ?? 0) + 1;
    };
  }

  snapshotAndReset() {
    const percentile = (fraction: number): number | null => {
      if (!this.completed) return null;
      const rank = Math.ceil(this.completed * fraction);
      let count = 0;
      for (let i = 0; i < this.histogram.length; i++) {
        count += this.histogram[i] ?? 0;
        if (count >= rank) return Math.min(bounds[i] ?? this.maxMs, this.maxMs);
      }
      return null;
    };
    const result = {
      completed: this.completed, failures: this.failures, rejected: this.rejected,
      aborted: this.aborted, active: this.active, peakConcurrent: this.peak,
      streams: this.streams, peakStreams: this.peakStreams,
      streamDisconnects: this.streamDisconnects, streamRejected: this.streamRejected,
      p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99),
      maxMs: this.completed ? Math.round(this.maxMs) : null,
    };
    this.histogram.fill(0);
    this.completed = this.failures = this.aborted = this.rejected = this.maxMs = 0;
    this.streamDisconnects = this.streamRejected = 0;
    this.peak = this.active;
    this.peakStreams = this.streams;
    return result;
  }
}

export const requestMetrics = new RequestMetrics();

export function startPerformanceMonitoring(onSample?: (sample: PerformanceSample) => void): () => void {
  const interval = performanceConfig().metricsIntervalMs;
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  let last = performance.now();
  let previousCpu = process.cpuUsage();
  const timer = setInterval(() => {
    const now = performance.now();
    const cpu = process.cpuUsage(previousCpu);
    previousCpu = process.cpuUsage();
    const elapsedMs = Math.max(now - last, 1);
    last = now;
    const memory = process.memoryUsage();
    const mb = (bytes: number) => Math.round(bytes / 1048576 * 10) / 10;
    const stats = requestMetrics.snapshotAndReset();
    const limit = process.constrainedMemory?.() ?? 0;
    const sample = {
      at: new Date().toISOString(), intervalSeconds: Math.round(elapsedMs / 1000),
      ...stats, requestsPerSecond: Math.round(stats.completed / elapsedMs * 10000) / 10,
      rssMb: mb(memory.rss), heapUsedMb: mb(memory.heapUsed), externalMb: mb(memory.external),
      cpuPercentOneCore: Math.round((cpu.user + cpu.system) / elapsedMs / 10),
      eventLoopP95Ms: Math.round(loop.percentile(95) / 1e6),
      memoryLimitMb: limit > 0 ? mb(limit) : null,
    };
    console.log(JSON.stringify({ event: "api_performance", ...sample }));
    try { onSample?.(sample); } catch { console.warn("[Supervision] Mesure non enregistree."); }
    loop.reset();
  }, interval);
  timer.unref();
  return () => { clearInterval(timer); loop.disable(); };
}
