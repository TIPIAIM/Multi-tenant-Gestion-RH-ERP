import assert from "node:assert/strict";
import { test } from "node:test";
import { getNavigationGroups } from "../src/config/navigation.ts";
import { normalizeNavigationSearch, searchNavigationGroups } from "../src/config/navigation-search.ts";

const all = getNavigationGroups("TENANT_ADMIN");
const find = (query: string) => searchNavigationGroups(all, query).flatMap(group => group.items).map(item => item.to);

test("search handles French accents, case and partial labels", () => {
  assert.equal(find("  TACHE  ")[0], "/tasks");
  assert.equal(find("communi")[0], "/piece-transfers");
  assert.equal(find("conges absences")[0], "/leaves");
  assert.equal(normalizeNavigationSearch("  ÉVALUATIONS & RH  "), "evaluations rh");
});

test("search recognizes familiar RH terms and ranks direct labels first", () => {
  assert.equal(find("messagerie")[0], "/piece-transfers");
  assert.equal(find("salaire")[0], "/payroll");
  assert.equal(find("presence")[0], "/attendance");
  assert.equal(find("rapport")[0], "/reports");
  assert.deepEqual(find("inexistantxyz"), []);
});

test("search respects the menu already filtered by account role and enabled features", () => {
  const agent = getNavigationGroups("AGENT");
  assert.deepEqual(searchNavigationGroups(agent, "sauvegarde"), []);
  assert.deepEqual(searchNavigationGroups(agent, "configuration"), []);
  const featureFiltered = agent.map(group => ({ ...group, items: group.items.filter(item => item.to !== "/piece-transfers") })).filter(group => group.items.length);
  assert.deepEqual(searchNavigationGroups(featureFiltered, "messagerie"), []);
  assert.equal(searchNavigationGroups(agent, "tache")[0]?.items[0]?.to, "/tasks");
});

test("clearing the search restores the original ordered groups without mutating them", () => {
  const before = all.map(group => ({ label: group.label, paths: group.items.map(item => item.to) }));
  searchNavigationGroups(all, "rapport");
  const restored = searchNavigationGroups(all, "  ").map(group => ({ label: group.label, paths: group.items.map(item => item.to) }));
  assert.deepEqual(restored, before);
  assert.deepEqual(all.map(group => ({ label: group.label, paths: group.items.map(item => item.to) })), before);
});
