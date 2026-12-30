/** Drill-down links carry only validated filters, never tenant or user identifiers. */
export function dashboardLink(path: string, filters: Record<string, string> = {}) {
  return `${path}?${new URLSearchParams({ dash: "1", ...filters })}`;
}

function currentSearch() {
  return typeof window === "undefined" ? "" : window.location.search;
}

export function isDashboardLink(search = currentSearch()) {
  return new URLSearchParams(search).get("dash") === "1";
}

export function dashboardFilter<T extends string>(key: string, allowed: readonly T[], search = currentSearch()): T | "" {
  if (!isDashboardLink(search)) return "";
  const value = new URLSearchParams(search).get(key);
  return allowed.find((item) => item === value) ?? "";
}

function validDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function dashboardDateRange(search = currentSearch()) {
  if (!isDashboardLink(search)) return undefined;
  const params = new URLSearchParams(search);
  const dateFrom = params.get("from"), dateTo = params.get("to");
  if (!validDate(dateFrom) || !validDate(dateTo)) return undefined;
  const span = Date.parse(dateTo) - Date.parse(dateFrom);
  return span >= 0 && span <= 30 * 86_400_000 ? { dateFrom, dateTo } : undefined;
}

export function dashboardMonth(search = currentSearch()) {
  if (!isDashboardLink(search)) return undefined;
  const value = new URLSearchParams(search).get("period");
  return value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : undefined;
}

export function dashboardYear(search = currentSearch()) {
  if (!isDashboardLink(search)) return "";
  const value = new URLSearchParams(search).get("year");
  return value && /^(19\d{2}|20\d{2}|21\d{2})$/.test(value) ? value : "";
}
