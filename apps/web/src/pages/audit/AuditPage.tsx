import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, RefreshCw, ChevronLeft, ChevronRight, CheckCircle2, Ban, AlertTriangle, FilterX } from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../features/auth/auth.context";
import { roleLabels } from "../../config/navigation";
import type { UserRole } from "../../features/auth/auth.types";
import "./audit-page.css";

const modules: Record<string, string> = {
  auth: "Connexion", organisation: "Organisation", agents: "Agents", "admin-users": "Utilisateurs",
  tasks: "Tâches", attendance: "Pointage", leaves: "Congés", roadmaps: "Feuilles de route",
  evaluations: "Évaluations", reports: "Rapports", settings: "Configuration", "piece-transfers": "Communications",
  payroll: "Paie", trainings: "Formations", recruitment: "Recrutement", backups: "Sauvegardes",
  files: "Fichiers", "employment-documents": "Attestations et certificats", audit: "Journal",
};
const outcomes = { SUCCESS: "Réussi", DENIED: "Refusé", ERROR: "Erreur" };
type Event = {
  id: string; actorId: string; actorName: string | null; actorRole: UserRole;
  module: string; method: string; route: string; resourceIds: string[];
  status: number; outcome: keyof typeof outcomes; requestId?: string; occurredAt: string;
};
type Listing = { items: Event[]; page: number; hasMore: boolean; until: string };
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "medium", timeZone: "Africa/Conakry" });
const verbs: Record<string, string> = { GET: "Consultation", POST: "Action / création", PATCH: "Modification", PUT: "Modification", DELETE: "Suppression" };

export default function AuditPage() {
  const { user } = useAuth();
  const [module, setModule] = useState("");
  const [outcome, setOutcome] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [snapshot, setSnapshot] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const today = new Date().toISOString().slice(0, 10);
  const invalidPeriod = Boolean(from && ((to && from > to) || from > today));
  const reset = () => { setPage(1); setSnapshot(undefined); setRefresh(v => v + 1); };
  const query = useQuery({
    queryKey: ["security-audit", user?.tenantId, user?.id, module, outcome, from, to, page, snapshot, refresh],
    enabled: user?.role === "TENANT_ADMIN" && !invalidPeriod,
    queryFn: ({ signal }) => api.get<{ data: Listing }>("/audit", { params: {
      module: module || undefined, outcome: outcome || undefined, page,
      since: from ? from + "T00:00:00.000Z" : undefined,
      until: snapshot ?? (to ? to + "T23:59:59.999Z" : undefined),
    }, signal }).then(r => r.data.data),
    retry: false,
  });
  const rows = query.data?.items ?? [];
  const changePage = (direction: number) => {
    if (query.data) setSnapshot(query.data.until);
    setPage(p => p + direction);
  };

  return (
    <section className="audit-page" aria-labelledby="audit-title">
      <header className="audit-hero">
        <div className="audit-heading">
          <span className="audit-title-icon"><ShieldCheck size={18} aria-hidden="true" /></span>
          <div><h2 id="audit-title">Journal de sécurité</h2><p>Actions administratives et accès aux ressources sensibles</p></div>
        </div>
        <button type="button" className="audit-icon-button" data-tooltip="Actualiser le journal" aria-label="Actualiser le journal" onClick={reset} disabled={query.isFetching}>
          <RefreshCw size={16} className={query.isFetching ? "audit-spin" : ""} />
        </button>
      </header>
      <div className="audit-filter-panel">
        <label>Module<select value={module} onChange={e => { setModule(e.target.value); reset(); }}><option value="">Tous</option>{Object.entries(modules).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
        <label>Résultat<select value={outcome} onChange={e => { setOutcome(e.target.value); reset(); }}><option value="">Tous</option>{Object.entries(outcomes).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
        <label>Du<input type="date" value={from} max={to && to < today ? to : today} onChange={e => { setFrom(e.target.value); reset(); }} /></label>
        <label>Au<input type="date" value={to} min={from || undefined} max={today} onChange={e => { setTo(e.target.value); reset(); }} /></label>
        <button type="button" className="audit-icon-button" data-tooltip="Effacer les filtres" aria-label="Effacer les filtres" disabled={!module && !outcome && !from && !to} onClick={() => { setModule(""); setOutcome(""); setFrom(""); setTo(""); reset(); }}><FilterX size={16} /></button>
      </div>
      <div className="audit-register-panel">
        {invalidPeriod ? <div role="alert" className="audit-empty">Choisissez une période valide, jusqu’à aujourd’hui.</div>
          : query.isError ? <div role="alert" className="audit-empty">Impossible de charger le journal. <button type="button" onClick={() => query.refetch()}>Réessayer</button></div>
          : query.isPending ? <p role="status" className="audit-empty">Chargement du journal…</p>
          : rows.length === 0 ? <p className="audit-empty">Aucune opération enregistrée pour ces filtres.</p>
          : <div className="audit-table-scroll" tabIndex={0} role="region" aria-label="Liste des opérations">
            <table role="table">
              <thead role="rowgroup"><tr role="row"><th scope="col">Date et heure</th><th scope="col">Utilisateur</th><th scope="col">Module et action</th><th scope="col">Résultat</th><th scope="col">Référence</th></tr></thead>
              <tbody role="rowgroup">
                {rows.map(row => {
                  const Icon = row.outcome === "SUCCESS" ? CheckCircle2 : row.outcome === "DENIED" ? Ban : AlertTriangle;
                  return <tr role="row" key={row.id}>
                    <td role="cell" data-label="Date et heure"><div><time dateTime={row.occurredAt}>{date.format(new Date(row.occurredAt))}</time></div></td>
                    <td role="cell" data-label="Utilisateur"><div><strong>{row.actorName ?? "Compte non retrouvé"}</strong><small>{roleLabels[row.actorRole] ?? row.actorRole}</small><small title={row.actorId}>{row.actorId.slice(-8)}</small></div></td>
                    <td role="cell" data-label="Module et action"><div><strong>{modules[row.module] ?? row.module}</strong><small>{verbs[row.method] ?? row.method}</small><code>{row.route}</code></div></td>
                    <td role="cell" data-label="Résultat"><div><span className={"audit-result audit-" + row.outcome.toLowerCase()}><Icon size={14} aria-hidden="true" />{outcomes[row.outcome]} · {row.status}</span></div></td>
                    <td role="cell" data-label="Référence"><div>{row.resourceIds.map(id => <code key={id} title={id}>{id}</code>)}{row.requestId && <small title={row.requestId}>Requête {row.requestId.slice(0, 8)}</small>}{!row.resourceIds.length && !row.requestId && "—"}</div></td>
                  </tr>;
                })}
              </tbody>
            </table>
          </div>}
        <footer className="audit-pagination">
          <small>Page {page} · Lecture seule</small>
          <div>
            <button type="button" className="audit-icon-button" data-tooltip="Page précédente" aria-label="Page précédente" disabled={page === 1 || query.isFetching} onClick={() => changePage(-1)}><ChevronLeft size={16} /></button>
            <button type="button" className="audit-icon-button" data-tooltip="Page suivante" aria-label="Page suivante" disabled={!query.data?.hasMore || query.isFetching} onClick={() => changePage(1)}><ChevronRight size={16} /></button>
          </div>
        </footer>
      </div>
    </section>
  );
}
