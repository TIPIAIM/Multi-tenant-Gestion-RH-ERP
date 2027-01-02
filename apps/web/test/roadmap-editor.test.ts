import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RoadmapEditorModal from "../src/pages/roadmaps/RoadmapEditorModal";
import { buildInitialState, createEmptyItem, initialExpandedItem, itemStatus, sanitizeItems } from "../src/pages/roadmaps/roadmap-editor-state";
import type { Roadmap } from "../src/features/roadmaps/roadmap.types";

test("empty objectives are ignored and partially entered objectives remain incomplete", () => {
  const empty = createEmptyItem();
  const partial = { ...createEmptyItem(), description: " À vérifier " };
  const tooShort = { ...createEmptyItem(), title: "Ab", kpiLabel: "1" };
  assert.equal(itemStatus(empty), "empty");
  assert.equal(itemStatus(partial), "incomplete");
  assert.equal(itemStatus(tooShort), "incomplete");
  assert.equal(sanitizeItems([empty, partial, tooShort]).length, 2);
  assert.equal(initialExpandedItem([empty, partial]), empty.localId);
});

test("ready objectives preserve every business field, in order, without accordion metadata", () => {
  const first = { ...createEmptyItem(), title: " Mettre à jour ", kpiLabel: " 100 % ", description: " Livrable ", plannedPeriod: " T1 ", dueDate: "2027-03-31" };
  const second = { ...createEmptyItem(), title: "Publier le bilan", kpiLabel: "Validé" };
  assert.equal(itemStatus(first), "ready");
  assert.equal(initialExpandedItem([first, second]), null);
  assert.deepEqual(sanitizeItems([first, createEmptyItem(), second]), [
    { title: "Mettre à jour", kpiLabel: "100 %", description: "Livrable", plannedPeriod: "T1", dueDate: "2027-03-31" },
    { title: "Publier le bilan", kpiLabel: "Validé", description: undefined, plannedPeriod: undefined, dueDate: undefined },
  ]);
});

const existingRoadmap = {
  calendarYear: 2027, reference: "FR-2027-001", title: "Plan annuel de l'équipe", overview: "Présentation",
  items: [
    { id: "existing-a", title: "Premier objectif", kpiLabel: "Validé", description: "Livrable", plannedPeriod: "T1", dueDate: "2027-03-31T00:00:00.000Z" },
    { id: "existing-b", title: "Deuxième objectif", kpiLabel: "100 %" },
  ],
} as Roadmap;

test("edit mode keeps identifiers and all field values, with completed lines folded", () => {
  const state = buildInitialState(existingRoadmap);
  assert.equal(state.calendarYear, "2027");
  assert.equal(state.items[0].localId, "existing-a");
  assert.equal(state.items[0].dueDate, "2027-03-31");
  assert.equal(state.items[0].description, "Livrable");
  assert.equal(initialExpandedItem(state.items), null);
  const html = renderToStaticMarkup(createElement(RoadmapEditorModal, {
    roadmap: existingRoadmap, isSubmitting: false, errorMessage: null, onClose() {}, async onSave() {},
  }));
  assert.match(html, /Premier objectif/);
  assert.match(html, /Deuxième objectif/);
  assert.match(html, /KPI : Validé/);
  assert.match(html, /aria-expanded="false" aria-controls="roadmap-objective-fields-existing-a"/);
  assert.match(html, /Ajouter une ligne/);
  assert.match(html, /Enregistrer et soumettre/);
});

test("new roadmap opens exactly one objective and retains both save actions", () => {
  const html = renderToStaticMarkup(createElement(RoadmapEditorModal, {
    isSubmitting: false, errorMessage: null, onClose() {}, async onSave() {},
  }));
  assert.match(html, /aria-expanded="true" aria-controls="roadmap-objective-fields-/);
  assert.match(html, /Action \/ objectif/);
  assert.match(html, /KPI attendu/);
  assert.match(html, /Terminer la ligne/);
  assert.match(html, /Ajouter une ligne/);
  assert.match(html, /Enregistrer et soumettre/);
  assert.equal((html.match(/class="roadmap-objective-toggle"/g) || []).length, 1);
});

test("creation exposes no delegation controls, while historical recipients remain read-only", () => {
  const common = { isSubmitting: false, errorMessage: null, onClose() {}, async onSave() {} };
  const html = renderToStaticMarkup(createElement(RoadmapEditorModal, common));
  assert.match(html, /Cette feuille de route est rattachée à votre propre compte/);
  assert.doesNotMatch(html, /Pour un service|Choisir un service|roadmap-recipient-mode|roadmap-assignment-panel/);
  const edit = renderToStaticMarkup(createElement(RoadmapEditorModal, {
    ...common, roadmap: { ...existingRoadmap, assignedToUserId: "chef-a", assignedToName: "Responsable A", assignedServiceName: "Comptabilité", assignedDirectionName: "Finance" },
  }));
  assert.match(edit, /Destinataire historique/);
  assert.match(edit, /Comptabilité/);
  assert.match(edit, /Responsable A/);
  assert.doesNotMatch(edit, /Choisir un service|roadmap-recipient-mode/);
});

test("RH confirmation is presented as automatic validation, while the draft option remains available", () => {
  const html = renderToStaticMarkup(createElement(RoadmapEditorModal, {
    autoApprove: true, isSubmitting: false, errorMessage: null, onClose() {}, async onSave() {},
  }));
  assert.match(html, /Enregistrer et valider/);
  assert.match(html, /Enregistrer le brouillon/);
  assert.doesNotMatch(html, /Enregistrer et soumettre/);
});
