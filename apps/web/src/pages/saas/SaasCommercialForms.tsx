import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CheckCircle2, CreditCard, Save, Settings2, ShieldCheck, Users } from "lucide-react";
import { money, saasGet, saasPatch, saasPost, type CommercialPolicy, type SubscriptionOptions, type Invoice } from "../../features/saas/saas-api";
import { previewSubscription } from "../../features/saas/saas-pricing-preview";

type Run = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
type Amounts = NonNullable<ReturnType<typeof previewSubscription>>;
const percent = (bps: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(bps / 100) + " %";
export function DurationOptions() {
  return <><option value={1}>1 mois</option><option value={3}>3 mois</option><option value={6}>6 mois</option>
    <option value={12}>12 mois (annuel)</option><option value={24}>24 mois</option><option value={36}>36 mois</option></>;
}

export function PricingBreakdown({ amounts }: { amounts: Amounts }) {
  const labels = [amounts.firstRebateBps ? `Premier abonnement ${percent(amounts.firstRebateBps)}` : "",
    amounts.annualRebateBps ? `Annuel ${percent(amounts.annualRebateBps)}` : "",
    amounts.promotionBps ? `Promotion ${percent(amounts.promotionBps)}` : ""].filter(Boolean);
  return <dl className="saas-price-breakdown">
    <div><dt>Montant brut HT</dt><dd>{money(amounts.grossAmountGnf)}</dd></div>
    {amounts.automaticDiscountGnf > 0 && <div className="saas-price-rebate"><dt>Rabais automatiques <small>{labels.join(" · ")}</small></dt><dd>− {money(amounts.automaticDiscountGnf)}</dd></div>}
    {amounts.manualDiscountGnf > 0 && <div className="saas-price-rebate"><dt>Rabais exceptionnel</dt><dd>− {money(amounts.manualDiscountGnf)}</dd></div>}
    <div><dt>Net HT</dt><dd>{money(amounts.netHtGnf)}</dd></div>
    <div><dt>TVA ({percent(amounts.taxRateBps)})</dt><dd>{money(amounts.vatGnf)}</dd></div>
    <div className="saas-price-total"><dt>Total TTC</dt><dd>{money(amounts.amountGnf)}</dd></div>
  </dl>;
}

export function InvoicePricing({ invoice }: { invoice: Invoice }) {
  if (invoice.netHtGnf === undefined || invoice.vatGnf === undefined || invoice.taxRateBps === undefined) {
    return invoice.discountGnf ? <div className="saas-invoice-meta">Avant rabais : {money(invoice.grossAmountGnf ?? invoice.amountGnf + invoice.discountGnf)} · Rabais : {money(invoice.discountGnf)}{invoice.discountReason && ` · ${invoice.discountReason}`}</div> : null;
  }
  return <PricingBreakdown amounts={{
    grossAmountGnf: invoice.grossAmountGnf ?? invoice.netHtGnf + (invoice.discountGnf ?? 0),
    annualRebateBps: invoice.annualRebateBps ?? 0, firstRebateBps: invoice.firstRebateBps ?? 0, promotionBps: invoice.promotionBps ?? 0,
    automaticDiscountGnf: invoice.automaticDiscountGnf ?? 0, manualDiscountGnf: invoice.manualDiscountGnf ?? 0,
    discountGnf: invoice.discountGnf ?? 0, netHtGnf: invoice.netHtGnf, vatGnf: invoice.vatGnf, taxRateBps: invoice.taxRateBps, amountGnf: invoice.amountGnf,
  }} />;
}

function RulesForm({ policy, run, busy }: { policy: CommercialPolicy; run: Run; busy: boolean }) {
  const [annual, setAnnual] = useState(String(policy.annualRebateBps / 100));
  const [first, setFirst] = useState(String(policy.firstRebateBps / 100));
  const [promotion, setPromotion] = useState(String(policy.promotionBps / 100));
  const toBps = (value: string) => value.trim() === "" ? NaN : Math.round(Number(value) * 100);
  const rules = { annualRebateBps: toBps(annual), firstRebateBps: toBps(first), promotionBps: toBps(promotion) };
  const valid = Object.values(rules).every(value => Number.isInteger(value) && value >= 0 && value <= 9900) &&
    Object.values(rules).reduce((sum, value) => sum + value, 0) <= 9900;
  return <form className="saas-stack" onSubmit={async e => { e.preventDefault(); if (valid) await run(() => saasPatch("/platform/commercial-policy", { revision: policy.revision, rules }), "Politique commerciale enregistrée."); }}>
    <div className="saas-form-grid saas-policy-fields">
      <label>Rabais annuel et plus (%)<input required type="number" min={0} max={99} step=".01" value={annual} onChange={e => setAnnual(e.target.value)} /></label>
      <label>Premier abonnement (%)<input required type="number" min={0} max={99} step=".01" value={first} onChange={e => setFirst(e.target.value)} /></label>
      <label>Promotion générale (%)<input required type="number" min={0} max={99} step=".01" value={promotion} onChange={e => setPromotion(e.target.value)} /></label>
      <label>TVA (%)<input value={String(policy.taxRateBps / 100)} readOnly /></label>
    </div>
    <small>0 % désactive un rabais. Les taux s'additionnent sur le HT ; plafond cumulé : 99 %. Les factures émises restent inchangées.</small>
    {!valid && <small role="alert">Vérifiez le cumul des taux.</small>}
    <div className="saas-form-footer saas-form-footer--end"><button type="submit" className="saas-primary" disabled={busy || !valid}><Save size={16} aria-hidden="true" /> Enregistrer</button></div>
  </form>;
}
export function CommercialRulesPanel({ userKey, run, busy }: { userKey: string; run: Run; busy: boolean }) {
  const query = useQuery({ queryKey: ["saas", "commercial-policy", userKey], queryFn: ({ signal }) => saasGet<CommercialPolicy>("/platform/commercial-policy", signal), retry: false });
  return <section className="saas-card saas-stack"><div className="saas-section-heading"><h2>Rabais et fiscalité</h2><Settings2 size={16} aria-hidden="true" /></div>
    {query.isLoading ? <small>Chargement…</small> : query.isError || !query.data ? <p role="alert">Politique commerciale indisponible.</p> :
      <RulesForm key={query.data.revision} policy={query.data} run={run} busy={busy} />}
  </section>;
}

export function SubscriptionOffers({ userKey, invoices, activeUsers, run, busy }: { userKey: string; invoices: Invoice[]; activeUsers: number | null; run: Run; busy: boolean }) {
  const [planId, setPlanId] = useState("");
  const [months, setMonths] = useState(1);
  const open = invoices.some(row => row.status === "PENDING" || row.status === "DECLARED");
  const query = useQuery({ queryKey: ["saas", "subscription-options", userKey], queryFn: ({ signal }) => saasGet<SubscriptionOptions>("/subscription-options", signal), enabled: !open, retry: false });
  if (open) return null;
  if (query.isLoading) return <section className="saas-card"><small>Chargement des offres…</small></section>;
  if (query.isError || !query.data) return <section className="saas-card"><p role="alert">Offres momentanément indisponibles.</p><button className="saas-secondary" onClick={() => void query.refetch()}>Réessayer</button></section>;
  const { plans, policy, firstEligible } = query.data;
  const plan = plans.find(item => item.id === planId && item.active);
  const amounts = plan ? previewSubscription(plan.monthlyPriceGnf, months, policy, firstEligible) : null;
  const fits = Boolean(plan && (activeUsers ?? 0) <= plan.maxUsers);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!plan || !amounts || !fits) return;
    const ok = await run(() => saasPost("/subscription", { planId: plan.id, months, expectedTotalGnf: amounts.amountGnf }), "Appel de paiement créé. Déclarez votre règlement pour faire activer votre licence.");
    if (ok) setPlanId(""); else await query.refetch();
  }
  const durations = [1, 3, 6, 12, 24, 36] as const;
  return <section className="saas-customer-offers" aria-labelledby="saas-offers-heading">
    <header className="saas-customer-offers-header">
      <div><h2 id="saas-offers-heading">Choisissez votre abonnement</h2><p>Une offre adaptée à la taille de votre équipe.</p></div>
      <div className="saas-customer-rebates">
        {firstEligible && policy.firstRebateBps > 0 && <span><CheckCircle2 size={14}/>{percent(policy.firstRebateBps)} premier abonnement</span>}
        {policy.annualRebateBps > 0 && <span><CheckCircle2 size={14}/>{percent(policy.annualRebateBps)} dès 12 mois</span>}
        {policy.promotionBps > 0 && <span><CheckCircle2 size={14}/>{percent(policy.promotionBps)} de rabais promotionnel</span>}
      </div>
    </header>
    {plans.length === 0 ? <p className="saas-card">Aucune offre disponible actuellement.</p> : <form className="saas-stack" onSubmit={submit}>
      <fieldset className="saas-customer-durations" disabled={busy}><legend>Durée de l'abonnement</legend>
        <div>{durations.map(duration => <label className={duration === months ? "is-selected" : ""} key={duration}><input type="radio" name="billing-duration" value={duration} checked={months === duration} onChange={() => setMonths(duration)}/><span>{duration === 12 ? "12 mois · annuel" : duration + " mois"}</span></label>)}</div>
      </fieldset>
      <fieldset className="saas-offer-fieldset" disabled={busy}><legend className="ui-sr-only">Offres disponibles</legend><div className="saas-customer-plans">
        {plans.map(item => {
          const selected = planId === item.id;
          const capacityInsufficient = activeUsers !== null && activeUsers > item.maxUsers;
          const estimate = previewSubscription(item.monthlyPriceGnf, months, policy, firstEligible);
          return <label className={`saas-card saas-customer-plan ${selected ? "is-selected" : ""}${capacityInsufficient ? " is-unavailable" : ""}`} key={item.id}>
            <div className="saas-customer-plan-heading"><strong>{item.name}</strong><input type="radio" name="subscription-plan" value={item.id} checked={selected} disabled={capacityInsufficient || !estimate} onChange={() => setPlanId(item.id)}/></div>
            <div className="saas-customer-price"><strong>{money(item.monthlyPriceGnf)}</strong><small>HT / mois</small></div>
            <div className="saas-customer-capacity"><Users size={17} aria-hidden="true"/><span><strong>{item.maxUsers.toLocaleString("fr-FR")}</strong> comptes actifs maximum</span></div>
            {item.description && <p className="saas-customer-plan-description">{item.description}</p>}
            <div className="saas-customer-plan-total">
              <small>Total TTC · {months} mois</small><strong>{estimate ? money(estimate.amountGnf) : "Sur devis"}</strong>
              {estimate && estimate.automaticDiscountGnf > 0 && <small className="saas-customer-savings">Rabais HT : − {money(estimate.automaticDiscountGnf)}</small>}
            </div>
            <span className="saas-customer-plan-action">{capacityInsufficient ? "Capacité insuffisante" : selected ? <><CheckCircle2 size={15}/> Offre sélectionnée</> : <>Choisir cette offre <ArrowRight size={15}/></>}</span>
          </label>;
        })}
      </div></fieldset>
      <section className="saas-card saas-customer-checkout" aria-label="Récapitulatif de souscription">
        <div className="saas-customer-checkout-copy">
          <h3>Récapitulatif de votre abonnement</h3>
          {plan && amounts ? <><strong>{plan.name} · {months} mois</strong><small>Jusqu'à {plan.maxUsers.toLocaleString("fr-FR")} comptes actifs</small></> : <p className="saas-muted">Sélectionnez une offre pour connaître le total à régler.</p>}
          <div className="saas-checkout-security"><ShieldCheck size={16} aria-hidden="true"/><small>Règlement par Orange Money ou virement bancaire. Activation après vérification du paiement.</small></div>
        </div>
        <div className="saas-customer-checkout-total">
          {amounts && <PricingBreakdown amounts={amounts}/>}
          <button type="submit" className="saas-primary" disabled={busy || !amounts || !fits}><CreditCard size={16} aria-hidden="true"/>{busy ? "Préparation…" : "Continuer vers le règlement"}<ArrowRight size={15} aria-hidden="true"/></button>
        </div>
      </section>
    </form>}
  </section>;
}