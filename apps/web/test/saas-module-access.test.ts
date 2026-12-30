import { test } from "node:test";
import assert from "node:assert/strict";
import { isModuleAllowedForPath, isFeatureAllowed } from "../src/features/saas/module-access";
import { resolveSaasRoute } from "../src/features/saas/saas-route";

test("tenant navigation hides manual backups by default and respects individual authorizations", () => {
  assert.equal(isModuleAllowedForPath("/backups"), false);
  assert.equal(isModuleAllowedForPath("/BACKUPS/details", { backups: true }), true);
  assert.equal(isModuleAllowedForPath("/payroll", { payroll: false }), false);
  assert.equal(isFeatureAllowed("training", { trainings: false }), false);
  assert.equal(isModuleAllowedForPath("/recruitment"), true);
  assert.equal(isModuleAllowedForPath("/tasks", { backups: false }), true);
  assert.equal(isModuleAllowedForPath("/audit", { backups: false }), true);
});
test("owner uses dedicated SaaS workspace, not tenant business routes", () => {
  assert.equal(resolveSaasRoute(false, "/dashboard", true), "redirect");
  assert.equal(resolveSaasRoute(false, "/backups", true), "redirect");
  assert.equal(resolveSaasRoute(false, "/abonnement", true), "owner");
  assert.equal(resolveSaasRoute(true, "/abonnement", false), "recovery");
  assert.equal(resolveSaasRoute(false, "/dashboard", false), "workspace");
});