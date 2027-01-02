import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PeriodicReportContent } from "../src/pages/dashboard/PeriodicReportContent";
import { shiftPeriod, validReportAnchor, reportRate, canOpenPeriodicReport, type PeriodicReport } from "../src/features/dashboard/periodic-report";
const tasks = { total: 8, completed: 6, overdue: 1, dueSoon: 0, blocked: 0, kpiTotal: 5, kpiDone: 3, kpiPending: 0, kpiDiscussion: 0 };
const report: PeriodicReport = { organization: "Entreprise", period: { kind: "month", start: "2027-01-01", end: "2027-01-31" }, generatedAt: "2027-01-02T12:00:00Z", basis: "États constatés à la génération.", scope: "company", configured: true, enabled: { tasks: true, roadmaps: false, evaluations: false }, errors: [], tasks, roadmaps: null, evaluations: null, departments: [{ id: "department", label: "Département A", tasks, roadmaps: null, evaluations: null }], rows: [{ id: "service", label: "Service A", detail: "Département A", tasks, roadmaps: null, evaluations: null }] };
const render = (data: PeriodicReport) => renderToStaticMarkup(createElement(PeriodicReportContent, { data }));
test("period navigation crosses month, quarter, year and ISO week boundaries without date drift", () => {
  assert.equal(shiftPeriod("2027-01-31", "month", 1), "2027-02-01");
  assert.equal(shiftPeriod("2027-01-02", "week", 1), "2027-01-04");
  assert.equal(shiftPeriod("2027-01-02", "week", -1), "2026-12-21");
  assert.equal(shiftPeriod("2027-12-31", "quarter", 1), "2028-01-01");
  assert.equal(shiftPeriod("2027-01-02", "year", -1), "2026-01-01");
  assert.equal(validReportAnchor("2028-02-29"), true); assert.equal(validReportAnchor("2027-02-29"), false);
  assert.equal(reportRate(0, 0), "—"); assert.equal(reportRate(6, 8), "75 %");
});
test("company report has department totals, period context and no unauthorized sources", () => {
  const html = render(report);
  assert.match(html, /75 %/); assert.match(html, /Département A/); assert.match(html, /Par département/);
  assert.doesNotMatch(html, /Service A|KPI objectifs validés|Évaluations validées RH/);
});
test("service report has only authorized agents and partial report state", () => {
  const html = render({ ...report, scope: "service", errors: ["roadmaps"], rows: [{ id: "agent", label: "Agent autorisé", tasks, roadmaps: null, evaluations: null }] });
  assert.match(html, /Par agent du service/); assert.match(html, /Agent autorisé/); assert.match(html, /Rapport partiel/);
  assert.doesNotMatch(html, /Département A|Service A/);
  assert.match(render({ ...report, configured: false }), /rattachement organisationnel/);
});

test("periodic report shortcut follows reports, dashboard, feature and source entitlements", () => {
  const flags = { agents: true, attendance: true, leave: true, tasks: true, roadmaps: true, evaluations: true, reports: true, documents: true, payroll: true, recruitment: true, training: true };
  for (const role of ["TENANT_ADMIN", "RH_MANAGER", "DIRECTION", "SERVICE_MANAGER"] as const) assert.equal(canOpenPeriodicReport(role, flags, {}), true);
  assert.equal(canOpenPeriodicReport("AGENT", flags, {}), false);
  assert.equal(canOpenPeriodicReport("TENANT_ADMIN", { ...flags, reports: false }, {}), false);
  assert.equal(canOpenPeriodicReport("TENANT_ADMIN", flags, { reports: false }), false);
  assert.equal(canOpenPeriodicReport("TENANT_ADMIN", flags, { dashboard: false }), false);
  assert.equal(canOpenPeriodicReport("TENANT_ADMIN", flags, { tasks: false, roadmaps: false, evaluations: false }), false);
  assert.equal(canOpenPeriodicReport("TENANT_ADMIN", undefined, {}), false);
});