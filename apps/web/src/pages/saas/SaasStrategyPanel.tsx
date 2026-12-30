import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Bell, Building2, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, LayoutDashboard, RefreshCw, Save, Search, Settings2, ShieldAlert, Target, TrendingUp, Users, Wallet, X, type LucideIcon } from "lucide-react";
import { dateLabel, money, saasGet, saasPatch } from "../../features/saas/saas-api";
import { strategyRiskLabels, strategyRiskSeverity, type StrategyOverview, type StrategyRiskPage, type StrategySettings, type StrategySignal } from "../../features/saas/saas-strategy-api";
import "./saas-strategy.css";

type View = "summary" | "risks" | "settings";
const numeric = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
const shortMonthFormat = new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "UTC" });
const monthDate = (value: string) => new Date(`${value}-01T00:00:00Z`);
const monthLabel = (value: string) => monthFormat.format(monthDate(value));
const monthShort = (value: string) => shortMonthFormat.format(monthDate(value));
const pct = (value: number | null) => value === null ? "Non calculé" : `${numeric.format(value)} %`;
const errorMessage = (error: unknown, fallback: string) => (error as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;
const localMonth = () => new Date().toISOString().slice(0, 7);
const annualMoneyLimit = 42_480_000_000;

function IconButton({ icon: Icon, label, onClick, disabled = false }: { icon: LucideIcon; label: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="saas-icon-btn" title={label} aria-label={label} disabled={disabled} onClick={onClick}><Icon size={15} aria-hidden="true" /></button>;
}
function Metric({ icon: Icon, title, value, note }: { icon: LucideIcon; title: string; value: string | number; note: string }) {
  return <article className="saas-card saas-strategy-metric"><div><Icon size={16} aria-hidden="true" /><span>{title}</span></div><strong>{value}</strong><small>{note}</small></article>;
}
function LoadError({ text, retry }: { text: string; retry: () => void }) {
  return <div className="saas-card saas-strategy-error" role="alert"><CircleAlert size={16} aria-hidden="true" /><p>{text}</p><button className="saas-secondary" type="button" onClick={retry}><RefreshCw size={15} aria-hidden="true" /> Réessayer</button></div>;
}
function GoalProgress({ title, actual, target, progress, note }: { title: string; actual: string; target: string | null; progress: number | null; note?: string }) {
  return <div className="saas-strategy-goal"><div className="saas-strategy-goal-head"><span>{title}</span><strong>{progress === null ? "Non défini" : pct(progress)}</strong></div>
    <div className="saas-strategy-goal-values"><strong>{actual}</strong><small>{target === null ? "Objectif à définir" : `sur ${target}`}</small></div>
    {progress !== null && <progress max={100} value={Math.min(100, Math.max(0, progress))} aria-label={title} aria-valuetext={pct(progress)} />}{note && <small>{note}</small>}</div>;
}

function GrowthChart({ data }: { data: StrategyOverview }) {
  const maximum = Math.max(1, ...data.growth.flatMap(row => [row.registered, row.firstPaid]));
  return <section className="saas-card saas-stack">
    <div className="saas-section-heading"><h3>Croissance des entreprises</h3><small>12 derniers mois</small></div>
    <div className="saas-strategy-legend"><span><i className="strategy-registration" /> Inscriptions</span><span><i className="strategy-acquisition" /> Premiers abonnements confirmés</span></div>
    <div className="saas-strategy-chart-scroll" tabIndex={0} aria-label="Graphique mensuel, défilement horizontal si nécessaire">
      <div className="saas-strategy-chart" role="list">
        {data.growth.map(row => <div className="saas-strategy-chart-column" key={row.month} role="listitem" title={`${monthLabel(row.month)} : ${row.registered} inscriptions, ${row.firstPaid} premiers abonnements`} aria-label={`${monthLabel(row.month)} : ${row.registered} inscriptions et ${row.firstPaid} premiers abonnements`}>
          <div className="saas-strategy-chart-track" aria-hidden="true"><div className="strategy-registration" style={{ height: `${row.registered / maximum * 100}%` }} /><div className="strategy-acquisition" style={{ height: `${row.firstPaid / maximum * 100}%` }} /></div>
          <small>{monthShort(row.month)}{row.month === data.month ? "*" : ""}</small>
        </div>)}
      </div>
    </div><details className="saas-disclosure"><summary>Valeurs mensuelles</summary><div className="saas-strategy-table-wrap" tabIndex={0} aria-label="Tableau de croissance"><table className="saas-strategy-table"><thead><tr><th>Mois</th><th>Inscriptions</th><th>Premiers abonnements</th></tr></thead><tbody>{data.growth.map(row => <tr key={row.month}><th scope="row">{monthLabel(row.month)}</th><td>{row.registered}</td><td>{row.firstPaid}</td></tr>)}</tbody></table></div></details><small>* Mois en cours. Les inscriptions recensent les espaces encore enregistrés ; les premiers abonnements sont dédupliqués par entreprise, indépendamment de sa date d'inscription.</small>
  </section>;
}

function StrategySummary({ data, navigate }: { data: StrategyOverview; navigate: (target: StrategySignal["target"]) => void }) {
  const { portfolio, settings, retention, goals, breakEven, risks, costHistory } = data;
  return <div className="saas-stack saas-strategy-summary">
    <div className="saas-strategy-metrics">
      <Metric icon={Wallet} title="Revenu mensuel récurrent HT" value={money(portfolio.mrrHtGnf)} note={`${portfolio.known}/${portfolio.activePaid} contrats ventilés${portfolio.complete ? "" : " · montant partiel"}`} />
      <Metric icon={Building2} title="Contrats payés actifs" value={portfolio.activePaid} note={`${goals.newPaid} premier(s) abonnement(s) ce mois`} />
      <Metric icon={Users} title="Fidélisation de la cohorte" value={pct(retention.retentionPct)} note={`${monthLabel(retention.month)} · ${retention.retained}/${retention.opening} contrats conservés`} />
      <Metric icon={ShieldAlert} title="Désabonnement observé" value={pct(retention.churnPct)} note={`${retention.lost} perte(s) de couverture payée dans la cohorte`} />
    </div>
    <section className="saas-card saas-stack">
      <div className="saas-section-heading"><div><h3>Prévisions récurrentes HT</h3><small>Scénarios à partir du mois prochain</small></div><IconButton icon={Settings2} label="Modifier les hypothèses" onClick={() => navigate("settings")} /></div>
      <div className="saas-strategy-horizons">{data.forecast.map(row => <article key={row.horizon} className="saas-strategy-horizon"><span><CalendarClock size={14} aria-hidden="true" /> {row.horizon} mois</span><strong>{money(row.scenarioHtGnf)}</strong><small>Base constante : {money(row.baselineHtGnf)}</small></article>)}</div>
      <small>Hypothèses : {pct(settings.retentionBps / 100)} du revenu récurrent conservé chaque mois ; {money(settings.additionalMrrHtGnf)} de nouveau revenu mensuel ajouté. La base constante suppose le maintien du portefeuille connu. Il ne s'agit pas de nouveaux encaissements, notamment pour les abonnements prépayés.</small>
      {!portfolio.complete && <div className="saas-alert" role="status"><CircleAlert size={15} aria-hidden="true" /><p>Prévision partielle : des contrats payés ne disposent pas d'un montant HT mensuel vérifiable.</p></div>}
      <details className="saas-disclosure"><summary>Détail des 12 mois projetés</summary><div className="saas-strategy-table-wrap" tabIndex={0} aria-label="Tableau des projections mensuelles"><table className="saas-strategy-table"><thead><tr><th>Mois</th><th>Base constante</th><th>Scénario HT</th></tr></thead><tbody>{data.forecastMonths.map(row => <tr key={row.month}><th scope="row">{monthLabel(row.month)}</th><td>{money(row.baselineHtGnf)}</td><td>{money(row.scenarioHtGnf)}</td></tr>)}</tbody></table></div></details>
    </section>
    <div className="saas-strategy-columns">
      <section className="saas-card saas-stack"><div className="saas-section-heading"><div><h3>Objectifs commerciaux</h3><small>{monthLabel(data.month)}</small></div><IconButton icon={Target} label="Définir les objectifs" onClick={() => navigate("settings")} /></div>
        <GoalProgress title="Encaissements HT confirmés" actual={money(goals.confirmed.htGnf)} target={settings.targetRevenueHtGnf === null ? null : money(settings.targetRevenueHtGnf)} progress={goals.revenueProgressPct} note={goals.confirmed.unallocatedCount ? `${goals.confirmed.unallocatedCount} règlement(s) non ventilé(s), progression partielle.` : undefined} />
        <GoalProgress title="Nouvelles entreprises payantes" actual={`${goals.newPaid}`} target={settings.targetNewPaidClients === null ? null : `${settings.targetNewPaidClients}`} progress={goals.clientsProgressPct} />
        <small>{pct(goals.elapsedPct)} du mois écoulé (repère linéaire, non une échéance contractuelle).</small>
      </section>
      <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Seuil de rentabilité</h3><IconButton icon={Settings2} label="Paramétrer les coûts fixes et variables" onClick={() => navigate("settings")} /></div>
        <div className="saas-strategy-break-even"><span>Revenu HT mensuel nécessaire</span><strong>{breakEven.thresholdHtGnf === null ? "À paramétrer" : money(breakEven.thresholdHtGnf)}</strong></div>
        <div className="saas-strategy-facts"><div><span>Coûts fixes mensuels</span><strong>{settings.fixedCostHtGnf === null ? "—" : money(settings.fixedCostHtGnf)}</strong></div><div><span>Coûts variables / revenu</span><strong>{pct(settings.variableCostBps === null ? null : settings.variableCostBps / 100)}</strong></div>{breakEven.gapHtGnf !== null && <div><span>Écart revenu récurrent / seuil</span><strong className={breakEven.gapHtGnf < 0 ? "strategy-negative" : "strategy-positive"}>{money(breakEven.gapHtGnf)}</strong></div>}
          <div><span>Moyenne des charges saisies<small>3 derniers mois clôturés · {costHistory.monthsWithCosts}/3 renseigné(s)</small></span><strong>{costHistory.averageHtGnf === null ? "—" : money(costHistory.averageHtGnf)}</strong></div></div>
        <small>Seuil de gestion modélisé : coûts fixes ÷ (1 − taux variable). Les charges du journal ne sont pas automatiquement traitées comme des coûts fixes.</small>
      </section>
    </div>
    <GrowthChart data={data} />
    <section className="saas-card saas-stack"><div className="saas-section-heading"><div><h3>Risques et fidélisation</h3><small>Signaux vérifiables, non une prédiction de comportement</small></div><button type="button" className="saas-secondary" onClick={() => navigate("risks")}><ArrowUpRight size={15} aria-hidden="true" /> Dossiers</button></div>
      <div className="saas-strategy-risk-summary"><div><span>À surveiller</span><strong>{risks.total}</strong></div><div><span>Prioritaires</span><strong className="strategy-negative">{risks.high}</strong></div><div><span>Échéances à 30 j</span><strong>{risks.renewals}</strong></div><div><span>Règlements à vérifier</span><strong>{risks.declared}</strong></div></div>
      <small>Fidélisation : parmi les entreprises couvertes par un contrat payé à l'ouverture du mois clôturé, combien restent couvertes à sa fermeture. Une perte de couverture est réversible et ne prouve pas une résiliation définitive. Les suspensions historiques ne sont pas reconstruites.</small>
    </section>
    <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Signaux financiers</h3><small>{data.signals.length} signal(aux)</small></div>
      {!data.signals.length ? <div className="saas-strategy-empty"><CheckCircle2 size={17} aria-hidden="true" /><p>Aucun signal selon les règles de pilotage.</p></div> : <div className="saas-strategy-signals">{data.signals.map(signal => <button type="button" key={signal.code} className={`saas-strategy-signal strategy-signal-${signal.level}`} onClick={() => navigate(signal.target)}><CircleAlert size={16} aria-hidden="true" /><span>{signal.message}</span><ChevronRight size={14} aria-hidden="true" /></button>)}</div>}
      <small>Les signaux sont recalculés à l'ouverture ou à l'actualisation. Les alertes commerciales existantes restent disponibles dans Notifications.</small>
    </section>
  </div>;
}

function RiskPanel({ userKey, onCompany }: { userKey: string; onCompany: (id: string) => void }) {
  const [page, setPage] = useState(1), [draft, setDraft] = useState(""), [q, setQuery] = useState(""), [severity, setSeverity] = useState("all");
  const params = new URLSearchParams({ page: String(page), q, severity });
  const query = useQuery({ queryKey: ["saas", "strategy", userKey, "risks", page, q, severity], queryFn: ({ signal }) => saasGet<StrategyRiskPage>(`/platform/strategy/risks?${params}`, signal), staleTime: 45_000, retry: false, refetchOnWindowFocus: false });
  function search(event: FormEvent) { event.preventDefault(); setQuery(draft.trim()); setPage(1); }
  return <section className="saas-card saas-stack"><div className="saas-section-heading"><div><h3>Entreprises à surveiller</h3><small>Entreprises déjà abonnées, une ligne par dossier et ses motifs de suivi.</small></div><IconButton icon={RefreshCw} label="Actualiser les risques" onClick={() => void query.refetch()} disabled={query.isFetching} /></div>
    <form className="saas-strategy-risk-filters" onSubmit={search} role="search"><label>Priorité<select value={severity} onChange={event => { setSeverity(event.target.value); setPage(1); }}><option value="all">Toutes</option><option value="high">Prioritaire</option><option value="medium">À suivre</option><option value="low">À surveiller</option></select></label>
      <div className="saas-search"><div className="saas-search-field"><Search size={15} aria-hidden="true" /><input aria-label="Rechercher une entreprise" placeholder="Entreprise, raison sociale…" value={draft} maxLength={80} onChange={event => setDraft(event.target.value)} />{(draft || q) && <IconButton icon={X} label="Effacer la recherche" onClick={() => { setDraft(""); setQuery(""); setPage(1); }} />}</div><button type="submit" className="saas-icon-btn" title="Rechercher" aria-label="Rechercher"><Search size={15} aria-hidden="true" /></button></div></form>
    {query.isLoading ? <p className="saas-muted" role="status">Analyse des dossiers…</p> : query.isError ? <LoadError text="Impossible de charger les entreprises à surveiller." retry={() => void query.refetch()} /> : query.data && <>
      <small>{query.data.total} entreprise(s)</small>
      {query.data.items.length === 0 ? <div className="saas-strategy-empty"><ShieldAlert size={19} aria-hidden="true" /><p>Aucun dossier correspondant aux critères.</p></div> : <ul className="saas-strategy-risk-list">{query.data.items.map(row => <li key={row.id} className="saas-strategy-risk-row">
        <div className="saas-strategy-risk-company"><span className="saas-strategy-company-icon"><Building2 size={16} aria-hidden="true" /></span><div><strong>{row.name}</strong><small>{row.planName}</small><span className={`saas-strategy-priority strategy-priority-${row.severity}`}>{strategyRiskSeverity[row.severity]}</span></div></div>
        <div className="saas-strategy-risk-tags">{row.reasons.map(reason => <span key={reason}>{strategyRiskLabels[reason] ?? reason}</span>)}</div>
        <div className="saas-strategy-risk-dates"><small>Échéance</small><strong>{dateLabel(row.endsAt)}</strong>{row.openAmountGnf !== null && <><small>{row.paymentStatus === "DECLARED" ? "À vérifier" : "Appel ouvert"}</small><strong>{money(row.openAmountGnf)}</strong></>}</div>
        <IconButton icon={ArrowUpRight} label={`Ouvrir le dossier de ${row.name}`} onClick={() => onCompany(row.id)} />
      </li>)}</ul>}
      <div className="saas-pagination"><small>Page {page} / {Math.max(1, Math.ceil(query.data.total / query.data.limit))}</small><div className="saas-actions"><IconButton icon={ChevronLeft} label="Page précédente" disabled={page <= 1} onClick={() => setPage(value => value - 1)} /><IconButton icon={ChevronRight} label="Page suivante" disabled={page * query.data.limit >= query.data.total} onClick={() => setPage(value => value + 1)} /></div></div>
    </>}
  </section>;
}

const asValue = (value: number | null) => value === null ? "" : String(value);
function SettingsForm({ settings, onSave, saving }: { settings: StrategySettings; onSave: (input: StrategySettings) => void; saving: boolean }) {
  const [draft, setDraft] = useState({ revenue: asValue(settings.targetRevenueHtGnf), clients: asValue(settings.targetNewPaidClients), retention: String(settings.retentionBps / 100),
    additional: String(settings.additionalMrrHtGnf), fixed: asValue(settings.fixedCostHtGnf), variable: asValue(settings.variableCostBps === null ? null : settings.variableCostBps / 100) });
  const [invalid, setInvalid] = useState("");
  const field = (name: keyof typeof draft, value: string) => setDraft(current => ({ ...current, [name]: value }));
  function submit(event: FormEvent) {
    event.preventDefault(); setInvalid("");
    const input: StrategySettings = { month: settings.month, revision: settings.revision,
      targetRevenueHtGnf: draft.revenue === "" ? null : Number(draft.revenue), targetNewPaidClients: draft.clients === "" ? null : Number(draft.clients),
      retentionBps: Math.round(Number(draft.retention) * 100), additionalMrrHtGnf: Number(draft.additional), fixedCostHtGnf: draft.fixed === "" ? null : Number(draft.fixed),
      variableCostBps: draft.variable === "" ? null : Math.round(Number(draft.variable) * 100) };
    if ([input.targetRevenueHtGnf, input.targetNewPaidClients, input.additionalMrrHtGnf, input.fixedCostHtGnf].some(value => value !== null && !Number.isSafeInteger(value))) { setInvalid("Les montants en GNF et le nombre de clients doivent être entiers."); return; }
    onSave(input);
  }
  return <form className="saas-stack" onSubmit={submit}>
    <div className="saas-strategy-fieldset"><h4>Objectifs du mois</h4><div className="saas-form-grid"><label>Encaissements HT cibles (GNF)<input type="number" inputMode="numeric" min={1} max={annualMoneyLimit} step={1} placeholder="Non défini" value={draft.revenue} onChange={event => field("revenue", event.target.value)} disabled={saving} /></label><label>Premiers abonnements cibles<input type="number" inputMode="numeric" min={1} max={100000} step={1} placeholder="Non défini" value={draft.clients} onChange={event => field("clients", event.target.value)} disabled={saving} /></label></div></div>
    <div className="saas-strategy-fieldset"><h4>Hypothèses de prévision</h4><div className="saas-form-grid"><label>Part du revenu récurrent conservée / mois (%)<input type="number" required min={0} max={100} step={0.01} value={draft.retention} onChange={event => field("retention", event.target.value)} disabled={saving} /></label><label>Nouveau revenu mensuel récurrent ajouté (GNF HT)<input type="number" required min={0} max={annualMoneyLimit} step={1} value={draft.additional} onChange={event => field("additional", event.target.value)} disabled={saving} /></label></div><small>Ces hypothèses modélisent un scénario, sans changer les offres, les licences ni la facturation des entreprises.</small></div>
    <div className="saas-strategy-fieldset"><h4>Coûts de référence</h4><div className="saas-form-grid"><label>Coûts fixes mensuels (GNF HT)<input type="number" inputMode="numeric" min={0} max={annualMoneyLimit} step={1} placeholder="Non renseigné" value={draft.fixed} onChange={event => field("fixed", event.target.value)} disabled={saving} /></label><label>Coûts variables / revenu HT (%)<input type="number" min={0} max={99.99} step={0.01} placeholder="Non renseigné" value={draft.variable} onChange={event => field("variable", event.target.value)} disabled={saving} /></label></div><small>Saisissez vos hypothèses réelles. Un taux nul doit être explicitement saisi si vous n'avez pas de charges variables.</small></div>
    {invalid && <p className="strategy-negative" role="alert">{invalid}</p>}
    <div className="saas-form-footer saas-form-footer--end"><button type="submit" className="saas-primary" disabled={saving}><Save size={15} aria-hidden="true" /> {saving ? "Enregistrement…" : "Enregistrer"}</button></div>
  </form>;
}

function SettingsPanel({ userKey, currentMonth }: { userKey: string; currentMonth: string }) {
  const [month, setMonth] = useState(currentMonth), [saving, setSaving] = useState(false), [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const client = useQueryClient();
  const key = ["saas", "strategy", userKey, "settings", month];
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => saasGet<StrategySettings>(`/platform/strategy/settings?month=${encodeURIComponent(month)}`, signal), staleTime: 60_000, retry: false, refetchOnWindowFocus: false });
  const dates = Array.from({ length: 13 }, (_, index) => { const start = monthDate(currentMonth); return new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + index, 1)).toISOString().slice(0, 7); });
  async function save(input: StrategySettings) {
    if (saving) return;
    setSaving(true); setNotice(null);
    try { const response = await saasPatch("/platform/strategy/settings", input); client.setQueryData<StrategySettings>(key, response.data.data); await client.invalidateQueries({ queryKey: ["saas", "strategy", userKey, "summary"] }); setNotice({ error: false, text: "Objectifs et hypothèses enregistrés." }); }
    catch (error) { setNotice({ error: true, text: errorMessage(error, "Enregistrement impossible.") }); }
    finally { setSaving(false); }
  }
  return <section className="saas-card saas-stack"><div className="saas-section-heading"><div><h3>Objectifs et hypothèses</h3><small>Préparez le mois courant et les 12 prochains mois.</small></div><IconButton icon={RefreshCw} label="Actualiser les objectifs" onClick={() => void query.refetch()} disabled={query.isFetching || saving} /></div>
    <label className="saas-strategy-month-select">Mois de planification<select value={month} disabled={saving} onChange={event => { setMonth(event.target.value); setNotice(null); }}>{dates.map(value => <option key={value} value={value}>{monthLabel(value)}</option>)}</select></label>
    {month !== currentMonth && <small>Les hypothèses de ce mois seront utilisées lorsqu'il deviendra le mois courant. La projection affichée aujourd'hui utilise celles du mois courant.</small>}
    {notice && <div className={`saas-strategy-notice${notice.error ? " is-error" : ""}`} role={notice.error ? "alert" : "status"}>{notice.error ? <CircleAlert size={16} /> : <CheckCircle2 size={16} />}<span>{notice.text}</span><IconButton icon={X} label="Fermer le message" onClick={() => setNotice(null)} /></div>}
    {query.isLoading ? <p className="saas-muted" role="status">Chargement des paramètres…</p> : query.isError ? <LoadError text="Impossible de charger les paramètres de pilotage." retry={() => void query.refetch()} /> : query.data && <SettingsForm key={`${query.data.month}:${query.data.revision}`} settings={query.data} onSave={input => void save(input)} saving={saving} />}
  </section>;
}

