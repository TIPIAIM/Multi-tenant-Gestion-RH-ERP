import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Check, ChevronLeft, ChevronRight, FlaskConical, Plus, RotateCcw, Send, X, type LucideIcon } from "lucide-react";
import { useAuth } from "../../features/auth/auth.context";
import { dateLabel, money, paymentLabels, saasGet, saasPost, type ClientDetail, type Plan } from "../../features/saas/saas-api";
import { previewSubscription } from "../../features/saas/saas-pricing-preview";
import { DurationOptions, PricingBreakdown } from "./SaasCommercialForms";

type Status = "PENDING" | "DECLARED" | "PAID" | "CANCELLED";
type Action = "declare" | "confirm" | "reject" | "cancel" | "archive" | "restore";
type Simulation = { id: string; reference: string; planName: string; months: number; maxUsers: number; firstSubscription: boolean;
  method: "MOBILE_MONEY" | "BANK_TRANSFER"; amounts: NonNullable<ReturnType<typeof previewSubscription>>;
  status: Status; revision: number; createdAt: string; archivedAt?: string;
  history: { action: Action | "create"; at: string; reason?: string }[] };
type Page<T> = { items: T[]; total: number; page: number; limit: number };
const statusLabels: Record<Status, string> = { PENDING: "En attente", DECLARED: "Déclaré (test)", PAID: "Validé (test)", CANCELLED: "Annulé" };
const actionLabels: Record<Action | "create", string> = { create: "Simulation créée", declare: "Déclaration simulée", confirm: "Validation simulée",
  reject: "Déclaration rejetée", cancel: "Simulation annulée", archive: "Simulation archivée", restore: "Simulation restaurée" };
