import React from "react";
import { Award, CheckSquare2, ChevronLeft, ChevronRight, Clock3, FileCheck2, MapPinned, Search, ShieldCheck, Target, TriangleAlert } from "lucide-react";
import { type PerformanceRow, type WorkCounts, sumOverdue } from "../../features/dashboard/performance";
import { type PeriodicReport, reportRate, reportDateLabel } from "../../features/dashboard/periodic-report";

const pair = (done: number, total: number) => done + " / " + total;
const sourceLabels = { tasks: "Tâches", roadmaps: "Objectifs", evaluations: "Évaluations" };
function ReportMetric({ label, done, total, icon: Icon, detail }: { label: string; done: number; total: number; icon: typeof Target; detail?: string }) {
  return <article className="performance-metric report-metric">
    <div className="performance-metric-head"><span className="performance-icon"><Icon size={18}/></span><span>{label}</span></div>
    <strong>{reportRate(done, total)}</strong>
    <progress max={100} value={total ? Math.round(100 * done / total) : 0} aria-label={label} aria-valuetext={pair(done, total)}/>
    <small>{pair(done, total)}{detail ? " · " + detail : ""}</small>
  </article>;
}
function WorkCell({ value, label }: { value: WorkCounts | null; label: string }) {
  return <td data-label={label}>{value ? <><strong>{reportRate(value.completed, value.total)}</strong><small>{pair(value.completed, value.total)}</small></> : "—"}</td>;
}
export function PeriodicReportContent({ data }: { data: PeriodicReport }) {
  const [group, setGroup] = React.useState<"departments" | "rows">("departments");
  const [search, setSearch] = React.useState("");
  const [onlyLate, setOnlyLate] = React.useState(false);
  const [page, setPage] = React.useState(0);
  const isCompany = data.scope === "company";
  const activeGroup = isCompany && group === "departments";
  const allRows = activeGroup ? data.departments : data.rows;
  const normalize = (v: string) => v.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("fr");
  const rows = allRows.filter(row => (!onlyLate || sumOverdue(row) > 0) && normalize(row.label + " " + (row.detail ?? "")).includes(normalize(search.trim())));
  const pages = Math.max(1, Math.ceil(rows.length / 10)), current = Math.min(page, pages - 1);
  const totals = sumOverdue(data);
  const breakdownTitle = activeGroup ? "Par département" : data.scope === "service" ? "Par agent du service" : "Par service";
  return <React.Fragment>
    {data.errors.length > 0 && <p className="performance-message" role="status"><TriangleAlert size={17}/> Rapport partiel : {data.errors.map(key => sourceLabels[key]).join(", ")} indisponible(s). Les valeurs manquantes ne sont pas comptées comme zéro.</p>}
    {!data.configured ? <p className="performance-empty"><ShieldCheck size={17}/> Votre rattachement organisationnel doit être configuré.</p> :
      <>
        <div className="report-date-banner"><span><Clock3 size={15}/> {reportDateLabel(data.period.start)} – {reportDateLabel(data.period.end)}</span><small>États au {reportDateLabel(data.generatedAt)} · {data.organization}</small></div>
        <div className="performance-metrics report-metrics">
          {data.tasks && <ReportMetric label="Tâches terminées" done={data.tasks.completed} total={data.tasks.total} icon={CheckSquare2}/>}
          {data.roadmaps && <ReportMetric label="Objectifs réalisés" done={data.roadmaps.completed} total={data.roadmaps.total} icon={MapPinned}/>}
          {data.tasks && <ReportMetric label="KPI tâches renseignés" done={data.tasks.kpiDone} total={data.tasks.kpiTotal} icon={FileCheck2}/>}
          {data.roadmaps && <ReportMetric label="KPI objectifs validés" done={data.roadmaps.kpiDone} total={data.roadmaps.kpiTotal} icon={Target} detail={data.roadmaps.kpiPending + " à vérifier · " + data.roadmaps.kpiDiscussion + " à corriger"}/>}
          {data.evaluations && <ReportMetric label="Évaluations validées RH" done={data.evaluations.validated} total={data.evaluations.total} icon={Award}/>}
          {(data.tasks || data.roadmaps) && <article className="performance-metric performance-metric--warning report-metric">
            <div className="performance-metric-head"><span className="performance-icon"><TriangleAlert size={18}/></span><span>Travaux en retard</span></div>
            <strong>{totals}</strong><small>{data.tasks ? data.tasks.overdue + " tâche(s)" : ""}{data.tasks && data.roadmaps ? " · " : ""}{data.roadmaps ? data.roadmaps.overdue + " objectif(s)" : ""}</small>
          </article>}
        </div>
        {data.scope !== "personal" && <section className="performance-card report-breakdown">
          <header className="performance-card-head"><div><h3>{breakdownTitle}</h3><small>{rows.length} résultat(s)</small></div>
            {isCompany && <div className="performance-segment report-group-switch"><button type="button" aria-pressed={activeGroup} onClick={() => { setGroup("departments"); setPage(0); }}>Départements</button><button type="button" aria-pressed={!activeGroup} onClick={() => { setGroup("rows"); setPage(0); }}>Services</button></div>}
          </header>
          <div className="report-table-filters"><label className="report-search"><Search size={16}/><input type="search" aria-label="Rechercher une unité" placeholder="Rechercher..." value={search} onChange={event => { setSearch(event.target.value); setPage(0); }}/></label>
            {(data.tasks || data.roadmaps) && <button type="button" className="performance-filter" aria-pressed={onlyLate} onClick={() => { setOnlyLate(!onlyLate); setPage(0); }}><TriangleAlert size={15}/> Retards uniquement</button>}
          </div>
          {!rows.length ? <p className="performance-empty">Aucune activité éligible pour cette période et ces filtres.</p> : <div className="performance-table-wrap">
            <table className="performance-table report-table"><thead><tr><th scope="col">{data.scope === "service" ? "Agent" : "Unité"}</th>{data.tasks && <><th scope="col">Tâches terminées</th><th scope="col">KPI tâches</th></>}{data.roadmaps && <><th scope="col">Objectifs réalisés</th><th scope="col">KPI objectifs validés</th></>}{(data.tasks || data.roadmaps) && <th scope="col">Retards</th>}{data.evaluations && <th scope="col">Éval. validées</th>}</tr></thead>
              <tbody>{rows.slice(current * 10, current * 10 + 10).map((row: PerformanceRow) => <tr key={row.id}><th scope="row">{row.label}{row.detail && <small>{row.detail}</small>}</th>
                {data.tasks && <><WorkCell value={row.tasks} label="Tâches terminées"/><td data-label="KPI tâches">{row.tasks ? pair(row.tasks.kpiDone, row.tasks.kpiTotal) : "—"}</td></>}
                {data.roadmaps && <><WorkCell value={row.roadmaps} label="Objectifs réalisés"/><td data-label="KPI objectifs validés">{row.roadmaps ? <>{pair(row.roadmaps.kpiDone, row.roadmaps.kpiTotal)}<small>{row.roadmaps.kpiPending} à vérifier · {row.roadmaps.kpiDiscussion} à corriger</small></> : "—"}</td></>}
                {(data.tasks || data.roadmaps) && <td data-label="Retards"><span className={sumOverdue(row) ? "performance-count-danger" : "performance-count-neutral"}>{sumOverdue(row)}</span></td>}
                {data.evaluations && <td data-label="Éval. validées">{row.evaluations ? pair(row.evaluations.validated, row.evaluations.total) : "—"}</td>}
              </tr>)}</tbody>
            </table></div>}
          {pages > 1 && <footer className="performance-pagination"><small>Page {current + 1} / {pages}</small><button type="button" disabled={current === 0} aria-label="Page précédente" onClick={() => setPage(current - 1)}><ChevronLeft size={18}/></button><button type="button" disabled={current + 1 >= pages} aria-label="Page suivante" onClick={() => setPage(current + 1)}><ChevronRight size={18}/></button></footer>}
        </section>}
      </>}
    <details className="performance-card report-method"><summary>Comment sont calculés les résultats ?</summary><p>{data.basis}</p><p>Les taux sont calculés sur les volumes éligibles. Les rapports ne remplacent pas les validations existantes.</p></details>
  </React.Fragment>;
}
