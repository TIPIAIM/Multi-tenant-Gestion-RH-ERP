import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import LandingPricing from "../src/pages/public/LandingPricing";
import { managedModules } from "../src/features/saas/module-access";

test("every public plan displays the complete managed tenant catalogue and activation condition", () => {
  const plans = [8, 20, 150, 500].map((maxUsers, i) => ({ id: `test-${i}`, name: `Offre test ${i}`, description: "Catalogue de test", monthlyPriceGnf: (i + 1) * 100_000, maxUsers }));
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(LandingPricing, { plans })));
  const cards = html.split("<article ").slice(1);
  assert.equal(cards.length, plans.length);
  for (const [index, card] of cards.entries()) {
    const paths = Array.from(card.matchAll(/data-module="\/([^"]+)"/g), match => match[1]);
    assert.deepEqual(paths.sort(), [...managedModules].sort());
    assert.match(card, /sur activation/);
    assert.ok(card.includes(`${plans[index]!.maxUsers} comptes actifs`));
    assert.ok(card.includes(`Catalogue des ${managedModules.length} modules`));
    assert.match(card, /href="\/register"/);
  }
});
