import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, CreditCard, FileText, LogOut, Pencil, Plus, Receipt, RefreshCw, Save, Search, ShieldCheck, Users, Wallet, X, type LucideIcon } from "lucide-react";
import { useAuth } from "../../features/auth/auth.context";
import { saasGet, saasPost, saasPatch, useSaasAccount, licenseLabels, invoiceLabels, paymentLabels, money, dateLabel,
  type License, type Plan, type Invoice, type Client, type ClientDetail, type CommercialOverview } from "../../features/saas/saas-api";
import "./saas-page.css";

type Run = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
const eventLabels: Record<string, string> = {
  LICENSE_TRIAL: "Essai ouvert", LICENSE_SUSPEND: "Licence suspendue", LICENSE_RESUME: "Licence réactivée",
  BILLING_ISSUED: "Appel de paiement émis", PAYMENT_DECLARED: "Paiement déclaré",
  PAYMENT_CONFIRMED: "Paiement confirmé", PAYMENT_REJECTED: "Déclaration rejetée", BILLING_CANCELLED: "Appel annulé",
};
function Status({ status, label }: { status: string; label: string }) {
  return <span className={`saas-badge saas-badge--${status.toLowerCase()}`}>{label}</span>;
}
function IconAction({ icon: Icon, label, onClick, disabled, type = "button" }: {
  icon: LucideIcon; label: string; onClick?: () => void; disabled?: boolean; type?: "button" | "submit";
}) {
  return <button type={type} className="saas-icon-btn" data-ui-action="compact" data-tooltip={label}
    aria-label={label} disabled={disabled} onClick={onClick}><Icon size={16} aria-hidden="true" /></button>;
}
function Metric({ icon: Icon, label, value, children }: { icon: LucideIcon; label: string; value: ReactNode; children?: ReactNode }) {
  return <div className="saas-card saas-stat"><div className="saas-stat-label"><span className="saas-stat-icon"><Icon size={16} aria-hidden="true" /></span><span>{label}</span></div>
    <strong className="saas-stat-value">{value}</strong>{children && <div className="saas-stat-meta">{children}</div>}</div>;
}
function LicenseCards({ license, activeUsers }: { license: License; activeUsers: number | null }) {
  return <div className="saas-stats">
    <Metric icon={ShieldCheck} label="Licence" value={license.planName}><Status status={license.status} label={licenseLabels[license.status]} /></Metric>
    <Metric icon={Users} label="Comptes actifs" value={<>{activeUsers ?? "—"}{license.maxUsers !== null && <small> / {license.maxUsers}</small>}</>}>
      {activeUsers !== null && license.maxUsers !== null && license.maxUsers > 0 && <div className="saas-seat-meter" aria-hidden="true"><span className={activeUsers >= license.maxUsers ? "is-full" : ""} style={{ width: `${Math.min(100, activeUsers / license.maxUsers * 100)}%` }} /></div>}
      <small>{license.maxUsers === null ? "Sans limite contractuelle définie" : "Places de la licence"}</small>
    </Metric>
    <Metric icon={FileText} label="Échéance" value={dateLabel(license.endsAt)}><small>{license.status === "GRACE" ? `Accès jusqu'au ${dateLabel(license.graceEndsAt)}` : "Fin de période"}</small></Metric>
  </div>;
}

