/** @jsxRuntime automatic */
import type { ReactNode } from "react";
import { ArrowRight, Building2, CheckCircle2, Mail, ShieldCheck } from "lucide-react";
import type { SelfRegisterTenantResult } from "../../features/tenant-registration/tenant-registration.types";

export function workspaceConfirmationDestination(nextStep: SelfRegisterTenantResult["onboarding"]["nextStep"]) {
  return nextStep === "SUBSCRIPTION" ? "/abonnement" : "/dashboard";
}

export default function WorkspaceConfirmation({ created, brand }: { created: SelfRegisterTenantResult; brand: ReactNode }) {
  const subscription = created.onboarding.nextStep === "SUBSCRIPTION";
  return (
    <main className="workspace-registration-page workspace-confirmation-page">
      <section className="workspace-confirmation" aria-labelledby="workspace-confirmation-heading">
        <div className="workspace-confirmation-intro">
          {brand}
          <div className="workspace-confirmation-message">
            <div className="workspace-confirmation-status"><CheckCircle2 size={19} aria-hidden="true"/> Espace créé avec succès</div>
            <h1 id="workspace-confirmation-heading">{created.tenant.name} <em>est prêt.</em></h1>
            <p>Votre compte administrateur est créé et votre session est ouverte. Configurez votre espace et invitez votre équipe.</p>
          </div>
        </div>
        <div className="workspace-confirmation-details">
          <h2>Votre espace en bref</h2>
          <dl className="workspace-confirmation-list">
            <div><dt><span className="workspace-confirmation-icon" aria-hidden="true"><Building2 size={21}/></span>Identifiant de l’espace</dt><dd>{created.tenant.slug}</dd></div>
            <div><dt><span className="workspace-confirmation-icon" aria-hidden="true"><Mail size={21}/></span>Administrateur</dt><dd>{created.administrator.email}</dd></div>
            <div><dt><span className="workspace-confirmation-icon" aria-hidden="true"><ShieldCheck size={21}/></span>Rôle initial</dt><dd>Administrateur du tenant</dd></div>
          </dl>
          <button type="button" className="workspace-primary-button workspace-confirmation-action" onClick={() => window.location.assign(workspaceConfirmationDestination(created.onboarding.nextStep))}>
            {subscription ? "Consulter mon abonnement" : "Ouvrir mon tableau de bord"} <ArrowRight size={18} aria-hidden="true"/>
          </button>
          <p className="workspace-confirmation-note">La configuration de votre espace sera initialisée au premier accès au Centre d'administration.</p>
        </div>
      </section>
    </main>
  );
}
