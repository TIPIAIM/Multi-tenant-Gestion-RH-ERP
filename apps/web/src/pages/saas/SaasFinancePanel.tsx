import { StorageRevenueSummary } from "./SaasStorageExtensionsPanel";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CalendarClock, ChevronLeft, ChevronRight, CircleAlert, CreditCard, Download, FileSpreadsheet, FileText, LayoutDashboard, Receipt, RefreshCw, Search, Settings2, TrendingUp, Wallet, X, type LucideIcon } from "lucide-react";
import { costLabels, dateLabel, downloadSaasReceipt, money, paymentLabels, saasGet, saasPost, type FinanceLedger, type FinanceLedgerRow, type FinanceOverview } from "../../features/saas/saas-api";
import SaasFinanceCostsPanel from "./SaasFinanceCostsPanel";
import "./saas-finance.css";

const monthName = (month: number) => new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2020, month - 1, 1)));
const labels = { PAID: "Confirmé", PENDING: "À régler", DECLARED: "À vérifier" } as const;
type Scope = "paid" | "open" | "pending" | "declared";
function FinanceMetric({ icon: Icon, label, value, note }: { icon: LucideIcon; label: string; value: string; note?: string }) {
  return <div className="saas-card saas-stat"><div className="saas-stat-label"><span className="saas-stat-icon"><Icon size={16} aria-hidden="true" /></span><span>{label}</span></div>
    <strong className="saas-stat-value">{value}</strong>{note && <small>{note}</small>}</div>;
}

