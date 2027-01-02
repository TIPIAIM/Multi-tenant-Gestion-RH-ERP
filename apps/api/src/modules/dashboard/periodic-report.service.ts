import type { TenantDocument } from "../tenants/tenant.types.js";
import { getDashboardPerformance } from "./performance.service.js";
import { sumWork, sumEvaluations } from "./performance.policy.js";
import { PERIODIC_REPORT_BASIS, resolvePerformancePeriod, type ReportQuery } from "./periodic-report.policy.js";

type Snapshot = Awaited<ReturnType<typeof getDashboardPerformance>>;
export type ReportRow = Snapshot["rows"][number];
export const reportScopeLabels = { company: "Entreprise", department: "Département", service: "Service", personal: "Activité personnelle" } as const;

/** Company-level rollups use stable department IDs, not mutable names.
 *  Never roll up other departments for a department or service account. */
export function departmentRollup(rows: ReportRow[]): ReportRow[] {
  const groups = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const id = row.id.split(":")[0] ?? "-";
    const group = groups.get(id) ?? [];
    group.push(row); groups.set(id, group);
  }
  return [...groups].map(([id, group]) => {
    const first = group[0]!;
    return { id, label: first.detail ?? first.label, detail: undefined,
      tasks: first.tasks === null ? null : sumWork(group.flatMap(row => row.tasks ? [row.tasks] : [])),
      roadmaps: first.roadmaps === null ? null : sumWork(group.flatMap(row => row.roadmaps ? [row.roadmaps] : [])),
      evaluations: first.evaluations === null ? null : sumEvaluations(group.flatMap(row => row.evaluations ? [row.evaluations] : [])),
    };
  }).sort((a, b) => a.label.localeCompare(b.label, "fr") || a.id.localeCompare(b.id));
}

export async function getPeriodicPerformanceReport(tenant: TenantDocument, userId: string, query: ReportQuery, now = new Date()) {
  const period = resolvePerformancePeriod(query, now);
  const data = await getDashboardPerformance(tenant, userId, now, period);
  return {
    organization: tenant.name || tenant.legalName || "Organisation",
    period: { kind: period.kind, start: period.start.toISOString().slice(0, 10), end: period.endInclusive },
    generatedAt: data.generatedAt, basis: PERIODIC_REPORT_BASIS, scope: data.scope, configured: data.configured,
    enabled: data.enabled, errors: data.errors, tasks: data.tasks, roadmaps: data.roadmaps, evaluations: data.evaluations,
    departments: data.scope === "company" ? departmentRollup(data.rows) : [],
    rows: data.rows,
  };
}
export type PeriodicReport = Awaited<ReturnType<typeof getPeriodicPerformanceReport>>;
