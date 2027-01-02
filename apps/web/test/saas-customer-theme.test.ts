import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import postcss from "postcss";
import { appearanceVariables } from "../src/features/settings/settings.appearance";
import { resolveSaasRoute } from "../src/features/saas/saas-route";

const css = (name: string) => postcss.parse(readFileSync(new URL("../src/pages/saas/" + name, import.meta.url), "utf8"));

test("public subscription identity cannot leak into the tenant dashboard", () => {
  const publicTheme = css("saas-customer-theme.css");
  let scoped = 0;
  publicTheme.walkRules(rule => {
    if (rule.parent?.type === "atrule" && rule.parent.name.endsWith("keyframes")) return;
    // Check each individual customer selector, including media/container rules.
    const matches = [...rule.selector.matchAll(/\.saas-page--customer(?:[:.][\s\S]*)?/g)];
    assert.ok(matches.length, rule.selector);
    assert.doesNotMatch(rule.selector, /\.saas-page--customer(?!:where\(\.saas-page--standalone\)|\.saas-page--standalone)/, rule.selector);
    scoped += 1;
  });
  assert.ok(scoped > 50);
  assert.equal(resolveSaasRoute(false, "/abonnement"), "workspace");
  assert.equal(resolveSaasRoute(true, "/abonnement"), "recovery");
});

test("embedded billing inherits the tenant's surface, text and primary tokens", () => {
  const theme = css("saas-customer.css");
  const base = css("saas-page.css");
  const declarations = (root: postcss.Root, selector: string) => {
    const result = new Map<string, string>();
    root.walkRules(rule => { if (rule.selector === selector) rule.walkDecls(decl => { result.set(decl.prop, decl.value); }); });
    return result;
  };
  const embedded = ".saas-page--customer:not(.saas-page--standalone)";
  assert.equal(declarations(theme, embedded).get("background"), "transparent");
  assert.equal(declarations(theme, embedded + " .saas-customer-heading").get("background"), "var(--tenant-surface, #fff)");
  assert.equal(declarations(base, ".saas-card").get("background"), "var(--ui-surface)");
  assert.equal(declarations(base, ".saas-primary").get("background"), "var(--ui-primary)");
  assert.equal(declarations(theme, ".saas-customer-plan.is-selected .saas-customer-plan-action").get("color"), "var(--ui-primary-ink)");
  const brand = appearanceVariables({ surfaceColor: "#FAFCFF", primaryColor: "#234FA1", textColor: "#14222C" }) as Record<string, unknown>;
  assert.equal(brand["--ui-surface"], "#FAFCFF");
  assert.equal(brand["--ui-primary"], "#234FA1");
  assert.equal(brand["--ui-navy"], "#14222C");
  const defaults = appearanceVariables() as Record<string, unknown>;
  assert.equal(defaults["--ui-surface"], "#FFFFFF");
});