function CommercialSummary({ userKey }: { userKey: string }) {
  const overview = useQuery({ queryKey: ["saas", "overview", userKey], queryFn: ({ signal }) => saasGet<CommercialOverview>("/platform/overview", signal), staleTime: 30_000, retry: false });
  if (!overview.data) return overview.isError ? <div className="saas-card"><p role="alert">Indicateurs commerciaux indisponibles.</p><button className="saas-secondary" onClick={() => void overview.refetch()}>Réessayer</button></div> : null;
  const { total, counts, openAmountGnf, declaredCount, confirmedMonthGnf, monthStart } = overview.data;
  return <section className="saas-stack" aria-label="Indicateurs commerciaux">
    <div className="saas-section-heading"><h2>Activité commerciale</h2><small>{new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(monthStart))}</small></div>
    <div className="saas-stats">
      <Metric icon={Building2} label="Entreprises clientes" value={total}>
        {total > 0 && <div className="saas-distribution" aria-hidden="true">{(["ACTIVE", "TRIAL", "LEGACY", "GRACE", "EXPIRED", "SUSPENDED"] as const).filter(status => counts[status] > 0).map(status => <span key={status} className={`saas-distribution-${status.toLowerCase()}`} style={{ flexGrow: counts[status] }} />)}</div>}
        <small>{counts.ACTIVE} actives · {counts.TRIAL} en essai · {counts.LEGACY} historiques</small><small>{counts.GRACE} en grâce · {counts.EXPIRED + counts.SUSPENDED} bloquées</small>
      </Metric>
      <Metric icon={Wallet} label="Règlements validés ce mois" value={money(confirmedMonthGnf)}><small>Confirmations enregistrées</small></Metric>
      <Metric icon={CreditCard} label="Appels en cours" value={money(openAmountGnf)}><small>{declaredCount} déclaration(s) à vérifier</small></Metric>
    </div>
  </section>;
}

