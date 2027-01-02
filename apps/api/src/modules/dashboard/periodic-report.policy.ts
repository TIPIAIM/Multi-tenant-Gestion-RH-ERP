import { z } from "zod";

export const reportPeriods = ["week", "month", "quarter", "year"] as const;
export type ReportPeriod = typeof reportPeriods[number];
export type PerformancePeriod = { kind: ReportPeriod; start: Date; endExclusive: Date; endInclusive: string };

export function isCalendarDate(value: string) {
  if (!/^(20\d{2}|21\d{2}|2200)-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === value;
}
export const reportQuerySchema = z.object({
  period: z.enum(reportPeriods).default("month"),
  anchor: z.string().refine(isCalendarDate, "Date de référence invalide.").optional(),
}).strict();
export const reportExportSchema = reportQuerySchema.extend({ format: z.enum(["pdf", "csv"]) });
export type ReportQuery = z.infer<typeof reportQuerySchema>;

export function resolvePerformancePeriod(query: ReportQuery, now = new Date()): PerformancePeriod {
  const date = query.anchor ? new Date(query.anchor + "T00:00:00.000Z") : now;
  const year = date.getUTCFullYear(), month = date.getUTCMonth();
  let start: Date, endExclusive: Date;
  if (query.period === "week") {
    const monday = date.getUTCDate() - (date.getUTCDay() + 6) % 7;
    start = new Date(Date.UTC(year, month, monday));
    endExclusive = new Date(Date.UTC(year, month, monday + 7));
  } else {
    const months = query.period === "year" ? 12 : query.period === "quarter" ? 3 : 1;
    const first = Math.floor(month / months) * months;
    start = new Date(Date.UTC(year, first, 1));
    endExclusive = new Date(Date.UTC(year, first + months, 1));
  }
  return { kind: query.period, start, endExclusive, endInclusive: new Date(+endExclusive - 86_400_000).toISOString().slice(0, 10) };
}

export const PERIODIC_REPORT_BASIS = "Tâches et objectifs dont l’échéance se situe dans la période ; évaluations dont la période se termine dans cet intervalle. Les états, rattachements et KPI sont ceux constatés à la génération (pas un historique figé). Les travaux sans échéance, les tâches annulées, les feuilles de route non approuvées et les évaluations archivées sont exclus.";
export const reportPeriodLabels: Record<ReportPeriod, string> = { week: "Hebdomadaire", month: "Mensuel", quarter: "Trimestriel", year: "Annuel" };
