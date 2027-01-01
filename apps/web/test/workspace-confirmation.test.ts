import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import WorkspaceConfirmation, { workspaceConfirmationDestination } from "../src/pages/public/WorkspaceConfirmation";
import type { SelfRegisterTenantResult } from "../src/features/tenant-registration/tenant-registration.types";

const mockCreated: SelfRegisterTenantResult = {
  tenant: { id: "tenant-demo", name: "Organisation de démonstration", legalName: "Organisation de démonstration SARL", slug: "organisation-demo", status: "ACTIVE", branding: { primaryColor: "#046242", secondaryColor: "#0B2536", accentColor: "#E9B521" } },
  administrator: { id: "admin-demo", fullName: "Compte de test", email: "admin@example.test", role: "TENANT_ADMIN" },
  onboarding: { nextStep: "SUBSCRIPTION", settingsWillInitializeOnFirstAccess: true },
};

test("success screen preserves real account information and subscription CTA", () => {
  const html = renderToStaticMarkup(createElement(WorkspaceConfirmation, { created: mockCreated, brand: createElement("span", null, "RH Plateforme") }));
  for (const value of [mockCreated.tenant.name, mockCreated.tenant.slug, mockCreated.administrator.email, "Administrateur du tenant", "Consulter mon abonnement"]) assert.ok(html.includes(value), value);
  assert.match(html, /aria-labelledby="workspace-confirmation-heading"/);
  assert.match(html, /type="button"/);
  assert.equal(workspaceConfirmationDestination("SUBSCRIPTION"), "/abonnement");
});

test("other onboarding states retain the original dashboard destination", () => {
  for (const nextStep of ["LOGIN", "DASHBOARD"] as const) {
    const created = { ...mockCreated, onboarding: { ...mockCreated.onboarding, nextStep } };
    const html = renderToStaticMarkup(createElement(WorkspaceConfirmation, { created, brand: "RH Plateforme" }));
    assert.match(html, /Ouvrir mon tableau de bord/);
    assert.equal(workspaceConfirmationDestination(nextStep), "/dashboard");
  }
});