function FinanceSummary({ data, onOpen, onRenewals, onCosts, onPromotions, onRetention }: { data: FinanceOverview; onOpen: (value: Scope) => void; onRenewals: () => void; onCosts: () => void; onPromotions: () => void; onRetention: () => void }) {
  const max = Math.max(1, ...data.months.map(item => item.amountGnf));
  const comparisonMax = Math.max(1, ...(data.operating?.months.flatMap(m => [m.htGnf, m.costHtGnf]) ?? []));
  const pending = data.open.find(row => row.status === "PENDING");
  const declared = data.open.find(row => row.status === "DECLARED");
  return <div className="saas-stack">
    <div className="saas-finance-heading"><h3>Encaissements des abonnements {data.year}</h3><small>Confirmations enregistrées • hors simulations · GNF</small></div>
    <div className="saas-stats">
      <FinanceMetric icon={Wallet} label="Montant confirmé" value={money(data.totals.amountGnf)} note={`${data.totals.count} règlement(s)${data.currentMonth ? ` · ${money(data.currentMonth.amountGnf)} ce mois` : ""}`} />
      <FinanceMetric icon={Wallet} label="Net HT ventilé" value={money(data.totals.htGnf)} />
      <FinanceMetric icon={FileText} label="TVA ventilée" value={money(data.totals.vatGnf)} note="Sur les règlements confirmés" />
      <FinanceMetric icon={CircleAlert} label="Non ventilé" value={money(data.totals.unallocatedGnf)} note={`${data.totals.unallocatedCount} règlement(s) sans détail fiscal fiable`} />
    </div>
    <section className="saas-card saas-stack" aria-label="Encaissements mensuels">
      <div className="saas-section-heading"><h3>Évolution mensuelle</h3><small>{data.year} • GNF</small></div>
      <div className="saas-revenue-chart" role="list">{data.months.map(row => <div role="listitem" className="saas-revenue-column" key={row.month} aria-label={`${monthName(row.month)} : ${money(row.amountGnf)}`} title={`${monthName(row.month)} : ${money(row.amountGnf)}`}>
        <div className="saas-revenue-track" aria-hidden="true"><span style={{ height: `${row.amountGnf / max * 100}%` }} /></div><small>{monthName(row.month)}</small></div>)}</div>
      <details className="saas-disclosure"><summary>Détail mensuel HT, TVA et confirmé</summary><div className="saas-finance-table-wrap" tabIndex={0} aria-label="Tableau mensuel défilant"><table className="saas-finance-table"><thead><tr><th>Mois</th><th>Confirmé</th><th>HT</th><th>TVA</th><th>Non ventilé</th></tr></thead><tbody>{data.months.map(row => <tr key={row.month}><th scope="row">{monthName(row.month)}</th><td>{money(row.amountGnf)}</td><td>{money(row.htGnf)}</td><td>{money(row.vatGnf)}</td><td>{money(row.unallocatedGnf)}</td></tr>)}</tbody></table></div></details>
    </section>
    {data.operating && <section className="saas-card saas-stack saas-operating"><div className="saas-section-heading"><div><h3>Pilotage d'exploitation (hors extensions)</h3><small>Montants HT · {data.year}</small></div><button type="button" className="saas-secondary" onClick={onCosts}><Receipt size={15} aria-hidden="true" /> Charges <ArrowUpRight size={13} aria-hidden="true" /></button></div>
      <div className="saas-operating-stats"><FinanceMetric icon={Receipt} label="Charges saisies" value={money(data.operating.totalCostHtGnf)} note={`${data.operating.costCount} écriture(s)`} /><FinanceMetric icon={Wallet} label="Charges communes" value={money(data.operating.sharedCostHtGnf)} note="Non réparties entre les offres" /><FinanceMetric icon={TrendingUp} label="Solde indicatif HT" value={data.operating.balanceHtGnf === null ? "Non renseigné" : money(data.operating.balanceHtGnf)} note="HT encaissé − charges saisies" /></div>
      {data.operating.costCount === 0 ? <div className="saas-alert" role="status"><CircleAlert size={15} aria-hidden="true" /><p>Renseignez vos charges pour analyser la contribution des offres.</p></div> : <><div className="saas-finance-chart-legend"><span><i className="saas-chart-ht"/> Encaissements HT ventilés</span><span><i className="saas-chart-cost"/> Charges saisies HT</span></div><div className="saas-revenue-chart saas-comparison-chart" role="list">{data.operating.months.map(row => <div role="listitem" className="saas-revenue-column" key={row.month} aria-label={`${monthName(row.month)} : ${money(row.htGnf)} HT, ${money(row.costHtGnf)} de charges`} title={`${monthName(row.month)} · HT ${money(row.htGnf)} · Charges ${money(row.costHtGnf)}`}><div className="saas-comparison-track" aria-hidden="true"><span className="saas-chart-ht" style={{height: `${row.htGnf / comparisonMax * 100}%`}}/><span className="saas-chart-cost" style={{height: `${row.costHtGnf / comparisonMax * 100}%`}}/></div><small>{monthName(row.month)}</small></div>)}</div></>}
      <details className="saas-disclosure"><summary>Contribution directe par offre</summary><div className="saas-finance-table-wrap" tabIndex={0} aria-label="Contribution par offre"><table className="saas-finance-table"><thead><tr><th>Offre</th><th>HT ventilé</th><th>Charges directes</th><th>Contribution indicative</th></tr></thead><tbody>{data.operating.offers.map(row => <tr key={row.id}><th scope="row">{row.name}{row.unallocatedCount > 0 && <small>{row.unallocatedCount} règlement(s) non ventilé(s)</small>}</th><td>{money(row.htGnf)}</td><td>{row.costCount ? money(row.costHtGnf) : "Non renseigné"}</td><td><strong className={row.contributionGnf !== null && row.contributionGnf < 0 ? "saas-finance-negative" : ""}>{row.contributionGnf === null ? "—" : money(row.contributionGnf)}</strong>{row.contributionRatePct !== null && <small>{new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(row.contributionRatePct)} % du HT ventilé</small>}</td></tr>)}</tbody></table></div></details>
      {!!data.operating.categories.length && <div className="saas-finance-categories">{data.operating.categories.map(row => <div key={row.category}><span>{costLabels[row.category]}</span><strong>{money(row.amountHtGnf)}</strong></div>)}</div>}
      <small>Indicateurs de gestion sur les montants déclarés, non un bénéfice comptable. Les recettes non ventilées et les charges communes ne sont pas attribuées artificiellement à une offre.</small>
    </section>}
    {(data.methods || data.discounts) && <div className="saas-finance-columns">
      {data.methods && <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Modes de règlement</h3><small>{data.year}</small></div>{data.methods.length ? <div className="saas-finance-categories">{data.methods.map(row => <div key={row.method}><span>{paymentLabels[row.method as keyof typeof paymentLabels] ?? "Non renseigné"}<small>{row.count} règlement(s)</small></span><strong>{money(row.amountGnf)}</strong></div>)}</div> : <p className="saas-muted">Aucun règlement confirmé.</p>}</section>}
      {data.discounts && <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Rabais et promotions</h3><button type="button" className="saas-icon-btn" aria-label="Modifier les rabais et promotions" title="Gérer les rabais" onClick={onPromotions}><Settings2 size={15} aria-hidden="true" /></button></div><div className="saas-finance-categories"><div><span>Rabais accordés</span><strong>{money(data.discounts.rebatesGnf)}</strong></div><div><span>Règlements avec une promotion</span><strong>{data.discounts.promotionalCount}</strong></div><div><span>Détail de rabais vérifiable</span><strong>{data.discounts.knownCount} / {data.totals.count}</strong></div></div><button type="button" className="saas-secondary saas-finance-link" onClick={onRetention}><ArrowUpRight size={14} aria-hidden="true" /> Suivi et fidélisation clients</button></section>}
    </div>}
    <div className="saas-finance-heading"><h3>Revenu récurrent</h3><small>Situation actuelle • {dateLabel(data.asOf)}</small></div>
    <div className="saas-stats">
      <FinanceMetric icon={TrendingUp} label="MRR · mensuel HT" value={money(data.recurring.mrrHtGnf)} note="Net des rabais contractuels" />
      <FinanceMetric icon={TrendingUp} label="ARR · annualisé HT" value={money(data.recurring.arrHtGnf)} note="MRR × 12 · estimation" />
      <FinanceMetric icon={CreditCard} label="Contrats payés en cours" value={String(data.recurring.contracts)} note={`${data.recurring.knownContracts} inclus dans le MRR`} />
      <div className="saas-card saas-stat"><div className="saas-stat-label"><span className="saas-stat-icon"><CalendarClock size={16} aria-hidden="true" /></span>Échéances à 30 jours</div><strong className="saas-stat-value">{data.renewalsDue}</strong><button type="button" className="saas-secondary saas-finance-link" onClick={onRenewals}>Voir les échéances</button></div>
    </div>
    {data.recurring.unallocatedContracts > 0 && <div className="saas-alert" role="status"><CircleAlert size={16} aria-hidden="true" /><p>{data.recurring.unallocatedContracts} contrat(s) historique(s) sans ventilation fiable sont exclus du montant récurrent HT.</p></div>}
    <small className="saas-muted">MRR : périodes payées couvrant la date du rapport, TVA exclue. Les essais, suspensions et renouvellements prépayés futurs ne sont pas comptabilisés deux fois. L'ARR n'est pas un encaissement prévisionnel garanti.</small>
    <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Appels de paiement ouverts</h3><small>Tous exercices</small></div>
      <div className="saas-finance-open-grid">{[pending, declared].map((row, i) => <button type="button" key={i} onClick={() => onOpen(i === 0 ? "pending" : "declared")} className="saas-finance-open"><span><span className={`saas-badge saas-badge--${i === 0 ? "pending" : "declared"}`}>{i === 0 ? "À régler" : "À vérifier"}</span><strong>{money(row?.amountGnf ?? 0)}</strong><small>{row?.count ?? 0} appel(s) · {row?.agedCount ?? 0} depuis au moins 30 j</small><small>{money(row?.agedAmountGnf ?? 0)} ouverts depuis 30 j ou plus</small></span><ChevronRight size={16} aria-hidden="true" /></button>)}</div>
      <small>Ancienneté depuis l'émission ; ces montants ne constituent pas nécessairement des impayés exigibles.</small>
      {data.open.some(row => row.recentCount !== undefined) && <div className="saas-finance-categories saas-age-buckets">{(() => {const total = data.open.reduce((s, r) => s + r.amountGnf, 0); const recent = data.open.reduce((s, r) => s + (r.recentAmountGnf ?? 0), 0); const old = data.open.reduce((s, r) => s + r.agedAmountGnf, 0); return [["Moins de 7 jours", recent], ["7 à 29 jours", Math.max(0, total - recent - old)], ["30 jours ou plus", old]].map(([label, amount]) => <div key={String(label)}><span>{label}</span><strong>{money(Number(amount))}</strong></div>);})()}</div>}
    </section>
    <div className="saas-finance-columns">
      <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Encaissements par offre</h3><small>{data.year}</small></div>{data.offers.length ? <div className="saas-finance-table-wrap" tabIndex={0} aria-label="Encaissements par offre"><table className="saas-finance-table"><thead><tr><th>Offre</th><th>Règlements</th><th>Confirmé</th></tr></thead><tbody>{data.offers.map(row => <tr key={row.id}><th scope="row">{row.name}</th><td>{row.count}</td><td>{money(row.amountGnf)}</td></tr>)}</tbody></table></div> : <p className="saas-muted">Aucun règlement confirmé.</p>}</section>
      <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Contrats payés par offre</h3><small>Actuellement</small></div>{data.activeOffers.length ? <div className="saas-finance-table-wrap" tabIndex={0} aria-label="Contrats par offre"><table className="saas-finance-table"><thead><tr><th>Offre</th><th>Contrats</th><th>MRR HT</th></tr></thead><tbody>{data.activeOffers.map(row => <tr key={row.id}><th scope="row">{row.name}</th><td>{row.contracts}</td><td>{money(row.mrrHtGnf)}</td></tr>)}</tbody></table></div> : <p className="saas-muted">Aucun contrat payant en cours.</p>}</section>
    </div>
  </div>;
}

