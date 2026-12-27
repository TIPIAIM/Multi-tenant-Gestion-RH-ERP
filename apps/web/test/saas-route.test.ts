import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveSaasRoute } from "../src/features/saas/saas-route";

test("active subscriptions use the ERP shell; blocked subscriptions use only the recovery screen", () => {
  assert.equal(resolveSaasRoute(false, "/abonnement"), "workspace");
  assert.equal(resolveSaasRoute(false, "/agents"), "workspace");
  assert.equal(resolveSaasRoute(true, "/abonnement"), "recovery");
  assert.equal(resolveSaasRoute(true, "/ABONNEMENT/"), "recovery");
  for (const route of ["/dashboard", "/agents", "/settings", "/abonnement/other", "/abonnement-extra"]) {
    assert.equal(resolveSaasRoute(true, route), "redirect");
  }
});
