import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { KpiTrackingContent, TrackingMetrics } from "../src/pages/dashboard/KpiTrackingContent";
import { trackingCount, trackingLink, type TrackingSnapshot, type TrackingRow } from "../src/features/dashboard/kpi-tracking";
const row: TrackingRow = { kind: "task", resourceId: "t1", itemId: "k1", title: "Rapport", reference: "T-1", kpiLabel: "Nombre", proofKind: "NUMBER", required: true, state: "SUBMITTED", workStatus: "COMPLETED", done: true, dueAt: "2027-01-01T00:00:00Z", dueState: "DONE", submittedAt: null, ownerName: "Agent" };
const data: TrackingSnapshot = { scope: "service", configured: true, enabled: { tasks: true, roadmaps: true }, generatedAt: "2027-01-02T12:00:00Z", page: 1, limit: 20, total: 2, counts: { MISSING: 0, PENDING_REVIEW: 1, NEEDS_DISCUSSION: 0, VALIDATED: 0, SUBMITTED: 1, OPTIONAL_MISSING: 0, NO_KPI: 0 }, items: [row, { ...row, kind: "roadmap", resourceId: "r1", itemId: "i1", state: "PENDING_REVIEW", workStatus: "DONE", title: "Objectif" }] };
const render = (snapshot: TrackingSnapshot) => renderToStaticMarkup(createElement(MemoryRouter, {}, createElement(KpiTrackingContent, { data: snapshot, onPage: () => {} })));
test("task deposit is not validation; completed work pending review is not overdue; exact links", () => {
  const html = render(data);
  assert.match(html, /Renseigné/); assert.match(html, /À vérifier/); assert.match(html, /Travail terminé/);
  assert.doesNotMatch(html, /En retard|>Validé</);
  assert.match(html, /tasks\?task=t1&amp;kpi=k1/); assert.match(html, /roadmaps\?roadmap=r1&amp;item=i1/);
  assert.equal(trackingLink({ ...row, itemId: null }), "/tasks?task=t1");
  assert.equal(trackingCount(data.counts, "ALL"), 2); assert.equal(trackingCount(data.counts, "ACTION"), 1);
});
test("no data and missing organizational scope have clear states", () => {
  assert.match(render({ ...data, total: 0, items: [] }), /Aucun KPI/);
  assert.match(render({ ...data, configured: false, total: 0, items: [] }), /rattachement organisationnel/);
});
test("task-only account does not show roadmap review summary", () => {
  const html = renderToStaticMarkup(createElement(TrackingMetrics, { data: { ...data, enabled: { tasks: true, roadmaps: false } }, filter: "ALL", onFilter: () => {} }));
  assert.match(html, /Renseignés/); assert.doesNotMatch(html, /À vérifier|Validés|À corriger/);
});