function SmallAction({ icon: Icon, label, disabled, onClick }: { icon: LucideIcon; label: string; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className="saas-icon-btn" data-ui-action="compact" data-tooltip={label} title={label} aria-label={label} disabled={disabled} onClick={onClick}><Icon size={15} aria-hidden="true" /></button>;
}
function PageNav({ page, total, limit, setPage }: { page: number; total: number; limit: number; setPage: (page: number) => void }) {
  return <div className="saas-pagination"><small>Page {page} / {Math.max(1, Math.ceil(total / limit))} · {total} élément(s)</small><div className="saas-actions">
    <SmallAction icon={ChevronLeft} label="Page précédente" disabled={page <= 1} onClick={() => setPage(page - 1)} />
    <SmallAction icon={ChevronRight} label="Page suivante" disabled={page * limit >= total} onClick={() => setPage(page + 1)} />
  </div></div>;
}

/** No real-payment form, receipt, account number or customer-facing data path. */
export default function SaasPaymentSimulationPanel({ client, plans }: { client: ClientDetail; plans: Plan[] }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false), [archived, setArchived] = useState(false), [page, setPage] = useState(1), [creating, setCreating] = useState(false);
  const [planId, setPlanId] = useState(""), [months, setMonths] = useState(1), [first, setFirst] = useState(Boolean(client.firstEligible));
  const [method, setMethod] = useState<Simulation["method"]>("MOBILE_MONEY"), [discount, setDiscount] = useState(0), [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const lock = useRef(false);
  const prefix = ["saas", "payment-simulations", user?.tenantId, user?.id, client.id] as const;
  const path = `/platform/clients/${client.id}/payment-simulations`;
  const list = useQuery({ queryKey: [...prefix, archived, page], queryFn: ({ signal }) => saasGet<Page<Simulation>>(`${path}?archived=${archived ? 1 : 0}&page=${page}`, signal), enabled: open, retry: false });
  const plan = plans.find(item => item.active && item.id === planId);
  const base = plan && client.policy ? previewSubscription(plan.monthlyPriceGnf, months, client.policy, first) : null;
  const amounts = plan && client.policy ? previewSubscription(plan.monthlyPriceGnf, months, client.policy, first, discount) : null;

  async function execute(operation: () => Promise<unknown>, label: string, refreshPricing = false) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setNotice(null);
    try {
      await operation(); await qc.invalidateQueries({ queryKey: prefix });
      setNotice({ error: false, text: label }); return true;
    } catch (error) {
      const result = (error as { response?: { status?: number; data?: { error?: { message?: string } } } }).response;
      setNotice({ error: true, text: result?.data?.error?.message ?? "Simulation non enregistrée. Réessayez." });
      if (result?.status === 409) {
        await qc.invalidateQueries({ queryKey: prefix });
        if (refreshPricing) await Promise.all([qc.invalidateQueries({ queryKey: ["saas", "client"] }), qc.invalidateQueries({ queryKey: ["saas", "plans"] })]);
      }
      return false;
    } finally { lock.current = false; setBusy(false); }
  }
  async function create(event: FormEvent) {
    event.preventDefault();
    if (!plan || !amounts || (discount > 0 && reason.trim().length < 3)) return;
    if (await execute(() => saasPost(path, { planId: plan.id, months, firstSubscription: first, method, discountGnf: discount,
      ...(discount > 0 ? { discountReason: reason.trim() } : {}), expectedTotalGnf: amounts.amountGnf }), "Simulation créée, sans effet sur l'abonnement réel.", true)) {
      setCreating(false); setPage(1); setArchived(false); setPlanId(""); setDiscount(0); setReason("");
    }
  }
  async function act(row: Simulation, action: Action) {
    if (await execute(() => saasPost(`${path}/${row.id}`, { action, revision: row.revision }), actionLabels[action] + ".")) {
      if (action === "archive" || action === "restore") setPage(1);
    }
  }
  return <details className="saas-card saas-disclosure" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Paiements de test · espace isolé</summary>
    {open && <div className="saas-stack">
      <div className="saas-section-heading"><small><FlaskConical size={15} aria-hidden="true" /> Aucun encaissement, aucune licence ni notification réelle.</small><SmallAction icon={creating ? X : Plus} label={creating ? "Fermer le formulaire" : "Nouvelle simulation"} disabled={busy} onClick={() => setCreating(value => !value)} /></div>
      {creating && <form className="saas-inline-form" onSubmit={create}>
        <div className="saas-form-grid">
          <label>Offre<select required value={plan ? planId : ""} onChange={e => setPlanId(e.target.value)}><option value="">Sélectionner</option>{plans.filter(item => item.active).map(item => <option key={item.id} value={item.id}>{item.name} · {money(item.monthlyPriceGnf)}</option>)}</select></label>
          <label>Périodicité<select value={months} onChange={e => setMonths(Number(e.target.value))}><DurationOptions /></select></label>
          <label>Scénario<select value={first ? "first" : "renewal"} onChange={e => setFirst(e.target.value === "first")}><option value="first">Première souscription</option><option value="renewal">Renouvellement</option></select></label>
          <label>Mode simulé<select value={method} onChange={e => setMethod(e.target.value as Simulation["method"])}><option value="MOBILE_MONEY">Mobile Money</option><option value="BANK_TRANSFER">Virement bancaire</option></select></label>
        </div>
        {plan && <details className="saas-disclosure"><summary>Rabais exceptionnel</summary><div className="saas-form-grid"><label>Rabais (GNF)<input type="number" min={0} max={Math.max(0, (base?.netHtGnf ?? 0) - 1)} step={1} inputMode="numeric" value={discount} onChange={e => setDiscount(Number(e.target.value))} /></label>{discount > 0 && <label>Motif<input minLength={3} maxLength={250} required value={reason} onChange={e => setReason(e.target.value)} /></label>}</div></details>}
        {amounts && <PricingBreakdown amounts={amounts} />}
        {!client.policy && <small role="alert">La politique commerciale est indisponible. Actualisez la fiche.</small>}
        <div className="saas-form-footer saas-form-footer--end"><button type="submit" className="saas-primary" disabled={busy || !amounts || (discount > 0 && reason.trim().length < 3)}><FlaskConical size={15} /> Créer le test</button></div>
      </form>}
      {notice && <p role={notice.error ? "alert" : "status"} className={notice.error ? "saas-alert" : "saas-muted"}>{notice.text}</p>}
      <div className="saas-actions"><button type="button" className="saas-secondary" aria-pressed={!archived} disabled={busy} onClick={() => { setArchived(false); setPage(1); }}>Tests</button><button type="button" className="saas-secondary" aria-pressed={archived} disabled={busy} onClick={() => { setArchived(true); setPage(1); }}>Archives</button></div>
      {list.isLoading ? <p role="status">Chargement.</p> : list.isError ? <p role="alert">Liste indisponible. <button type="button" className="saas-secondary" onClick={() => void list.refetch()}>Réessayer</button></p> : list.data?.items.length === 0 ? <small>Aucun paiement de test dans cette liste.</small> : list.data?.items.map(row => <article className="saas-card saas-invoice" key={row.id}>
        <div className="saas-invoice-head"><div><strong>{row.planName} · {row.months} mois</strong><small>{row.reference} · {dateLabel(row.createdAt)}</small></div><div className="saas-invoice-value"><strong>{money(row.amounts.amountGnf)}</strong><span className={`saas-badge saas-badge--${row.status.toLowerCase()}`}>{statusLabels[row.status]}</span></div></div>
        <small>{paymentLabels[row.method]} · {row.firstSubscription ? "Première souscription" : "Renouvellement"} · {row.maxUsers} comptes</small>
        <div className="saas-actions">
          {!row.archivedAt && row.status === "PENDING" && <button type="button" className="saas-secondary" disabled={busy} onClick={() => void act(row, "declare")}><Send size={15} /> Simuler la déclaration</button>}
          {!row.archivedAt && row.status === "DECLARED" && <><button type="button" className="saas-primary" disabled={busy} onClick={() => void act(row, "confirm")}><Check size={15} /> Valider le test</button><SmallAction icon={RotateCcw} label="Rejeter la déclaration simulée" disabled={busy} onClick={() => void act(row, "reject")} /></>}
          {!row.archivedAt && row.status !== "CANCELLED" && <SmallAction icon={X} label="Annuler le test" disabled={busy} onClick={() => void act(row, "cancel")} />}
          {!row.archivedAt && row.status === "CANCELLED" && <SmallAction icon={Archive} label="Retirer le test de la liste" disabled={busy} onClick={() => void act(row, "archive")} />}
          {row.archivedAt && <SmallAction icon={RotateCcw} label="Restaurer le test" disabled={busy} onClick={() => void act(row, "restore")} />}
        </div>
        <details className="saas-disclosure"><summary>Détail et dernières opérations</summary><PricingBreakdown amounts={row.amounts} />{row.history.slice().reverse().map((event, index) => <div className="saas-history-row" key={`${event.at}:${index}`}><span>{actionLabels[event.action]}{event.reason ? ` · ${event.reason}` : ""}</span><small>{dateLabel(event.at)}</small></div>)}</details>
      </article>)}
      {list.data && (page > 1 || list.data.total > list.data.limit) && <PageNav page={page} total={list.data.total} limit={list.data.limit} setPage={setPage} />}
    </div>}
  </details>;
}

