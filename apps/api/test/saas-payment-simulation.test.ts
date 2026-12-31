import assert from "node:assert/strict";
import { test } from "node:test";
import { SaasBillingModel } from "../src/modules/saas/saas.models.js";
import { SaasPaymentSimulationModel, simulationCreateSchema, simulationActionSchema, simulationListSchema, nextSimulationState } from "../src/modules/saas/saas-payment-simulation.js";

test("payment simulations are physically separated, never accept real transaction credentials or forged fields", () => {
  assert.notEqual(SaasPaymentSimulationModel.collection.name, SaasBillingModel.collection.name);
  const input = { planId: "a".repeat(24), months: 1, firstSubscription: false, method: "MOBILE_MONEY", expectedTotalGnf: 236000 };
  assert.equal(simulationCreateSchema.safeParse(input).success, true);
  for (const extra of [{ tenantId: "b".repeat(24) }, { status: "PAID" }, { paymentKey: "fake" }, { phone: "621000001" }, { pin: "1234" }, { amountGnf: 1 }]) {
    assert.equal(simulationCreateSchema.safeParse({ ...input, ...extra }).success, false);
  }
  assert.equal(simulationCreateSchema.safeParse({ ...input, months: 2 }).success, false);
  assert.equal(simulationCreateSchema.safeParse({ ...input, method: "CASH" }).success, false);
  assert.equal(simulationActionSchema.safeParse({ action: "confirm", revision: 0, planId: input.planId }).success, false);
  assert.equal(simulationListSchema.safeParse({ archived: "2" }).success, false);
});

test("simulation lifecycle permits rejection and cancellation, never reactivates an archived test", () => {
  assert.equal(nextSimulationState("PENDING", false, "confirm"), null);
  assert.equal(nextSimulationState("PENDING", false, "declare"), "DECLARED");
  assert.equal(nextSimulationState("DECLARED", false, "reject"), "PENDING");
  assert.equal(nextSimulationState("DECLARED", false, "confirm"), "PAID");
  assert.equal(nextSimulationState("PAID", false, "confirm"), null);
  assert.equal(nextSimulationState("PAID", false, "archive"), null);
  assert.equal(nextSimulationState("PAID", false, "cancel"), "CANCELLED");
  assert.equal(nextSimulationState("CANCELLED", false, "archive"), "CANCELLED");
  assert.equal(nextSimulationState("CANCELLED", true, "confirm"), null);
  assert.equal(nextSimulationState("CANCELLED", true, "restore"), "CANCELLED");
});
