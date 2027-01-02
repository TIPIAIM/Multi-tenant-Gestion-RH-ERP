import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { completionRate, dueItemLink, sumOverdue, sumUpcoming, type PerformanceSnapshot, type WorkCounts } from "../src/features/dashboard/performance";
import { PerformanceContent } from "../src/pages/dashboard/PerformanceContent";

const work: WorkCounts = { total: 8, completed: 6, overdue: 1, dueSoon: 1, blocked: 0, kpiTotal: 5, kpiDone: 3, kpiPending: 0, kpiDiscussion: 0 };
const base: PerformanceSnapshot = { generatedAt: "2027-01-02T12:00:00Z", scope: "personal", configured: true, enabled: { tasks: true, roadmaps: false, evaluations: false }, errors: [], tasks: work, roadmaps: null, evaluations: null, rows: [], overdue: [{ kind: "task", resourceId: "task-id", title: "Préparer rapport", reference: "TASK-1", dueAt: "2027-01-01T00:00:00Z" }], upcoming: [] };
test("no eligible data is not reported as zero percent; exact record links are retained", () => {
  assert.equal(completionRate(0, 0), null); assert.equal(completionRate(0, 3), 0); assert.equal(completionRate(6, 8), 75);
  assert.equal(sumOverdue(base), 1); assert.equal(sumUpcoming(base), 1);
  assert.equal(dueItemLink(base.overdue[0]!), "/tasks?task=task-id");
  assert.equal(dueItemLink({ kind: "roadmap", resourceId: "a b", itemId: "c/d", title: "Objectif", reference: "R", dueAt: base.generatedAt }), "/roadmaps?roadmap=a%20b&item=c%2Fd");
});
const render = (data: PerformanceSnapshot) => renderToStaticMarkup(createElement(MemoryRouter, {}, createElement(PerformanceContent, { data })));
test("personal view shows authorized metrics and direct deadlines, not the disabled modules or other agents", () => {
  const html = render(base);
  assert.match(html, /75 %/); assert.match(html, /KPI obligatoires des tâches déposés/);
  assert.match(html, /Préparer rapport/); assert.match(html, /tasks\?task=task-id/);
  assert.doesNotMatch(html, /Objectifs réalisés|Évaluations validées RH|Résultats par agent/);
});
test("service view has scoped agent results and separates completed objectives from validated KPI", () => {
  const roadmap = { ...work, total: 6, completed: 4, kpiTotal: 6, kpiDone: 2, kpiPending: 2 };
  const html = render({ ...base, scope: "service", roadmaps: roadmap, enabled: { ...base.enabled, roadmaps: true }, rows: [{ id: "agent", label: "Agent autorisé", tasks: work, roadmaps: roadmap, evaluations: null }] });
  assert.match(html, /Résultats par agent/); assert.match(html, /Agent autorisé/); assert.match(html, /KPI des objectifs validés/); assert.match(html, /2 à vérifier/);
  assert.match(html, /67 %/); assert.match(html, /33 %/);
});