const historyLabels: Record<string, string> = { LICENSE_PLAN_CHANGED: "Changement d'offre", LICENSE_TRIAL: "Essai ouvert", LICENSE_SUSPEND: "Licence suspendue", LICENSE_RESUME: "Licence réactivée",
  VIP_GRANT: "Accès VIP accordé", VIP_CAPACITY: "Quota VIP ajusté", VIP_PAUSE: "VIP mis en pause", VIP_RESUME: "VIP réactivé", VIP_END: "Retour au régime commercial", PAYMENT_CONFIRMED: "Abonnement confirmé", PAYMENT_TEST_VOIDED: "Ancien paiement de test annulé" };
function describeLicense(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const info = value as { planName?: unknown; kind?: unknown; maxUsers?: unknown };
  const name = typeof info.planName === "string" ? info.planName : info.kind === "VIP" ? "VIP" : null;
  return name ? `${name}${typeof info.maxUsers === "number" ? ` (${info.maxUsers} comptes)` : ""}` : typeof info.maxUsers === "number" ? `${info.maxUsers} comptes` : null;
}
export function SaasContractHistory({ clientId }: { clientId: string }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false), [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ["saas", "contract-history", user?.tenantId, user?.id, clientId, page], queryFn: ({ signal }) => saasGet<Page<ClientDetail["events"][number]>>(`/platform/clients/${clientId}/contract-history?page=${page}`, signal), enabled: open, retry: false });
  return <details className="saas-card saas-disclosure" open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary>Historique des offres et licences{open && query.data ? ` (${query.data.total})` : ""}</summary>
    {open && (query.isLoading ? <p role="status">Chargement.</p> : query.isError ? <p role="alert">Historique indisponible. <button type="button" className="saas-secondary" onClick={() => void query.refetch()}>Réessayer</button></p> : <div className="saas-stack">
      {query.data?.items.length === 0 && <small>Aucun changement enregistré.</small>}
      {query.data?.items.map(event => {
        const before = describeLicense(event.details.previous ?? event.details.before), after = describeLicense(event.details.next ?? event.details.after);
        return <div className="saas-history-row" key={event.id}><span><strong>{historyLabels[event.action] ?? event.action}</strong>
          {(before || after) && <small className="saas-owner-event-detail">{before ?? "—"} → {after ?? "—"}</small>}
          {typeof event.details.amountGnf === "number" && <small className="saas-owner-event-detail">{money(event.details.amountGnf)}{typeof event.details.planName === "string" ? ` · ${event.details.planName}` : ""}</small>}
          {typeof event.details.reason === "string" && <small className="saas-owner-event-detail">{event.details.reason}</small>}</span><small>{dateLabel(event.createdAt)}</small></div>;
      })}
      {query.data && (page > 1 || query.data.total > query.data.limit) && <PageNav page={page} total={query.data.total} limit={query.data.limit} setPage={setPage} />}
    </div>)}
  </details>;
}
