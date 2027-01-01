import { z } from "zod";
import type { SavedResourceUsage } from "./saas-resource-usage.policy.js";

export const MIB = 1024 ** 2;
export const PROFITABILITY_FRESH_MS = 3600_000;
const cost = z.number().int().min(0).max(42_480_000_000).nullable();
const capacity = z.number().int().min(1).max(1_048_576).nullable();
const growth = z.number().int().min(0).max(10_000).nullable();
export const profitabilitySettingsInput = z.object({
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
  hostingGnf: cost, mongoGnf: cost, cloudGnf: cost,
  mongoCapacityMiB: capacity, cloudCapacityMiB: capacity,
  mongoGrowthBps: growth, cloudGrowthBps: growth,
}).strict();
export type ProfitabilitySettings = z.infer<typeof profitabilitySettingsInput>;
export const defaultProfitabilitySettings = (): ProfitabilitySettings => ({ revision: 0, hostingGnf: null, mongoGnf: null, cloudGnf: null,
  mongoCapacityMiB: null, cloudCapacityMiB: null, mongoGrowthBps: null, cloudGrowthBps: null });
export const profitabilityQuery = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1), q: z.string().trim().max(80).default(""),
  sort: z.enum(["cost", "margin", "mongo", "cloud", "mrr", "name"]).default("cost"), filter: z.enum(["ALL", "VIP", "LOSS", "QUOTA", "INCOMPLETE"]).default("ALL") }).strict();

export type CompanyCostInput = { id: string; name: string; planName: string; licenseKind: string | null; activePaid: boolean; status: string;
  mrrGnf: number | null; cashHtGnf: number; unallocatedCount: number; mongoLimitMiB: number | null; cloudLimitMiB: number | null };

const goodBytes = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
export function sourceUsage(snapshot: SavedResourceUsage | null, kind: "mongo" | "cloud", now: number) {
  const source = snapshot?.[kind], batch = source?.snapshot;
  const timestamp = batch ? Date.parse(batch.asOf) : NaN;
  const fresh = source?.state === "OK" && Number.isFinite(timestamp) && timestamp <= now + 60_000 && now - timestamp <= PROFITABILITY_FRESH_MS && goodBytes(batch?.total.bytes);
  const rows = new Map<string, number>();
  if (batch) for (const [id, volume] of batch.rows) if (goodBytes(volume.bytes)) rows.set(id, volume.bytes);
  // Refuse an internally inconsistent snapshot rather than over-allocate a provider bill.
  const totalBytes = goodBytes(batch?.total.bytes) ? batch.total.bytes : null;
  const consistent = totalBytes !== null && [...rows.values()].reduce((sum, value) => sum + value, 0) <= totalBytes;
  return { state: source?.state ?? "NOT_MEASURED", asOf: batch?.asOf ?? null, totalBytes, fresh: !!fresh && consistent, rows };
}
type Usage = ReturnType<typeof sourceUsage>;
export function allocateProvider(costGnf: number | null, usage: Usage, id: string): number | null {
  if (costGnf === null) return null;
  if (costGnf === 0) return 0; // A deliberately configured free plan, not an invented amount.
  const bytes = usage.rows.get(id);
  if (!usage.fresh || bytes === undefined || usage.totalBytes === null) return null;
  if (usage.totalBytes === 0) return 0;
  return Math.floor(costGnf * (bytes / usage.totalBytes));
}
const allKnown = (values: (number | null)[]) => values.every(value => value !== null) ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
function quotaPercent(use: Usage, id: string, limit: number | null) {
  const value = use.rows.get(id);
  return use.fresh && value !== undefined && limit !== null && limit > 0 ? value / (limit * MIB) * 100 : null;
}
export function capacityScenario(usage: Usage, limitMiB: number | null, growthBps: number | null) {
  const current = usage.totalBytes, fresh = usage.fresh, cap = limitMiB === null ? null : limitMiB * MIB;
  const projections = [3, 6, 12].map(month => {
    const bytes = fresh && current !== null && growthBps !== null ? Math.round(current * (1 + growthBps / 10_000) ** month) : null;
    return { month, bytes: goodBytes(bytes) ? bytes : null };
  });
  let saturationMonth: number | null = null;
  if (fresh && current !== null && cap !== null) {
    if (current >= cap) saturationMonth = 0;
    else if (growthBps !== null && growthBps > 0 && current > 0) {
      for (let month = 1; month <= 12; month++) if (current * (1 + growthBps / 10_000) ** month >= cap) { saturationMonth = month; break; }
    }
  }
  return { state: usage.state, asOf: usage.asOf, fresh, totalBytes: current, capacityMiB: limitMiB, growthBps, projections, saturationMonth };
}

