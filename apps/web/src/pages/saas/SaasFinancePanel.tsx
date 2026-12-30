import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, ChevronLeft, ChevronRight, CircleAlert, CreditCard, Download, FileSpreadsheet, FileText, RefreshCw, Search, TrendingUp, Wallet, X, type LucideIcon } from "lucide-react";
import { dateLabel, downloadSaasReceipt, money, paymentLabels, saasGet, type FinanceLedger, type FinanceOverview } from "../../features/saas/saas-api";

const monthName = (month: number) => new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2020, month - 1, 1)));
const labels = { PAID: "Confirmé", PENDING: "À régler", DECLARED: "À vérifier" } as const;
type Scope = "paid" | "open" | "pending" | "declared";
function FinanceMetric({ icon: Icon, label, value, note }: { icon: LucideIcon; label: string; value: string; note?: string }) {
  return <div className="saas-card saas-stat"><div className="saas-stat-label"><span className="saas-stat-icon"><Icon size={16} aria-hidden="true" /></span><span>{label}</span></div>
    <strong className="saas-stat-value">{value}</strong>{note && <small>{note}</small>}</div>;
}

function FinanceSummary({ data, onOpen, onRenewals }: { data: FinanceOverview; onOpen: (value: Scope) => void; onRenewals: () => void }) {
  const max = Math.max(1, ...data.months.map(item => item.amountGnf));
  const pending = data.open.find(row => row.status === "PENDING");
  const declared = data.open.find(row => row.status === "DECLARED");
  return <div className="saas-stack">
    <div className="saas-finance-heading"><h3>Encaissements {data.year}</h3><small>Confirmations enregistrées • GNF</small></div>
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
    </section>
    <div className="saas-finance-columns">
      <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Encaissements par offre</h3><small>{data.year}</small></div>{data.offers.length ? <div className="saas-finance-table-wrap" tabIndex={0} aria-label="Encaissements par offre"><table className="saas-finance-table"><thead><tr><th>Offre</th><th>Règlements</th><th>Confirmé</th></tr></thead><tbody>{data.offers.map(row => <tr key={row.id}><th scope="row">{row.name}</th><td>{row.count}</td><td>{money(row.amountGnf)}</td></tr>)}</tbody></table></div> : <p className="saas-muted">Aucun règlement confirmé.</p>}</section>
      <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Contrats payés par offre</h3><small>Actuellement</small></div>{data.activeOffers.length ? <div className="saas-finance-table-wrap" tabIndex={0} aria-label="Contrats par offre"><table className="saas-finance-table"><thead><tr><th>Offre</th><th>Contrats</th><th>MRR HT</th></tr></thead><tbody>{data.activeOffers.map(row => <tr key={row.id}><th scope="row">{row.name}</th><td>{row.contracts}</td><td>{money(row.mrrHtGnf)}</td></tr>)}</tbody></table></div> : <p className="saas-muted">Aucun contrat payant en cours.</p>}</section>
    </div>
  </div>;
}