export default function SaasStrategyPanel({ userKey, onFinance, onAlerts, onCompany }: { userKey: string; onFinance: () => void; onAlerts: () => void; onCompany: (id: string) => void }) {
  const [view, setView] = useState<View>("summary");
  const query = useQuery({ queryKey: ["saas", "strategy", userKey, "summary"], queryFn: ({ signal }) => saasGet<StrategyOverview>("/platform/strategy", signal), enabled: view === "summary", staleTime: 60_000, retry: false, refetchOnWindowFocus: false });
  function navigate(target: StrategySignal["target"]) { if (target === "finance") onFinance(); else if (target === "alerts") onAlerts(); else setView(target); }
  return <section className="saas-strategy saas-stack" aria-label="Pilotage stratégique SaaS"><div className="saas-card saas-section-heading"><div><h2>Pilotage stratégique</h2><small>{query.data ? `Situation au ${dateLabel(query.data.asOf)}` : "Croissance, objectifs et fidélisation"}</small></div>{view === "summary" && <IconButton icon={RefreshCw} label="Actualiser le pilotage" onClick={() => void query.refetch()} disabled={query.isFetching} />}</div>
    <nav className="saas-strategy-nav" aria-label="Sections du pilotage"><button type="button" className={view === "summary" ? "active" : ""} aria-pressed={view === "summary"} onClick={() => setView("summary")}><LayoutDashboard size={15} aria-hidden="true" /> Synthèse</button><button type="button" className={view === "risks" ? "active" : ""} aria-pressed={view === "risks"} onClick={() => setView("risks")}><Bell size={15} aria-hidden="true" /> Risques</button><button type="button" className={view === "settings" ? "active" : ""} aria-pressed={view === "settings"} onClick={() => setView("settings")}><TrendingUp size={15} aria-hidden="true" /> Objectifs</button></nav>
    {view === "risks" ? <RiskPanel userKey={userKey} onCompany={onCompany} /> : view === "settings" ? <SettingsPanel userKey={userKey} currentMonth={query.data?.month ?? localMonth()} /> : query.isLoading ? <div className="saas-card" role="status">Analyse des indicateurs…</div> : query.isError ? <LoadError text="Impossible de charger le pilotage stratégique." retry={() => void query.refetch()} /> : query.data && <StrategySummary data={query.data} navigate={navigate} />}
  </section>;
}
