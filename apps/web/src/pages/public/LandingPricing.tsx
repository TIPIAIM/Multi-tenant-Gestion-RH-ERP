/** @jsxRuntime automatic */
import { Building2, Check, ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import { getNavigationGroups } from "../../config/navigation";
import { managedModules } from "../../features/saas/module-access";

export type PublicPlan = { id: string; name: string; description: string; monthlyPriceGnf: number; maxUsers: number };

// Use the real tenant menu, not a separate marketing inventory that can drift.
// Plans currently set price and account capacity, not individual module rights.
const managedPaths = new Set<string>(managedModules.map(module => `/${module}`));
const catalogue = getNavigationGroups("TENANT_ADMIN")
  .map(group => ({ ...group, items: group.items.filter(item => item.available && managedPaths.has(item.to)) }))
  .filter(group => group.items.length > 0);
const moduleCount = catalogue.reduce((total, group) => total + group.items.length, 0);
const format = new Intl.NumberFormat("fr-FR");

export default function LandingPricing({ plans }: { plans: PublicPlan[] }) {
  return <div className="rh-price-grid" data-plan-count={plans.length}>
    {plans.map((plan, index) => {
      const highlighted = index === 1 && plans.length > 1;
      return <article className={`rh-price-card${highlighted ? " rh-price-highlight" : ""}`} key={plan.id}>
        <div className="rh-price-top"><span className="rh-module-icon"><Building2 size={22}/></span><h3>{plan.name}</h3>{plan.description && <p>{plan.description}</p>}</div>
        <div className="rh-price"><strong>{format.format(plan.monthlyPriceGnf)}</strong><span>GNF <small>/ mois HT</small></span></div>
        <ul className="rh-plan-benefits">
          <li><Check size={17}/><span>Jusqu’à <strong>{format.format(plan.maxUsers)} comptes actifs</strong></span></li>
          <li><Check size={17}/><span>Espace entreprise dédié</span></li>
          <li><Check size={17}/><span>Comptes et permissions</span></li>
        </ul>
        <div className="rh-plan-modules">
          <h4>Catalogue des {moduleCount} modules</h4>
          <div className="rh-plan-module-groups">
            {catalogue.map(group => <div className="rh-plan-module-group" key={group.label}>
              <h5>{group.label}</h5>
              <ul>{group.items.map(({ to, label, icon: Icon }) => <li key={to} data-module={to}><Icon size={15} aria-hidden="true"/><span>{label}{to === "/backups" && <small> · sur activation</small>}</span></li>)}</ul>
            </div>)}
          </div>
        </div>
        <Link to="/register" className={`rh-landing-btn ${highlighted ? "rh-landing-btn-primary" : "rh-landing-btn-light"}`}>Créer mon entreprise<ArrowRight size={16}/></Link>
      </article>;
    })}
  </div>;
}
