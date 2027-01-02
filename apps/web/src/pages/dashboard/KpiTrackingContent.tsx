import React from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, ClipboardCheck, Clock3, FileCheck2, ListChecks, RotateCcw, Target } from "lucide-react";
import { dueLabels, proofLabels, stateLabels, trackingCount, trackingLink, type TrackingFilter, type TrackingSnapshot } from "../../features/dashboard/kpi-tracking";

const date = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Conakry" });
const metrics = [
  { state: "ALL", label: "Toutes les lignes", Icon: ListChecks },
  { state: "MISSING", label: "Preuves manquantes", Icon: CircleAlert },
  { state: "PENDING_REVIEW", label: "À vérifier", Icon: Clock3 },
  { state: "NEEDS_DISCUSSION", label: "À corriger", Icon: RotateCcw },
  { state: "VALIDATED", label: "Validés", Icon: CheckCircle2 },
  { state: "SUBMITTED", label: "Renseignés", Icon: FileCheck2 },
] as const;
const workLabels: Record<string, string> = { TODO: "À faire", DONE: "Objectif réalisé", IN_PROGRESS: "En cours", BLOCKED: "Bloqué", COMPLETED: "Terminée" };

export function TrackingMetrics({ data, filter, onFilter }: { data: TrackingSnapshot; filter: TrackingFilter; onFilter: (filter: TrackingFilter) => void }) {
  return <React.Fragment><div className="kpi-metrics">
    {metrics.filter(metric => !["PENDING_REVIEW", "NEEDS_DISCUSSION", "VALIDATED"].includes(metric.state) || data.enabled.roadmaps).filter(metric => metric.state !== "SUBMITTED" || data.enabled.tasks).map(({ state, label, Icon }) =>
      <button key={state} type="button" className="kpi-metric" aria-pressed={filter === state} onClick={() => onFilter(state)}>
        <span className="kpi-metric-label"><Icon aria-hidden="true" size={17}/>{label}</span><strong>{trackingCount(data.counts, state)}</strong>
      </button>
    )}
  </div></React.Fragment>;
}

export function KpiTrackingContent({ data, onPage }: { data: TrackingSnapshot; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  return <div className="kpi-results">
    <div className="kpi-result-head"><span><strong>{data.total}</strong> ligne{data.total !== 1 ? "s" : ""}</span><small>Un KPI ou un objectif par ligne</small></div>
    {!data.configured ? <p className="performance-empty" role="status"><CircleAlert size={17}/> Votre rattachement organisationnel doit être configuré.</p>
      : !data.items.length ? <p className="performance-empty" role="status"><ClipboardCheck size={18}/> {data.total ? "Cette page ne contient plus de résultat." : "Aucun KPI ou objectif correspondant aux filtres."}</p>
      : <div className="performance-table-wrap"><table className="performance-table kpi-table">
        <thead><tr><th scope="col">Objectif / tâche</th><th scope="col">Indicateur (KPI)</th><th scope="col">État du KPI</th><th scope="col">Échéance du travail</th><th scope="col">Responsable</th><th scope="col"><span className="kpi-sr-only">Consulter</span></th></tr></thead>
        <tbody>{data.items.map(row => <tr key={row.kind + "-" + row.resourceId + "-" + (row.itemId ?? "")}>
          <th scope="row"><span className="kpi-row-ref">{row.kind === "task" ? <ListChecks size={14}/> : <Target size={14}/>} {row.kind === "task" ? "Tâche" : "Objectif"} · {row.reference}</span><strong>{row.title}</strong><small>{workLabels[row.workStatus] ?? "État non renseigné"}</small></th>
          <td data-label="Indicateur">{row.kpiLabel ?? "Aucun indicateur"}{row.proofKind && <small>{proofLabels[row.proofKind]}{row.required ? " · Obligatoire" : " · Facultatif"}</small>}</td>
          <td data-label="État du KPI"><span className={"kpi-state kpi-state--" + row.state.toLowerCase()}>{stateLabels[row.state]}</span>{row.submittedAt && <small>Dépôt : {date.format(new Date(row.submittedAt))}</small>}</td>
          <td data-label="Échéance"><span className={"kpi-deadline kpi-deadline--" + row.dueState.toLowerCase()}>{dueLabels[row.dueState]}</span>{row.dueAt && <small>{date.format(new Date(row.dueAt))}</small>}</td>
          <td data-label="Responsable">{row.ownerName || "Non renseigné"}</td>
          <td className="kpi-action"><Link className="performance-icon-link" to={trackingLink(row)} title="Consulter le détail" aria-label={"Consulter " + row.title}><ArrowUpRight size={18}/></Link></td>
        </tr>)}</tbody>
      </table></div>}
    {data.configured && (pages > 1 || data.page > 1) && <div className="performance-pagination">
      <button type="button" onClick={() => onPage(Math.max(1, data.page - 1))} disabled={data.page <= 1} aria-label="Page précédente"><ChevronLeft size={18}/></button>
      <small>Page {data.page} / {pages}</small>
      <button type="button" onClick={() => onPage(data.page + 1)} disabled={data.page >= pages} aria-label="Page suivante"><ChevronRight size={18}/></button>
    </div>}
  </div>;
}