export default function SaasFinancePanel({ userKey, onRenewals, onPromotions, onRetention, onCompany, owner = false, run, mutating = false }: { userKey: string; onRenewals: () => void; onPromotions: () => void; onRetention: () => void; onCompany: (id: string) => void; owner?: boolean; run?: (action: () => Promise<unknown>, message: string) => Promise<boolean>; mutating?: boolean }) {
  const currentYear = new Date().getUTCFullYear();
  const [year, setYear] = useState(currentYear);
  const [view, setView] = useState<"summary" | "ledger" | "costs">("summary");
  const [scope, setScope] = useState<Scope>("paid");
  const [month, setMonth] = useState("");
  const [method, setMethod] = useState("");
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState<FinanceLedgerRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [testConfirmed, setTestConfirmed] = useState(false);
  function chooseCancellation(row: FinanceLedgerRow) { setCancelling(row); setCancelReason(""); setTestConfirmed(false); }
  const ledgerFilterValues: Record<string, string> = { year: String(year), scope, q: query, ...(scope === "paid" && month ? { month } : {}), ...(method ? { method } : {}) };
  const ledgerFilters = new URLSearchParams(ledgerFilterValues);
  const overview = useQuery({ queryKey: ["saas", "finance", userKey, year], queryFn: ({ signal }) => saasGet<FinanceOverview>(`/platform/finance?year=${year}`, signal), enabled: view === "summary", staleTime: 45_000, retry: false, refetchInterval: view === "summary" ? 60_000 : false, refetchIntervalInBackground: false });
  const ledger = useQuery({ queryKey: ["saas", "finance", "ledger", userKey, year, scope, page, query, month, method], queryFn: ({ signal }) => saasGet<FinanceLedger>(`/platform/finance/ledger?${ledgerFilters}&page=${page}`, signal), enabled: view === "ledger", staleTime: 30_000, retry: false, refetchInterval: view === "ledger" ? 90_000 : false, refetchIntervalInBackground: false });
  function changeScope(next: Scope) { setScope(next); setMonth(""); setMethod(""); setPage(1); setCancelling(null); }
  function search(event: FormEvent) { event.preventDefault(); setQuery(draft.trim()); setPage(1); }
  async function perform(key: string, action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(key); setError("");
    try { await action(); } catch (err) { setError((err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "Téléchargement impossible. Veuillez réessayer."); } finally { setBusy(null); }
  }
  const exportReport = (kind: "xlsx" | "pdf") => {
    if (!overview.data) return;
    const data = overview.data;
    void perform(kind, async () => { const module = await import("../../features/saas/saas-finance-export");
      if (kind === "xlsx") module.downloadFinanceWorkbook(data); else await module.downloadFinancePdf(data); });
  };
  const exportLedger = (kind: "xlsx" | "pdf") => {
    if (!ledger.data?.total || ledger.data.total > 1000) return;
    void perform(kind, async () => {
      const rows = await saasGet<FinanceLedger>(`/platform/finance/ledger/export?${ledgerFilters}`);
      const module = await import("../../features/saas/saas-finance-export");
      await module.downloadFinanceJournal(kind, module.ledgerReportTables(rows.items), `RH-Plateforme-reglements-${year}`, scope === "paid" ? `Exercice ${year}${month ? ` - ${monthName(Number(month))}` : ""}` : "Appels ouverts - tous exercices");
    });
  };
  return <section className="saas-stack saas-finance" aria-label="Finances SaaS">
    <div className="saas-card saas-section-heading"><div><h2>Pilotage financier</h2><small>Synthèse des encaissements et des abonnements</small></div><div className="saas-actions saas-finance-toolbar"><label>Exercice<select value={year} onChange={event => { setYear(Number(event.target.value)); setPage(1); }}>
      {Array.from({ length: currentYear - 1999 }, (_, i) => currentYear - i).map(value => <option key={value} value={value}>{value}</option>)}
    </select></label>{view !== "costs" && <button type="button" className="saas-icon-btn" aria-label="Actualiser les données financières" title="Actualiser" disabled={view === "summary" ? overview.isFetching : ledger.isFetching} onClick={() => { if (view === "summary") void overview.refetch(); else void ledger.refetch(); }}><RefreshCw size={16} aria-hidden="true" /></button>}
      {view === "summary" && <><button type="button" className="saas-icon-btn" aria-label="Exporter la synthèse des abonnements en Excel" data-tooltip="Synthèse Excel" title="Synthèse Excel" disabled={!overview.data || !!busy} onClick={() => exportReport("xlsx")}><FileSpreadsheet size={16} aria-hidden="true" /></button>
      <button type="button" className="saas-icon-btn" aria-label="Exporter la synthèse des abonnements en PDF" data-tooltip="Synthèse PDF" title="Synthèse PDF" disabled={!overview.data || !!busy} onClick={() => exportReport("pdf")}><FileText size={16} aria-hidden="true" /></button></>}
    </div></div>
    <nav className="saas-finance-nav" aria-label="Vues financières"><button type="button" aria-pressed={view === "summary"} className={view === "summary" ? "active" : ""} onClick={() => setView("summary")}><LayoutDashboard size={15} aria-hidden="true" /> Synthèse</button><button type="button" aria-pressed={view === "ledger"} className={view === "ledger" ? "active" : ""} onClick={() => setView("ledger")}><Wallet size={15} aria-hidden="true" /> Règlements</button><button type="button" aria-pressed={view === "costs"} className={view === "costs" ? "active" : ""} onClick={() => setView("costs")}><Receipt size={15} aria-hidden="true" /> Charges</button></nav>
    {error && <div role="alert" className="saas-alert"><CircleAlert size={16} aria-hidden="true" /><p>{error}</p><button className="saas-icon-btn" type="button" aria-label="Fermer le message" onClick={() => setError("")}><X size={16} aria-hidden="true" /></button></div>}
    {view === "summary" && owner && <StorageRevenueSummary userKey={userKey} year={year} subscriptionTotals={overview.data?.totals}/>}
    {view === "summary" && (overview.isLoading ? <p role="status" className="saas-card saas-muted">Chargement des indicateurs.</p> : overview.isError ? <p className="saas-card" role="alert">Impossible de charger la synthèse financière.</p> : overview.data && <FinanceSummary data={overview.data} onOpen={value => { changeScope(value); setDraft(""); setQuery(""); setView("ledger"); }} onRenewals={onRenewals} onCosts={() => setView("costs")} onPromotions={onPromotions} onRetention={onRetention} />)}
    {view === "costs" && <SaasFinanceCostsPanel key={year} userKey={userKey} year={year} />}
    {view === "ledger" && <section className="saas-card saas-stack" id="saas-finance-ledger"><div className="saas-section-heading"><div><h3>Journal financier des abonnements</h3><small>{ledger.data?.total ?? 0} opération(s)</small></div><div className="saas-actions"><button type="button" className="saas-icon-btn" title="Exporter le journal filtré en Excel" aria-label="Exporter le journal en Excel" disabled={!ledger.data?.total || ledger.data.total > 1000 || !!busy} onClick={() => exportLedger("xlsx")}><FileSpreadsheet size={15} aria-hidden="true" /></button><button type="button" className="saas-icon-btn" title="Exporter le journal filtré en PDF" aria-label="Exporter le journal en PDF" disabled={!ledger.data?.total || ledger.data.total > 1000 || !!busy} onClick={() => exportLedger("pdf")}><FileText size={15} aria-hidden="true" /></button></div></div>
      <div className="saas-finance-filters"><label>Statut<select value={scope} onChange={event => changeScope(event.target.value as Scope)}><option value="paid">Confirmés en {year}</option><option value="open">Tous les appels ouverts</option><option value="pending">À régler</option><option value="declared">À vérifier</option></select></label>
        {scope === "paid" && <label>Mois<select value={month} onChange={event => { setMonth(event.target.value); setPage(1); }}><option value="">Toute l'année</option>{Array.from({length: 12}, (_, i) => i + 1).map(m => <option key={m} value={m}>{monthName(m)}</option>)}</select></label>}
        {scope !== "pending" && <label>Mode<select value={method} onChange={event => { setMethod(event.target.value); setPage(1); }}><option value="">Tous les modes</option>{Object.entries(paymentLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>}
        <form className="saas-search" onSubmit={search} role="search" aria-label="Recherche des opérations"><div className="saas-search-field"><Search size={15} aria-hidden="true" /><input aria-label="Référence, offre ou entreprise facturée" value={draft} onChange={event => setDraft(event.target.value)} maxLength={80} placeholder="Référence, offre, entreprise" />{(draft || query) && <button type="button" className="saas-icon-btn" title="Effacer" aria-label="Effacer la recherche" onClick={() => { setDraft(""); setQuery(""); setPage(1); }}><X size={15} aria-hidden="true" /></button>}</div><button type="submit" className="saas-icon-btn" title="Rechercher" aria-label="Rechercher dans le journal"><Search size={15} aria-hidden="true" /></button></form></div>
      {scope !== "paid" && <small>Les appels ouverts couvrent tous les exercices.</small>}{ledger.data && ledger.data.total > 1000 && <small>Plus de 1 000 opérations : affinez les filtres pour exporter sans omission.</small>}
      {owner && run && cancelling && <form className="saas-inline-form" aria-label="Annulation du règlement" onSubmit={async event => {
        event.preventDefault(); if (mutating || cancelling.revision === undefined || cancelReason.trim().length < 3 || (cancelling.status === "PAID" && !testConfirmed)) return;
        const paid = cancelling.status === "PAID";
        const ok = await run(() => saasPost(`/platform/invoices/${cancelling.id}/${paid ? "void-test" : "cancel"}`, { revision: cancelling.revision, reason: cancelReason.trim(), ...(paid ? { confirmNoRealPayment: true } : {}) }), paid ? "Paiement de test annulé ; indicateurs corrigés." : "Appel de paiement annulé.");
        if (ok) { setCancelling(null); setPage(1); }
      }}><div className="saas-section-heading"><h4>{cancelling.status === "PAID" ? "Annuler le paiement de test" : "Annuler l'appel de paiement"}</h4><button type="button" className="saas-icon-btn" aria-label="Fermer" disabled={mutating} onClick={() => setCancelling(null)}><X size={15} aria-hidden="true" /></button></div>
        <small>{cancelling.name} · {cancelling.reference} · {money(cancelling.amountGnf)}</small>
        <label>Motif<input required minLength={3} maxLength={250} value={cancelReason} onChange={e => setCancelReason(e.target.value)} disabled={mutating} /></label>
        {cancelling.status === "PAID" && <><small>La licence précédente pourra être restaurée. Aucun remboursement réel n'est effectué.</small><label className="saas-check"><input type="checkbox" required checked={testConfirmed} onChange={e => setTestConfirmed(e.target.checked)} disabled={mutating} /> Je confirme qu'il s'agit d'un test sans encaissement réel.</label></>}
        <div className="saas-actions"><button type="button" className="saas-secondary" disabled={mutating} onClick={() => setCancelling(null)}>Fermer</button><button type="submit" className="saas-primary" disabled={mutating || cancelReason.trim().length < 3 || (cancelling.status === "PAID" && !testConfirmed)}>Confirmer l'annulation</button></div>
      </form>}
      {ledger.isLoading ? <p role="status">Chargement.</p> : ledger.isError ? <p role="alert">Impossible de charger le journal.</p> : ledger.data?.items.length ? <div className="saas-finance-table-wrap" tabIndex={0} aria-label="Journal des opérations, tableau défilant"><table className="saas-finance-table saas-finance-ledger"><thead><tr><th>Entreprise / Référence</th><th>Offre</th><th>Statut</th><th>Date</th><th>HT</th><th>TVA</th><th>Montant</th><th><span className="saas-finance-visually-hidden">Document</span></th></tr></thead><tbody>{ledger.data.items.map(row => <tr key={row.id}>
        <th scope="row"><button type="button" className="saas-finance-company" disabled={row.clientAvailable === false} title={row.clientAvailable === false ? "Dossier indisponible" : "Ouvrir le dossier de l'entreprise"} onClick={() => onCompany(row.tenantId)}><strong>{row.name}</strong><ArrowUpRight size={13} aria-hidden="true" /></button><small>{row.reference}</small></th><td>{row.planName}</td><td><span className={`saas-badge saas-badge--${row.status.toLowerCase()}`}>{labels[row.status]}</span>{row.paymentMethod && <small>{paymentLabels[row.paymentMethod as keyof typeof paymentLabels] ?? row.paymentMethod}</small>}</td><td>{dateLabel(row.status === "PAID" ? row.paidAt : row.createdAt)}</td><td>{row.htGnf === null ? "-" : money(row.htGnf)}</td><td>{row.vatGnf === null ? "-" : money(row.vatGnf)}</td><td><strong>{money(row.amountGnf)}</strong></td><td><div className="saas-actions"><button className="saas-icon-btn" type="button" disabled={!!busy} title={row.status === "PAID" ? "Télécharger le reçu" : "Télécharger la pro forma"} aria-label={`Télécharger le document ${row.reference}`} onClick={() => void perform(row.id, () => downloadSaasReceipt(row.id, true, row.status === "PAID"))}><Download size={15} aria-hidden="true" /></button>{owner && run && row.clientAvailable !== false && row.revision !== undefined && <button type="button" className="saas-icon-btn saas-danger" disabled={mutating || !!busy} title={row.status === "PAID" ? "Annuler le paiement de test" : "Annuler l'appel de paiement"} aria-label={`Annuler ${row.reference}`} onClick={() => chooseCancellation(row)}><X size={15} aria-hidden="true" /></button>}</div></td>
      </tr>)}</tbody></table></div> : <p className="saas-muted">Aucune opération pour ces critères.</p>}
      {ledger.data && ledger.data.total > ledger.data.limit && <div className="saas-pagination"><small>Page {page} / {Math.ceil(ledger.data.total / ledger.data.limit)}</small><div className="saas-actions"><button className="saas-icon-btn" type="button" aria-label="Page précédente" disabled={page <= 1} onClick={() => setPage(n => n - 1)}><ChevronLeft size={16} aria-hidden="true" /></button><button className="saas-icon-btn" type="button" aria-label="Page suivante" disabled={page * ledger.data.limit >= ledger.data.total || page >= 10000} onClick={() => setPage(n => n + 1)}><ChevronRight size={16} aria-hidden="true" /></button></div></div>}
    </section>}
  </section>;
}