function PaymentForm({ invoice, platform, run, busy, onClose }: { invoice: Invoice; platform: boolean; run: Run; busy: boolean; onClose: () => void }) {
  const [method, setMethod] = useState<keyof typeof paymentLabels>("MOBILE_MONEY");
  const [provider, setProvider] = useState("");
  const [reference, setReference] = useState("");
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  return <form className="saas-inline-form" onSubmit={async event => {
    event.preventDefault();
    const ok = await run(() => saasPost(`${platform ? "/platform" : ""}/invoices/${invoice.id}/declare`,
      { revision: invoice.revision, method, provider, reference, amountGnf: invoice.amountGnf, paymentDate }), "Déclaration enregistrée. Une validation est nécessaire.");
    if (ok) onClose();
  }}>
    <div className="saas-section-heading"><h4>Déclarer un règlement</h4><IconAction icon={X} label="Fermer le formulaire" onClick={onClose} /></div>
    <div className="saas-form-grid">
      <label>Mode de paiement<select value={method} onChange={e => setMethod(e.target.value as typeof method)}>{Object.entries(paymentLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label>Opérateur, banque ou caisse<input required minLength={2} maxLength={80} value={provider} onChange={e => setProvider(e.target.value)} placeholder="Nom du prestataire" /></label>
      <label>Référence de transaction / reçu<input required minLength={3} maxLength={120} value={reference} onChange={e => setReference(e.target.value)} /></label>
      <label>Date du règlement<input required type="date" max={new Date().toISOString().slice(0, 10)} value={paymentDate} onChange={e => setPaymentDate(e.target.value)} /></label>
    </div>
    <div className="saas-form-footer"><span>Montant à vérifier : <strong>{money(invoice.amountGnf)}</strong></span><button className="saas-primary" disabled={busy} type="submit"><Save size={16} aria-hidden="true" /> Enregistrer</button></div>
  </form>;
}

function InvoiceList({ invoices, platform, busy, run }: { invoices: Invoice[]; platform: boolean; busy: boolean; run: Run }) {
  const [editing, setEditing] = useState<{ id: string; mode: "declare" | "confirm" | "reject" | "cancel" } | null>(null);
  const [reason, setReason] = useState("");
  const [verified, setVerified] = useState(false);
  function choose(id: string, mode: "declare" | "confirm" | "reject" | "cancel") {
    setEditing({ id, mode }); setReason(""); setVerified(false);
  }
  return <div className="saas-invoices">
    {invoices.length === 0 && <div className="saas-card saas-empty"><Receipt size={24} aria-hidden="true" /><p>Aucun appel de paiement enregistré.</p></div>}
    {invoices.map(invoice => <article className="saas-card saas-invoice" key={invoice.id}>
      <div className="saas-invoice-head"><div><strong>{invoice.planName} · {invoice.months} mois</strong><small>{invoice.reference} · {dateLabel(invoice.createdAt)}</small></div>
        <div className="saas-invoice-value"><strong>{money(invoice.amountGnf)}</strong><Status status={invoice.status} label={invoiceLabels[invoice.status]} /></div></div>
      {invoice.paymentReference && <div className="saas-invoice-meta">{invoice.paymentProvider} · {paymentLabels[invoice.paymentMethod as keyof typeof paymentLabels] ?? invoice.paymentMethod} · réf. {invoice.paymentReference} · {dateLabel(invoice.paymentDate)}</div>}
      {invoice.status === "PAID" && <div className="saas-invoice-meta"><CheckCircle2 size={15} /> Règlement confirmé le {dateLabel(invoice.paidAt)} · période du {dateLabel(invoice.periodStart)} au {dateLabel(invoice.periodEnd)}</div>}
      {invoice.note && <div className="saas-invoice-meta">{invoice.note}</div>}
      <div className="saas-actions">
        {invoice.status === "PENDING" && <button type="button" disabled={busy} onClick={() => choose(invoice.id, "declare")} className="saas-secondary"><Receipt size={16} aria-hidden="true" /> Déclarer le paiement</button>}
        {platform && invoice.status === "DECLARED" && <><button type="button" disabled={busy} className="saas-primary" onClick={() => choose(invoice.id, "confirm")}><CheckCircle2 size={16} aria-hidden="true" /> Vérifier et confirmer</button>
          <button type="button" disabled={busy} className="saas-secondary" onClick={() => choose(invoice.id, "reject")}><X size={16} aria-hidden="true" /> Rejeter</button></>}
        {platform && (invoice.status === "PENDING" || invoice.status === "DECLARED") && <button type="button" disabled={busy} className="saas-secondary saas-danger" onClick={() => choose(invoice.id, "cancel")}>Annuler</button>}
      </div>
      {editing?.id === invoice.id && (editing.mode === "declare"
        ? <PaymentForm invoice={invoice} platform={platform} run={run} busy={busy} onClose={() => setEditing(null)} />
        : <form className="saas-inline-form" onSubmit={async event => {
          event.preventDefault(); const mode = editing.mode;
          const ok = await run(() => saasPost(`/platform/invoices/${invoice.id}/${mode}`,
            mode === "confirm" ? { revision: invoice.revision } : { revision: invoice.revision, reason }),
          mode === "confirm" ? "Paiement confirmé et licence mise à jour." : "Appel de paiement mis à jour.");
          if (ok) setEditing(null);
        }}>
          <div className="saas-section-heading"><h4>{editing.mode === "confirm" ? "Confirmation du règlement" : editing.mode === "reject" ? "Rejet de la déclaration" : "Annulation de l'appel"}</h4>
            <IconAction icon={X} label="Fermer le formulaire" onClick={() => setEditing(null)} /></div>
          {editing.mode === "confirm" ? <label className="saas-check"><input required type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} />
            J'ai vérifié l'encaissement réel de {money(invoice.amountGnf)} et la référence auprès du prestataire.</label>
            : <label>Motif<input required minLength={3} maxLength={250} value={reason} onChange={e => setReason(e.target.value)} /></label>}
          <button type="submit" className="saas-primary" disabled={busy || (editing.mode === "confirm" && !verified)}>Confirmer l'action</button>
        </form>)}
    </article>)}
  </div>;
}

const blankPlan = { name: "", description: "", monthlyPriceGnf: 0, maxUsers: 25, active: true };
function Plans({ plans, run, busy }: { plans: Plan[]; run: Run; busy: boolean }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(blankPlan);
  const offerName = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editingId) offerName.current?.focus(); }, [editingId]);
  const reset = () => { setEditingId(null); setForm(blankPlan); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await run(() => editingId ? saasPatch(`/platform/plans/${editingId}`, form) : saasPost("/platform/plans", form), "Offre enregistrée.");
    if (ok) reset();
  };
  return <div className="saas-two-col saas-plans-layout"><section className="saas-card saas-stack"><div className="saas-section-heading"><h2>{editingId ? "Modifier l'offre" : "Créer une offre"}</h2>{editingId && <IconAction icon={Plus} label="Nouvelle offre" onClick={reset} />}</div>
    <form className="saas-stack" onSubmit={submit}>
      <label>Nom de l'offre<input ref={offerName} required maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Essentiel, Professionnel…" /></label>
      <label>Description<textarea maxLength={300} rows={3} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></label>
      <label>Tarif mensuel (GNF)<input type="number" inputMode="numeric" min={1} max={1000000000} step={1} required value={form.monthlyPriceGnf || ""} onChange={e => setForm({ ...form, monthlyPriceGnf: Number(e.target.value) })} /></label>
      <label>Nombre maximal de comptes actifs<input type="number" min={1} max={50000} step={1} required value={form.maxUsers || ""} onChange={e => setForm({ ...form, maxUsers: Number(e.target.value) })} /></label>
      <label className="saas-check"><input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} /> Offre disponible à la vente</label>
      <div className="saas-form-footer saas-form-footer--end"><button className="saas-primary" disabled={busy} type="submit">{editingId ? <Save size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}{editingId ? "Enregistrer" : "Créer l'offre"}</button></div>
    </form></section>
    <section className="saas-stack"><div className="saas-section-heading"><h2>Catalogue ({plans.length})</h2></div><div className="saas-plan-grid">{!plans.length && <div className="saas-card saas-empty"><CreditCard size={24} aria-hidden="true" /><p>Créez vos premières offres selon vos tarifs commerciaux.</p></div>}
      {plans.map(plan => <article className="saas-card saas-plan" key={plan.id}><div className="saas-section-heading"><h3>{plan.name}</h3><div className="saas-actions"><Status status={plan.active ? "ACTIVE" : "SUSPENDED"} label={plan.active ? "Disponible" : "Indisponible"} /><IconAction icon={Pencil} label={`Modifier l'offre ${plan.name}`} disabled={busy} onClick={() => { const { name, description, monthlyPriceGnf, maxUsers, active } = plan; setEditingId(plan.id); setForm({ name, description, monthlyPriceGnf, maxUsers, active }); }} /></div></div>
        <strong className="saas-price">{money(plan.monthlyPriceGnf)} <small>/ mois</small></strong><p>{plan.maxUsers} comptes actifs</p>{plan.description && <p>{plan.description}</p>}
        </article>)}</div></section>
  </div>;
}

