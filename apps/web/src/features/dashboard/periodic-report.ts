import { canAccessModulePath } from "../../config/navigation";
import type { UserRole } from "../auth/auth.types";
import { isModuleAllowedForPath, type ModuleAccess } from "../saas/module-access";
import type { FeatureFlagSettings } from "../settings/settings.types";
import type { PerformanceRow, PerformanceSnapshot } from "./performance";
export const reportPeriods = ["week", "month", "quarter", "year"] as const;
export type ReportPeriod = typeof reportPeriods[number];
export const periodicLabels: Record<ReportPeriod, string> = { week: "Semaine", month: "Mois", quarter: "Trimestre", year: "Année" };
export type PeriodicReport = Pick<PerformanceSnapshot, "generatedAt" | "scope" | "configured" | "enabled" | "errors" | "tasks" | "roadmaps" | "evaluations" | "rows"> & {
  organization: string;
  period: { kind: ReportPeriod; start: string; end: string };
  basis: string; departments: PerformanceRow[];
};
export const calendarDate = (value = new Date()) => value.toISOString().slice(0, 10);
export function shiftPeriod(anchor: string, period: ReportPeriod, offset: -1 | 1) {
  const date = new Date(anchor + "T00:00:00Z");
  if (!Number.isFinite(+date)) return calendarDate();
  const year = date.getUTCFullYear(), month = date.getUTCMonth();
  if (period === "week") {
    const monday = date.getUTCDate() - (date.getUTCDay() + 6) % 7;
    return calendarDate(new Date(Date.UTC(year, month, monday + 7 * offset)));
  }
  const step = period === "year" ? 12 : period === "quarter" ? 3 : 1;
  return calendarDate(new Date(Date.UTC(year, Math.floor(month / step) * step + offset * step, 1)));
}
export function validReportAnchor(value: string) {
  if (!/^(20\d{2}|21\d{2}|2200)-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return Number.isFinite(+parsed) && calendarDate(parsed) === value;
}
export const reportDateLabel = (value: string) => new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));
export function reportRate(done: number, total: number) { return total ? Math.round(100 * done / total) + " %" : "—"; }


/** The shortcut and dashboard tab share the same role, feature and licence checks. */
export function canOpenPeriodicReport(role: UserRole, flags: FeatureFlagSettings | undefined, modules?: Partial<ModuleAccess> | null) {
  return Boolean(flags?.reports && canAccessModulePath(role, "/reports") &&
    canAccessModulePath(role, "/dashboard") && isModuleAllowedForPath("/dashboard", modules) &&
    isModuleAllowedForPath("/reports", modules) &&
    (["tasks", "roadmaps", "evaluations"] as const).some(module =>
      flags[module] && canAccessModulePath(role, "/" + module) && isModuleAllowedForPath("/" + module, modules)));
}