import { randomUUID } from "node:crypto";

export type PerformanceSample = {
  at: string; intervalSeconds: number; completed: number; failures: number; rejected: number;
  aborted: number; active: number; peakConcurrent: number; streams: number; peakStreams: number;
  p95Ms: number | null; requestsPerSecond: number; rssMb: number; heapUsedMb: number;
  cpuPercentOneCore: number; eventLoopP95Ms: number; memoryLimitMb: number | null;
};
export const incidentCodes = ["DATABASE", "LATENCY", "ERROR_RATE", "SATURATION", "EVENT_LOOP", "MEMORY"] as const;
export type IncidentCode = typeof incidentCodes[number];
export type TechnicalIncident = { _id: string; instanceId: string; code: IncidentCode;
  transition: "OPENED" | "RECOVERED"; occurredAt: Date; value?: number };
type IncidentState = { active: boolean; bad: number; good: number; value?: number };

/** Bounded process-level measurements; never stores URLs, request data or user identifiers. */
export class SupervisionTelemetry {
  private readonly instanceId = randomUUID();
  private readonly samples: PerformanceSample[] = [];
  private readonly pending: TechnicalIncident[] = [];
  private readonly states = new Map<IncidentCode, IncidentState>();
  private dropped = 0;

  private observe(code: IncidentCode, bad: boolean | null, at: Date, value?: number, consecutive = 2) {
    if (bad === null) { const state = this.states.get(code); if (state) { state.bad = 0; state.good = 0; } return; }
    const state = this.states.get(code) ?? { active: false, bad: 0, good: 0 };
    state.value = value;
    state.bad = bad ? Math.min(consecutive, state.bad + 1) : 0;
    state.good = bad ? 0 : Math.min(consecutive, state.good + 1);
    if ((!state.active && state.bad >= consecutive) || (state.active && state.good >= consecutive)) {
      state.active = bad;
      if (this.pending.length >= 100) { this.pending.shift(); this.dropped++; }
      this.pending.push({ _id: randomUUID(), instanceId: this.instanceId, code,
        transition: bad ? "OPENED" : "RECOVERED", occurredAt: at, ...(value !== undefined ? { value } : {}) });
    }
    this.states.set(code, state);
  }

  record(sample: PerformanceSample) {
    this.samples.push(sample);
    if (this.samples.length > 60) this.samples.shift();
    const at = new Date(sample.at), sufficient = sample.completed >= 20;
    const errorRate = sample.completed ? 100 * sample.failures / sample.completed : 0;
    const memoryPct = sample.memoryLimitMb && sample.memoryLimitMb > 0 ? 100 * sample.rssMb / sample.memoryLimitMb : null;
    this.observe("LATENCY", sufficient && sample.p95Ms !== null ? sample.p95Ms >= 1000 : null, at, sample.p95Ms ?? undefined);
    this.observe("ERROR_RATE", sufficient ? errorRate >= 5 && sample.failures >= 3 : null, at, Math.round(errorRate * 10) / 10);
    this.observe("SATURATION", sufficient ? sample.rejected >= 3 : null, at, sample.rejected);
    this.observe("EVENT_LOOP", sample.eventLoopP95Ms >= 100, at, sample.eventLoopP95Ms);
    this.observe("MEMORY", memoryPct === null ? null : memoryPct >= 80, at, memoryPct === null ? undefined : Math.round(memoryPct));
  }

  database(ready: boolean, at = new Date()) { this.observe("DATABASE", !ready, at, undefined, 1); }
  batch() { return this.pending.slice(0, 30); }
  acknowledge(ids: ReadonlySet<string>) {
    for (let i = this.pending.length - 1; i >= 0; i--) if (ids.has(this.pending[i]!._id)) this.pending.splice(i, 1);
  }
  overview() { return { samples: [...this.samples], latest: this.samples.at(-1) ?? null,
    active: [...this.states].filter(([, s]) => s.active).map(([code, s]) => ({ code, value: s.value ?? null })),
    pending: this.pending.length, dropped: this.dropped }; }
}
export const supervisionTelemetry = new SupervisionTelemetry();
