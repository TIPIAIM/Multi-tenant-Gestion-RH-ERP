import { test } from "node:test";
import assert from "node:assert/strict";
import { isModuleAllowedForPath, isFeatureAllowed, managedModules, type ModuleAccess } from "../src/features/saas/module-access";
import { getNavigationGroups, firstAvailableModule, getAccessibleNavigationGroups } from "../src/config/navigation";
import { resolveSaasRoute } from "../src/features/saas/saas-route";

test("tenant navigation hides manual backups by default and respects individual authorizations", () => {
  assert.equal(isModuleAllowedForPath("/backups"), false);
  assert.equal(isModuleAllowedForPath("/BACKUPS/details", { backups: true }), true);
  assert.equal(isModuleAllowedForPath("/payroll", { payroll: false }), false);
  assert.equal(isFeatureAllowed("training", { trainings: false }), false);
  assert.equal(isModuleAllowedForPath("/recruitment"), true);
  assert.equal(isModuleAllowedForPath("/tasks", { backups: false }), true);
  assert.equal(isModuleAllowedForPath("/audit", { backups: false }), true);
  assert.equal(isModuleAllowedForPath("/abonnement"), true);
  assert.equal(isModuleAllowedForPath("/abonnement", { abonnement: false }), false);
  assert.ok(!getAccessibleNavigationGroups("TENANT_ADMIN", undefined, { abonnement: false }).some(group => group.items.some(item => item.to === "/abonnement")));
});
test("owner uses dedicated SaaS workspace, not tenant business routes", () => {
  assert.equal(resolveSaasRoute(false, "/dashboard", true), "redirect");
  assert.equal(resolveSaasRoute(false, "/backups", true), "redirect");
  assert.equal(resolveSaasRoute(false, "/abonnement", true), "owner");
  assert.equal(resolveSaasRoute(true, "/abonnement", false), "recovery");
  assert.equal(resolveSaasRoute(false, "/dashboard", false), "workspace");
  assert.equal(resolveSaasRoute(false, "/abonnement", false, false), "unavailable");
  assert.equal(resolveSaasRoute(true, "/abonnement", false, false), "recovery");
  assert.equal(resolveSaasRoute(false, "/abonnement", true, false), "owner");
});
test("all tenant menu modules are owner-controlled; landing fallback cannot loop", () => {
  const paths = getNavigationGroups("TENANT_ADMIN").flatMap(group => group.items.map(item => item.to.slice(1)));
  assert.deepEqual([...paths].sort(), [...managedModules].sort());
  const denied = Object.fromEntries(managedModules.map(module => [module, false])) as ModuleAccess;
  assert.equal(getAccessibleNavigationGroups("TENANT_ADMIN", undefined, denied).length, 0);
  assert.equal(firstAvailableModule("TENANT_ADMIN", undefined, denied), "/acces-restreint");
  assert.equal(firstAvailableModule("AGENT", undefined, denied), "/acces-restreint");
  assert.equal(firstAvailableModule("TENANT_ADMIN", undefined, { ...denied, abonnement: true }), "/abonnement");
  assert.equal(firstAvailableModule("AGENT", undefined, { ...denied, abonnement: true }), "/abonnement");
  assert.equal(firstAvailableModule("TENANT_ADMIN", undefined, { ...denied, organisation: true }), "/organisation");
  assert.equal(firstAvailableModule("AGENT", undefined, { ...denied, organisation: true }), "/acces-restreint");
  assert.equal(isFeatureAllowed("leave", { leaves: false }), false);
  for (const module of managedModules) assert.equal(isModuleAllowedForPath("/" + module + "/detail", denied), false);
});