function ClientContract({ client, plans, run, busy }: { client: ClientDetail; plans: Plan[]; run: Run; busy: boolean }) {
  const [planId, setPlanId] = useState("");
  const [months, setMonths] = useState(1);
  const [trialDays, setTrialDays] = useState(30);
  const [trialSeats, setTrialSeats] = useState(10);
  const [reason, setReason] = useState("");
  const plan = plans.find(item => item.id === planId);
  const open = client.invoices.some(row => row.status === "PENDING" || row.status === "DECLARED");
  return <div className="saas-stack"><LicenseCards license={client.license} activeUsers={client.activeUsers} />
    <div className="saas-two-col">
      <section className="saas-card saas-contract-card"><h3><Receipt size={16} aria-hidden="true" /> Contrat commercial</h3>
        {open ? <p className="saas-muted">Un appel de paiement est déjà en cours.</p> : <form className="saas-stack" onSubmit={async e => {
          e.preventDefault(); if (await run(() => saasPost(`/platform/clients/${client.id}/invoices`, { planId, months }), "Appel de paiement émis.")) setPlanId("");
        }}>
          <label>Offre<select required value={planId} onChange={e => setPlanId(e.target.value)}><option value="">Sélectionner</option>{plans.filter(item => item.active).map(item => <option key={item.id} value={item.id}>{item.name} · {money(item.monthlyPriceGnf)}</option>)}</select></label>
          <label>Périodicité<select value={months} onChange={e => setMonths(Number(e.target.value))}><option value={1}>Mensuelle</option><option value={3}>Trimestrielle</option><option value={6}>Semestrielle</option><option value={12}>Annuelle</option></select></label>
          <div className="saas-form-footer"><strong>{plan ? money(plan.monthlyPriceGnf * months) : "—"}</strong><button type="submit" className="saas-primary" disabled={busy || !plan}>Émettre</button></div>
        </form>}
      </section>
      <section className="saas-card saas-contract-card"><h3><ShieldCheck size={16} aria-hidden="true" /> Gestion de la licence</h3>
        {client.license.status === "LEGACY" ? <form className="saas-stack" onSubmit={e => { e.preventDefault(); void run(() => saasPost(`/platform/clients/${client.id}/license`, { action: "trial", days: trialDays, maxUsers: trialSeats }), "Essai ouvert."); }}>
          <label>Durée de l'essai (jours)<input required type="number" min={1} max={90} value={trialDays} onChange={e => setTrialDays(Number(e.target.value))} /></label>
          <label>Comptes actifs autorisés<input required type="number" min={1} max={50000} value={trialSeats} onChange={e => setTrialSeats(Number(e.target.value))} /></label>
          <button className="saas-secondary" type="submit" disabled={busy}>Activer un essai</button>
        </form> : <form className="saas-stack" onSubmit={async e => { e.preventDefault(); const action = client.license.status === "SUSPENDED" ? "resume" : "suspend";
          if (await run(() => saasPost(`/platform/clients/${client.id}/license`, { action, reason }), "État de la licence mis à jour.")) setReason("");
        }}>
          <label>Motif de l'action<input required minLength={3} maxLength={250} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <button type="submit" className={client.license.status === "SUSPENDED" ? "saas-primary" : "saas-secondary saas-danger"} disabled={busy}>{client.license.status === "SUSPENDED" ? "Lever la suspension" : "Suspendre la licence"}</button>
          <small>La suspension conserve les données et l'accès au règlement.</small>
        </form>}
      </section>
    </div>
    <h3>Appels de paiement</h3><InvoiceList invoices={client.invoices} platform run={run} busy={busy} />
    <details className="saas-card saas-disclosure"><summary>Journal des opérations commerciales ({client.events.length})</summary>
      {client.events.map(event => <div className="saas-history-row" key={event.id}><span>{eventLabels[event.action] ?? event.action}</span><small>{dateLabel(event.createdAt)}</small></div>)}</details>
  </div>;
}