export function analyseProfitability(companies: CompanyCostInput[], settings: ProfitabilitySettings, snapshot: SavedResourceUsage | null, now: number) {
  const mongo = sourceUsage(snapshot, "mongo", now), cloud = sourceUsage(snapshot, "cloud", now);
  const hosting = settings.hostingGnf === null ? null : companies.length ? Math.floor(settings.hostingGnf / companies.length) : 0;
  const rows = companies.map(company => {
    const mongoCostGnf = allocateProvider(settings.mongoGnf, mongo, company.id), cloudCostGnf = allocateProvider(settings.cloudGnf, cloud, company.id);
    const costGnf = allKnown([hosting, mongoCostGnf, cloudCostGnf]);
    const marginGnf = company.mrrGnf === null || costGnf === null ? null : company.mrrGnf - costGnf;
    const mongoPercent = quotaPercent(mongo, company.id, company.mongoLimitMiB), cloudPercent = quotaPercent(cloud, company.id, company.cloudLimitMiB);
    return { ...company, hostingGnf: hosting, mongoCostGnf, cloudCostGnf, costGnf, marginGnf,
      marginRate: marginGnf !== null && company.mrrGnf !== null && company.mrrGnf > 0 ? Math.round(marginGnf / company.mrrGnf * 1000) / 10 : null,
      mongoBytes: mongo.rows.get(company.id) ?? null, cloudBytes: cloud.rows.get(company.id) ?? null, mongoPercent, cloudPercent,
      quotaReview: Math.max(mongoPercent ?? -1, cloudPercent ?? -1) >= 85 };
  });
  const configuredCostGnf = allKnown([settings.hostingGnf, settings.mongoGnf, settings.cloudGnf]);
  const mrrGnf = allKnown(rows.map(r => r.mrrGnf)), allocatedCostGnf = allKnown(rows.map(r => r.costGnf));
  const remainder = (budget: number | null, allocations: (number | null)[], valid: boolean) => budget === null || !valid ? null : Math.max(0, budget - sum(allocations.map(value => value ?? 0)));
  const unallocated = { hostingGnf: remainder(settings.hostingGnf, rows.map(r => r.hostingGnf), true),
    mongoGnf: remainder(settings.mongoGnf, rows.map(r => r.mongoCostGnf), mongo.fresh || settings.mongoGnf === 0),
    cloudGnf: remainder(settings.cloudGnf, rows.map(r => r.cloudCostGnf), cloud.fresh || settings.cloudGnf === 0) };
  return { rows, summary: { companies: rows.length, vip: rows.filter(r => r.licenseKind === "VIP").length, mrrGnf, configuredCostGnf, allocatedCostGnf,
    balanceGnf: mrrGnf === null || configuredCostGnf === null ? null : mrrGnf - configuredCostGnf,
    cashHtGnf: sum(rows.map(r => r.cashHtGnf)), unallocatedCount: sum(rows.map(r => r.unallocatedCount)),
    lossCount: rows.filter(r => r.marginGnf !== null && r.marginGnf < 0).length, quotaCount: rows.filter(r => r.quotaReview).length,
    incompleteCount: rows.filter(r => r.marginGnf === null).length, unallocated },
    capacity: { mongo: capacityScenario(mongo, settings.mongoCapacityMiB, settings.mongoGrowthBps), cloud: capacityScenario(cloud, settings.cloudCapacityMiB, settings.cloudGrowthBps) } };
}

type Row = ReturnType<typeof analyseProfitability>["rows"][number];
export function selectProfitabilityRows(rows: Row[], input: z.infer<typeof profitabilityQuery>) {
  const term = input.q.toLocaleLowerCase("fr");
  const filtered = rows.filter(r => (r.name.toLocaleLowerCase("fr").includes(term) || r.planName.toLocaleLowerCase("fr").includes(term)) && (
    input.filter === "ALL" || input.filter === "VIP" && r.licenseKind === "VIP" || input.filter === "LOSS" && r.marginGnf !== null && r.marginGnf < 0 ||
    input.filter === "QUOTA" && r.quotaReview || input.filter === "INCOMPLETE" && r.marginGnf === null));
  const value = (r: Row) => input.sort === "mongo" ? r.mongoBytes : input.sort === "cloud" ? r.cloudBytes : input.sort === "mrr" ? r.mrrGnf : input.sort === "margin" ? r.marginGnf : r.costGnf;
  filtered.sort((a, b) => {
    if (input.sort !== "name") { const x = value(a), y = value(b); if (x === null && y !== null) return 1; if (y === null && x !== null) return -1;
      if (x !== null && y !== null && x !== y) return input.sort === "margin" ? x - y : y - x; }
    return a.name.localeCompare(b.name, "fr") || a.id.localeCompare(b.id);
  });
  const limit = 20;
  return { items: filtered.slice((input.page - 1) * limit, input.page * limit), total: filtered.length, page: input.page, limit };
}