export default function SaasFinancePanel({ userKey, onRenewals }: { userKey: string; onRenewals: () => void }) {
  const currentYear = new Date().getUTCFullYear();
  const [year, setYear] = useState(currentYear);
  const [scope, setScope] = useState<Scope>("paid");
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const overview = useQuery({ queryKey: ["saas", "finance", userKey, year], queryFn: ({ signal }) => saasGet<FinanceOverview>(`/platform/finance?year=${year}`, signal), retry: false, refetchInterval: 60_000, refetchIntervalInBackground: false });
  const ledger = useQuery({ queryKey: ["saas", "finance", "ledger", userKey, year, scope, page, query], queryFn: ({ signal }) => saasGet<FinanceLedger>(`/platform/finance/ledger?year=${year}&scope=${scope}&page=${page}&q=${encodeURIComponent(query)}`, signal), retry: false, refetchInterval: 60_000, refetchIntervalInBackground: false });
  function changeScope(next: Scope) { setScope(next); setPage(1); }
  function search(event: FormEvent) { event.preventDefault(); setQuery(draft.trim()); setPage(1); }
  async function perform(key: string, action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(key); setError("");
    try { await action(); } catch { setError("Téléchargement impossible. Veuillez réessayer."); } finally { setBusy(null); }
  }
  const exportReport = (kind: "xlsx" | "pdf") => {
    if (!overview.data) return;
    const data = overview.data;
    void perform(kind, async () => { const module = await import("../../features/saas/saas-finance-export");
      if (kind === "xlsx") module.downloadFinanceWorkbook(data); else await module.downloadFinancePdf(data); });
  };
  return <section className="saas-stack saas-finance" aria-label="Finances SaaS">
    <div className="saas-card saas-section-heading"><div><h2>Pilotage financier</h2><small>Synthèse des encaissements et des abonnements</small></div><div className="saas-actions saas-finance-toolbar"><label>Exercice<select value={year} onChange={event => { setYear(Number(event.target.value)); setPage(1); }}>
      {Array.from({ length: currentYear - 1999 }, (_, i) => currentYear - i).map(value => <option key={value} value={value}>{value}</option>)}
    </select></label><button type="button" className="saas-icon-btn" aria-label="Actualiser les données financières" title="Actualiser" onClick={() => { void overview.refetch(); void ledger.refetch(); }}><RefreshCw size={16} aria-hidden="true" /></button>
      <button type="button" className="saas-icon-btn" aria-label="Exporter la synthèse Excel" data-tooltip="Synthèse Excel" title="Synthèse Excel" disabled={!overview.data || !!busy} onClick={() => exportReport("xlsx")}><FileSpreadsheet size={16} aria-hidden="true" /></button>
      <button type="button" className="saas-icon-btn" aria-label="Exporter la synthèse PDF" data-tooltip="Synthèse PDF" title="Synthèse PDF" disabled={!overview.data || !!busy} onClick={() => exportReport("pdf")}><FileText size={16} aria-hidden="true" /></button>
    </div></div>
    {error && <div role="alert" className="saas-alert"><CircleAlert size={16} aria-hidden="true" /><p>{error}</p><button className="saas-icon-btn" type="button" aria-label="Fermer le message" onClick={() => setError("")}><X size={16} aria-hidden="true" /></button></div>}
    {overview.isLoading ? <p role="status" className="saas-card saas-muted">Chargement des indicateurs.</p> : overview.isError ? <p className="saas-card" role="alert">Impossible de charger la synthèse financière.</p> : overview.data && <FinanceSummary data={overview.data} onOpen={value => { changeScope(value); setDraft(""); setQuery(""); document.getElementById("saas-finance-ledger")?.scrollIntoView({ block: "start" }); }} onRenewals={onRenewals} />}
    <section className="saas-card saas-stack" id="saas-finance-ledger"><div className="saas-section-heading"><h3>Journal financier</h3><small>{ledger.data?.total ?? 0} opération(s)</small></div>
      <div className="saas-finance-filters"><label>Statut<select value={scope} onChange={event => changeScope(event.target.value as Scope)}><option value="paid">Confirmés en {year}</option><option value="open">Tous les appels ouverts</option><option value="pending">À régler</option><option value="declared">À vérifier</option></select></label>
        <form className="saas-search" onSubmit={search} role="search" aria-label="Recherche des opérations"><div className="saas-search-field"><Search size={15} aria-hidden="true" /><input aria-label="Référence, offre ou entreprise facturée" value={draft} onChange={event => setDraft(event.target.value)} maxLength={80} placeholder="Référence, offre, entreprise" />{(draft || query) && <button type="button" className="saas-icon-btn" title="Effacer" aria-label="Effacer la recherche" onClick={() => { setDraft(""); setQuery(""); setPage(1); }}><X size={15} aria-hidden="true" /></button>}</div><button type="submit" className="saas-icon-btn" title="Rechercher" aria-label="Rechercher dans le journal"><Search size={15} aria-hidden="true" /></button></form></div>
      <small>Recherche par référence, offre ou nom de facturation enregistré. Les appels ouverts couvrent tous les exercices.</small>
      {ledger.isLoading ? <p role="status">Chargement.</p> : ledger.isError ? <p role="alert">Impossible de charger le journal.</p> : ledger.data?.items.length ? <div className="saas-finance-table-wrap" tabIndex={0} aria-label="Journal des opérations, tableau défilant"><table className="saas-finance-table saas-finance-ledger"><thead><tr><th>Entreprise / Référence</th><th>Offre</th><th>Statut</th><th>Date</th><th>HT</th><th>TVA</th><th>Montant</th><th><span className="saas-finance-visually-hidden">Document</span></th></tr></thead><tbody>{ledger.data.items.map(row => <tr key={row.id}>
        <th scope="row"><strong>{row.name}</strong><small>{row.reference}</small></th><td>{row.planName}</td><td><span className={`saas-badge saas-badge--${row.status.toLowerCase()}`}>{labels[row.status]}</span>{row.paymentMethod && <small>{paymentLabels[row.paymentMethod as keyof typeof paymentLabels] ?? row.paymentMethod}</small>}</td><td>{dateLabel(row.status === "PAID" ? row.paidAt : row.createdAt)}</td><td>{row.htGnf === null ? "—" : money(row.htGnf)}</td><td>{row.vatGnf === null ? "—" : money(row.vatGnf)}</td><td><strong>{money(row.amountGnf)}</strong></td><td><button className="saas-icon-btn" type="button" disabled={!!busy} title={row.status === "PAID" ? "Télécharger le reçu" : "Télécharger la pro forma"} aria-label={`Télécharger le document ${row.reference}`} onClick={() => void perform(row.id, () => downloadSaasReceipt(row.id, true, row.status === "PAID"))}><Download size={15} aria-hidden="true" /></button></td>
      </tr>)}</tbody></table></div> : <p className="saas-muted">Aucune opération pour ces critères.</p>}
      {ledger.data && ledger.data.total > ledger.data.limit && <div className="saas-pagination"><small>Page {page} / {Math.ceil(ledger.data.total / ledger.data.limit)}</small><div className="saas-actions"><button className="saas-icon-btn" type="button" aria-label="Page précédente" disabled={page <= 1} onClick={() => setPage(n => n - 1)}><ChevronLeft size={16} aria-hidden="true" /></button><button className="saas-icon-btn" type="button" aria-label="Page suivante" disabled={page * ledger.data.limit >= ledger.data.total || page >= 10000} onClick={() => setPage(n => n + 1)}><ChevronRight size={16} aria-hidden="true" /></button></div></div>}
    </section>
  </section>;
}
