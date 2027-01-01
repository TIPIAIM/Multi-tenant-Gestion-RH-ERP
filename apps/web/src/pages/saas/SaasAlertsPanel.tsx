import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Bell, CalendarClock, Check, CheckCheck, CircleAlert, Clock3, Database, FileText, LifeBuoy, Mail, RefreshCw, ShieldAlert, Wallet, type LucideIcon } from "lucide-react";
import { dateLabel, money } from "../../features/saas/saas-api";
import { updateCommercialAlertState, type AlertFilters, type AlertKind, type AlertTarget, type AlertVariant, type CommercialAlert, type useCommercialAlerts } from "../../features/saas/saas-alerts-api";
import { CrmIcon, CrmLoad, CrmNotice, CrmPageNav, CrmSearch } from "./SaasCrmUi";
import "./saas-alerts.css";

const kinds: Record<AlertKind, { label: string; icon: LucideIcon }> = {
  RENEWAL: { label: "Renouvellements", icon: CalendarClock },
  PAYMENT: { label: "Paiements", icon: Wallet },
  SUPPORT: { label: "Assistance", icon: LifeBuoy },
  FOLLOWUP: { label: "Relances", icon: Clock3 },
  RISK: { label: "Fidélisation", icon: ShieldAlert },
  CONTRACT: { label: "Contrats", icon: FileText },
  STORAGE: { label: "Stockage", icon: Database },
};
const variantLabels: Record<AlertVariant, string> = {
  RENEWAL_30: "Renouvellement dans les 30 jours", RENEWAL_7: "Échéance dans les 7 jours", RENEWAL_24H: "Échéance dans les 24 heures",
  RENEWAL_EXPIRED: "Échéance dépassée", PAYMENT_7: "Appel de paiement non réglé depuis au moins 7 jours",
  PAYMENT_30: "Appel de paiement non réglé depuis au moins 30 jours", PAYMENT_DECLARED: "Paiement déclaré à vérifier",
  SUPPORT_CUSTOMER: "Ticket ou réponse client à traiter", FOLLOWUP_DUE: "Relance à traiter",
  FOLLOWUP_UPCOMING: "Relance prévue dans les 7 prochains jours", AT_RISK: "Entreprise à risque", NON_RENEWAL: "Non-renouvellement envisagé",
  CONTRACT_30: "Contrat à échéance sous 30 jours", CONTRACT_7: "Contrat à échéance sous 7 jours", CONTRACT_TODAY: "Échéance contractuelle aujourd'hui", CONTRACT_EXPIRED: "Échéance contractuelle dépassée",
  STORAGE_70: "Stockage · seuil de vigilance (70 %)", STORAGE_85: "Stockage · seuil élevé (85 %)", STORAGE_95: "Stockage · seuil critique (95 %)", STORAGE_EXCEEDED: "Stockage · quota atteint ou dépassé",
};
const priorities = { 1: "Information", 2: "Prioritaire", 3: "Urgent" } as const;
function datePrefix(item: CommercialAlert) {
  return item.kind === "RENEWAL" || item.kind === "CONTRACT" ? "Échéance" : item.kind === "FOLLOWUP" ? "Relance" :
    item.kind === "PAYMENT" ? (item.variant === "PAYMENT_DECLARED" ? "Déclaré le" : "Émis le") :
    item.kind === "SUPPORT" ? "Message du" : item.kind === "STORAGE" ? "Mesuré le" : "Signalé le";
}

const percentFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const capacityFormat = new Intl.NumberFormat("fr-FR");
export default function SaasAlertsPanel({ query, filters, onFilter, openTarget, owner = false }: {
  query: ReturnType<typeof useCommercialAlerts>; filters: AlertFilters;
  onFilter: (next: AlertFilters) => void; openTarget: (target: AlertTarget) => void; owner?: boolean;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const data = query.data;
  const unreadKeys = data?.items.filter(item => !item.read).map(item => item.eventKey) ?? [];
  async function changeState(keys: string[], read: boolean) {
    if (lock.current || !keys.length) return false;
    lock.current = true; setBusy(true); setNotice(null);
    try {
      const result = await updateCommercialAlertState(keys, read);
      await client.invalidateQueries({ queryKey: ["saas", "alerts"] });
      if (result.skipped) setNotice({ error: false, text: "Certaines alertes ont changé. La liste a été actualisée." });
      return true;
    } catch {
      setNotice({ error: true, text: "Impossible de modifier l’état de lecture. Veuillez réessayer." });
      return false;
    } finally { lock.current = false; setBusy(false); }
  }
  return <section className="saas-stack saas-alerts-module" aria-label="Notifications commerciales">
    <div className="saas-card saas-section-heading alerts-heading">
      <div className="alerts-heading-copy"><Bell size={17} aria-hidden="true" /><div><h2>Notifications commerciales</h2>
        <small>Suivi des entreprises, abonnements, stockage et tickets</small></div></div>
      <div className="saas-actions"><CrmIcon icon={RefreshCw} label="Actualiser les notifications" disabled={query.isFetching} onClick={() => void query.refetch()} />
        <CrmIcon icon={CheckCheck} label="Marquer les alertes de cette page comme lues" disabled={busy || !unreadKeys.length} onClick={() => void changeState(unreadKeys,true)} /></div>
    </div>
    {data && <div className="saas-card alerts-summary">
      <button type="button" className="alerts-summary-button" aria-pressed={filters.state === "UNREAD" && filters.kind === "ALL"}
        onClick={() => onFilter({ ...filters, kind: "ALL", state: "UNREAD", page: 1 })}><Bell size={15} aria-hidden="true" /><strong>{data.unread}</strong><span>Non lues</span></button>
      <div className="alerts-summary-value"><CircleAlert size={15} aria-hidden="true" /><strong>{data.urgent}</strong><span>Urgentes non lues</span></div>
      <button type="button" className="alerts-summary-button" aria-pressed={filters.state === "ALL" && filters.kind === "ALL"}
        onClick={() => onFilter({ ...filters, kind: "ALL", state: "ALL", page: 1 })}><CheckCheck size={15} aria-hidden="true" /><strong>{data.active}</strong><span>Actives</span></button>
    </div>}
    <CrmNotice notice={notice} clear={() => setNotice(null)} />
    <div className="saas-card saas-stack">
      <div className="alerts-filters">
        <label>Catégorie<select value={filters.kind} onChange={event => onFilter({ ...filters, kind: event.target.value as AlertFilters["kind"], page: 1 })}>
          <option value="ALL">Toutes les catégories</option>
          {Object.entries(kinds).filter(([key]) => owner || key !== "STORAGE").map(([key, value]) => {
            const count = data?.counts.find(row => row.kind === key)?.unread;
            return <option key={key} value={key}>{value.label}{count ? " (" + count + ")" : ""}</option>;
          })}
        </select></label>
        <label>Lecture<select value={filters.state} onChange={event => onFilter({ ...filters, state: event.target.value as AlertFilters["state"], page: 1 })}>
          <option value="ALL">Toutes</option><option value="UNREAD">Non lues</option><option value="READ">Lues</option>
        </select></label>
        <div className="alerts-search"><CrmSearch label="Rechercher une entreprise ou une référence" query={filters.q}
          onSearch={q => onFilter({ ...filters, q, page: 1 })} /></div>
      </div>
      <CrmLoad loading={query.isLoading} failed={query.isError} retry={() => void query.refetch()}>
        <div className="alerts-list" aria-label="Liste des alertes" aria-busy={query.isFetching}>
          {data?.items.map(item => {
            const Icon = kinds[item.kind].icon;
            return <article key={item.eventKey} className={"alerts-row" + (item.read ? "" : " is-unread")} data-severity={item.severity}>
              <div className="alerts-row-icon"><Icon size={16} aria-hidden="true" /></div>
              <div className="alerts-row-copy">
                <div className="alerts-row-title"><strong>{variantLabels[item.variant]}</strong>{!item.read && <span className="alerts-unread-dot" aria-label="Non lue" />}</div>
                <div className="alerts-company"><strong>{item.companyName}</strong>
                  {item.reference && <span>{item.reference}</span>}{item.amountGnf !== undefined && <span>{money(item.amountGnf)}</span>}</div>
                {item.topic && <small className="alerts-topic">{item.topic}{item.storagePercent !== undefined && item.storageLimitMiB !== undefined ? ` · ${percentFormat.format(item.storagePercent)} % de ${capacityFormat.format(item.storageLimitMiB)} Mio` : ""}</small>}
                <div className="alerts-row-meta"><small>{datePrefix(item)} {dateLabel(item.date)}</small><span className="alerts-priority">{priorities[item.severity]}</span></div>
              </div>
              <div className="alerts-row-actions">
                <CrmIcon icon={item.read ? Mail : Check} label={item.read ? "Marquer comme non lue" : "Marquer comme lue"} disabled={busy}
                  onClick={() => void changeState([item.eventKey], !item.read)} />
                <CrmIcon icon={ArrowUpRight} label="Ouvrir le dossier" disabled={busy}
                  onClick={() => void (async () => { if (item.read || await changeState([item.eventKey], true)) openTarget(item.target); })()} />
              </div>
            </article>;
          })}
          {data && !data.items.length && <div className="alerts-empty"><CheckCheck size={22} aria-hidden="true" /><p>Aucune notification correspondant aux filtres.</p></div>}
        </div>
        {data && <CrmPageNav page={filters.page} total={data.total} limit={data.limit} change={page => onFilter({ ...filters, page })} />}
      </CrmLoad>
    </div>
  </section>;
}