function Clients({ plans, run, busy, userKey }: { plans: Plan[]; run: Run; busy: boolean; userKey: string }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (selected) detailHeading.current?.focus();
    else selectedButton.current?.focus();
  }, [selected]);
  const clients = useQuery({ queryKey: ["saas", "clients", userKey, query, page], queryFn: ({ signal }) =>
    saasGet<{ items: Client[]; total: number; limit: number }>(`/platform/clients?q=${encodeURIComponent(query)}&page=${page}`, signal), retry: false });
  const detail = useQuery({ queryKey: ["saas", "client", userKey, selected], queryFn: ({ signal }) => saasGet<ClientDetail>(`/platform/clients/${selected}`, signal), enabled: Boolean(selected), retry: false });
  return <div className={`saas-client-layout${selected ? " has-selection" : ""}`}><section className="saas-card saas-client-index">
    <div className="saas-section-heading"><h2>Entreprises clientes</h2><span className="saas-badge">{clients.data?.total ?? "—"}</span></div>
    <form className="saas-search" role="search" aria-label="Recherche des entreprises" onSubmit={e => { e.preventDefault(); setQuery(search); setPage(1); }}><div className="saas-search-field"><Search size={16} aria-hidden="true" /><input aria-label="Rechercher une entreprise" value={search} onChange={e => setSearch(e.target.value)} placeholder="Entreprise ou identifiant" />{(search || query) && <IconAction icon={X} label="Effacer la recherche" onClick={() => { setSearch(""); setQuery(""); setPage(1); }} />}</div><IconAction icon={Search} label="Rechercher" type="submit" /></form>
    {clients.isLoading && <p className="saas-muted">Chargement…</p>}{clients.isError && <p role="alert">Impossible de charger la liste.</p>}
    <div className="saas-client-list">{clients.data?.items.map(client => <button type="button" key={client.id} disabled={!client.manageable} aria-pressed={selected === client.id} onClick={event => { selectedButton.current = event.currentTarget; setSelected(client.id); }} className={`saas-client-row ${selected === client.id ? "is-selected" : ""}`}>
      <div className="saas-client-icon"><Building2 size={16} aria-hidden="true" /></div><div className="saas-client-copy"><strong>{client.name}</strong><small>{client.slug} · {client.activeUsers} comptes</small><Status status={client.license.status} label={client.manageable ? licenseLabels[client.license.status] : "Propriétaire · protégé"} /></div><ChevronRight className="saas-client-chevron" size={16} aria-hidden="true" />
    </button>)}</div>
    {clients.data && clients.data.items.length === 0 && <p className="saas-empty">Aucune entreprise trouvée.</p>}
    {clients.data && <div className="saas-pagination"><small>Page {page} / {Math.max(1, Math.ceil(clients.data.total / clients.data.limit))}</small><div className="saas-actions"><IconAction icon={ChevronLeft} label="Page précédente" disabled={page <= 1} onClick={() => setPage(p => p - 1)} /><IconAction icon={ChevronRight} label="Page suivante" disabled={page * clients.data.limit >= clients.data.total} onClick={() => setPage(p => p + 1)} /></div></div>}
  </section><section className="saas-client-detail">{!selected ? <div className="saas-card saas-empty"><Building2 size={24} /><p>Sélectionnez une entreprise pour gérer son contrat.</p></div> : <>
    <div className="saas-card saas-section-heading saas-client-heading"><div className="saas-client-heading-title"><IconAction icon={ArrowLeft} label="Retour aux entreprises" onClick={() => setSelected(null)} /><h2 ref={detailHeading} tabIndex={-1}>{detail.data?.name ?? "Entreprise sélectionnée"}</h2></div></div>
    {detail.isLoading && <p>Chargement…</p>}{detail.isError && <p role="alert">Impossible de charger cette entreprise.</p>}
    {detail.data && <ClientContract key={detail.data.id} client={detail.data} plans={plans} run={run} busy={busy} />}
  </>}</section></div>;
}

export default function SaasPage({ standalone = false }: { standalone?: boolean }) {
  const { user, logout } = useAuth();
  const account = useSaasAccount();
  const client = useQueryClient();
  const [tab, setTab] = useState<"mine" | "clients" | "plans">("mine");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const userKey = `${user?.tenantId}:${user?.id}`;
  const invoices = useQuery({ queryKey: ["saas", "invoices", userKey], queryFn: ({ signal }) => saasGet<Invoice[]>("/invoices", signal),
    enabled: Boolean(account.data?.admin && !account.data.owner && tab === "mine"), retry: false });
  const plans = useQuery({ queryKey: ["saas", "plans", userKey], queryFn: ({ signal }) => saasGet<Plan[]>("/platform/plans", signal),
    enabled: Boolean(account.data?.operator && tab !== "mine"), retry: false });
  const run: Run = async (action, text) => {
    if (busy) return false;
    setBusy(true); setNotice(null);
    try { await action(); setNotice({ error: false, text }); await client.invalidateQueries({ queryKey: ["saas"] }); return true; }
    catch (error) {
      const message = (error as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message;
      setNotice({ error: true, text: message ?? "Impossible d'effectuer cette opération. Veuillez réessayer." }); return false;
    } finally { setBusy(false); }
  };
  const Container = standalone ? "main" : "section";
  return <Container className={`saas-page${standalone ? " saas-page--standalone" : ""}`} aria-label={account.data?.operator ? "Administration SaaS" : "Abonnement"}>
    {standalone && <header className="saas-header"><div className="saas-header-title"><div className="saas-header-icon"><CreditCard size={16} aria-hidden="true" /></div><div><h1>Abonnement</h1><small>{account.data?.tenant.name ?? "Plateforme RH"}</small></div></div>
      <IconAction icon={LogOut} label="Déconnexion" onClick={() => void logout()} /></header>}
    <div className="saas-content">
      {account.isLoading ? <div className="saas-card saas-empty" role="status">Chargement de l'abonnement…</div> : account.isError || !account.data ? <div className="saas-card saas-empty"><p>Informations d'abonnement indisponibles.</p><button className="saas-secondary" onClick={() => void account.refetch()}><RefreshCw size={16} aria-hidden="true" /> Réessayer</button></div> : <>
        {account.data.license.blocked && <div className="saas-alert" role="status"><CircleAlert size={16} aria-hidden="true" /><div><strong>Accès métier suspendu</strong><p>Vos données sont conservées. {account.data.admin ? "Régularisez l'abonnement auprès de votre fournisseur." : "Contactez l'administrateur de votre entreprise."}</p></div></div>}
        {account.data.operator && <nav className="saas-tabs" aria-label="Gestion commerciale">
          <button type="button" className={tab === "mine" ? "active" : ""} aria-pressed={tab === "mine"} onClick={() => setTab("mine")}><Wallet size={16} aria-hidden="true" /> {account.data.owner ? "Vue d’ensemble" : "Mon abonnement"}</button>
          <button type="button" className={tab === "clients" ? "active" : ""} aria-pressed={tab === "clients"} onClick={() => setTab("clients")}><Building2 size={16} aria-hidden="true" /> Entreprises</button>
          <button type="button" className={tab === "plans" ? "active" : ""} aria-pressed={tab === "plans"} onClick={() => setTab("plans")}><CreditCard size={16} aria-hidden="true" /> Offres</button>
        </nav>}
        {account.data.operator && tab === "mine" && <CommercialSummary userKey={userKey} />}
        {notice && <div role={notice.error ? "alert" : "status"} className={`saas-notice ${notice.error ? "is-error" : ""}`}><span className="saas-notice-text">{notice.error ? <CircleAlert size={16} aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />}{notice.text}</span><IconAction icon={X} label="Fermer le message" onClick={() => setNotice(null)} /></div>}
        {tab === "mine" && account.data.owner ? <section className="saas-card saas-stack">
          <div className="saas-section-heading"><h2>Compte propriétaire</h2><Status status="ACTIVE" label="Espace interne · hors facturation" /></div>
          <div className="saas-invoice-meta"><ShieldCheck size={16} aria-hidden="true" /><span>{user?.fullName} · {user?.email}</span></div>
          <details className="saas-disclosure"><summary>Identifiants techniques du compte</summary><p>Entreprise : <code>{account.data.tenant.id}</code></p><p>Compte : <code>{user?.id}</code></p></details>
        </section> : tab === "mine" || !account.data.operator ? <div className="saas-stack">
          {account.data.operator && <h2>Mon abonnement</h2>}
          <LicenseCards license={account.data.license} activeUsers={account.data.activeUsers} />
          {account.data.supportContact && <section className="saas-card"><h3>Contact commercial</h3><p>{account.data.supportContact}</p></section>}
          {account.data.admin && account.data.paymentInstructions && <section className="saas-card"><h3>Modalités de règlement</h3><p className="saas-payment-instructions">{account.data.paymentInstructions}</p></section>}
          {account.data.admin && <><div className="saas-section-heading"><h2>Appels de paiement et règlements</h2><span className="saas-muted">GNF</span></div>
            {invoices.isLoading ? <p>Chargement…</p> : invoices.isError ? <p role="alert">Impossible de charger les appels de paiement.</p> : <InvoiceList invoices={invoices.data ?? []} platform={false} run={run} busy={busy} />}
            {account.data.license.status === "LEGACY" && <details className="saas-card saas-disclosure"><summary>Identifiants techniques du compte</summary><p>Entreprise : <code>{account.data.tenant.id}</code></p><p>Compte : <code>{user?.id}</code></p></details>}
          </>}
        </div> : plans.isError ? <p role="alert">Impossible de charger le catalogue des offres.</p> : plans.isLoading ? <p>Chargement…</p> :
          tab === "plans" ? <Plans plans={plans.data ?? []} run={run} busy={busy} /> : <Clients plans={plans.data ?? []} run={run} busy={busy} userKey={userKey} />}
      </>}
    </div>
  </Container>;
}
