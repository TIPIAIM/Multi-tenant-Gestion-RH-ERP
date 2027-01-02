import React from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight, Award, CalendarClock, CheckSquare2, ChevronLeft, ChevronRight, ClipboardCheck, Clock3, MapPinned, Target, TriangleAlert, type LucideIcon } from "lucide-react";
import { completionRate, dueItemLink, sumOverdue, sumUpcoming, type DueItem, type PerformanceRow, type PerformanceSnapshot, type WorkCounts } from "../../features/dashboard/performance";


const number = new Intl.NumberFormat("fr-FR");
const date = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Conakry" });
const formatRate = (done: number, total: number) => { const rate = completionRate(done, total); return rate === null ? "—" : rate + " %"; };
const countPair = (done: number, total: number) => number.format(done) + " / " + number.format(total);

function Metric({ title, value, detail, icon: Icon, to, warning }: { title: string; value: string; detail: string; icon: LucideIcon; to?: string; warning?: boolean }) {
  return <article className={"performance-metric" + (warning ? " performance-metric--warning" : "")}>
    <div className="performance-metric-head"><span className="performance-icon"><Icon size={19} aria-hidden="true" /></span><span>{title}</span>{to && <Link className="performance-icon-link" to={to} aria-label={"Consulter : " + title} title={"Consulter : " + title}><ArrowUpRight size={16}/></Link>}</div>
    <strong>{value}</strong><small>{detail}</small>
  </article>;
}

function Progress({ title, done, total, detail, to }: { title: string; done: number; total: number; detail?: string; to?: string }) {
  const rate = completionRate(done, total);
  return <div className="performance-progress">
    <div className="performance-progress-label"><span>{title}</span><strong>{rate === null ? "—" : rate + " %"}</strong></div>
    <progress max={100} value={rate ?? 0} aria-label={title} aria-valuetext={rate === null ? "Aucune donnée éligible" : countPair(done, total)} />
    <div className="performance-progress-footer"><small>{total ? countPair(done, total) : "Aucune donnée éligible"}{detail ? " · " + detail : ""}</small>{to && <Link to={to} aria-label={"Consulter : " + title}><ArrowUpRight size={15}/></Link>}</div>
  </div>;
}
function DueList({ items, upcoming }: { items: DueItem[]; upcoming: boolean }) {
  if (!items.length) return <p className="performance-empty">{upcoming ? "Aucune échéance dans les prochaines 48 h." : "Aucun retard sur le périmètre disponible."}</p>;
  return <ul className="performance-due-list">{items.map(item => {
    const Icon = item.kind === "task" ? CheckSquare2 : MapPinned;
    return <li key={item.kind + item.resourceId + (item.itemId ?? "")}><Link to={dueItemLink(item)}>
      <span className="performance-due-icon"><Icon size={17} aria-hidden="true"/></span>
      <span className="performance-due-copy"><strong>{item.title}</strong><small>{item.kind === "task" ? "Tâche" : "Objectif"} · {item.reference}</small></span>
      <span className={"performance-due-date" + (upcoming ? " is-upcoming" : "")}><time dateTime={item.dueAt}>{date.format(new Date(item.dueAt))}</time><ArrowUpRight size={14} aria-hidden="true"/></span>
    </Link></li>;
  })}</ul>;
}
function WorkCell({ work, label }: { work: WorkCounts | null; label: string }) {
  if (!work) return <td data-label={label}>—</td>;
  return <td data-label={label}><span className="performance-cell-rate">{formatRate(work.completed, work.total)}</span><small>{countPair(work.completed, work.total)}</small></td>;
}
const pageSize = 8;
function Breakdown({ data }: { data: PerformanceSnapshot }) {
  const [onlyOverdue, setOnlyOverdue] = React.useState(false);
  const [page, setPage] = React.useState(0);
  const rows = onlyOverdue ? data.rows.filter(row => sumOverdue(row) > 0) : data.rows;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pageCount - 1);
  const heading = data.scope === "service" ? "Résultats par agent" : data.scope === "department" ? "Résultats par service" : "Résultats par département et service";
  const rowName = data.scope === "service" ? "Agent" : "Unité";
  const visible = rows.slice(current * pageSize, (current + 1) * pageSize);
  return <section className="performance-card performance-breakdown">
    <header className="performance-card-head"><div><h3>{heading}</h3><small>{rows.length} {data.scope === "service" ? "profil(s)" : "unité(s)"} avec activité</small></div>
      <button type="button" className="performance-filter" aria-pressed={onlyOverdue} onClick={() => { setOnlyOverdue(v => !v); setPage(0); }}><TriangleAlert size={15}/> En retard uniquement</button></header>
    {!rows.length ? <p className="performance-empty">{onlyOverdue ? "Aucun résultat en retard." : "Aucune activité éligible à ventiler."}</p> : <div className="performance-table-wrap">
      <table className="performance-table"><thead><tr><th scope="col">{rowName}</th>{data.tasks && <th scope="col">Tâches terminées</th>}{data.roadmaps && <th scope="col">Objectifs réalisés</th>}{(data.tasks || data.roadmaps) && <th scope="col">Retards</th>}{data.roadmaps && <th scope="col">KPI validés</th>}{data.evaluations && <th scope="col">Éval. validées</th>}</tr></thead>
      <tbody>{visible.map((row: PerformanceRow) => <tr key={row.id}><th scope="row">{row.label}{row.detail && <small>{row.detail}</small>}</th>
        {data.tasks && <WorkCell work={row.tasks} label="Tâches terminées" />}
        {data.roadmaps && <WorkCell work={row.roadmaps} label="Objectifs réalisés" />}
        {(data.tasks || data.roadmaps) && <td data-label="Retards"><span className={sumOverdue(row) ? "performance-count-danger" : "performance-count-neutral"}>{number.format(sumOverdue(row))}</span></td>}
        {data.roadmaps && <td data-label="KPI validés">{row.roadmaps ? countPair(row.roadmaps.kpiDone, row.roadmaps.kpiTotal) : "—"}</td>}
        {data.evaluations && <td data-label="Éval. validées">{row.evaluations ? countPair(row.evaluations.validated, row.evaluations.total) : "—"}</td>}
      </tr>)}</tbody></table></div>}
    {pageCount > 1 && <footer className="performance-pagination"><small>Page {current + 1} / {pageCount}</small><button type="button" disabled={current === 0} onClick={() => setPage(current - 1)} aria-label="Page précédente"><ChevronLeft size={18}/></button><button type="button" disabled={current + 1 >= pageCount} onClick={() => setPage(current + 1)} aria-label="Page suivante"><ChevronRight size={18}/></button></footer>}
  </section>;
}

export function PerformanceContent({ data }: { data: PerformanceSnapshot }) {
  const [dueTab, setDueTab] = React.useState<"overdue" | "upcoming">("overdue");
  const { tasks, roadmaps, evaluations } = data;
  const hasWork = Boolean(tasks || roadmaps);
  const overdue = sumOverdue(data), upcoming = sumUpcoming(data);
  if (!data.configured) return <p className="performance-empty">Votre compte doit être rattaché à une unité ou une fiche agent active pour afficher ses performances.</p>;
  if (!tasks && !roadmaps && !evaluations) return <p className="performance-empty">Aucun indicateur de performance disponible pour vos modules autorisés.</p>;
  return <>
    <div className="performance-metrics">
      {tasks && <Metric title="Tâches terminées" icon={CheckSquare2} value={formatRate(tasks.completed, tasks.total)} detail={countPair(tasks.completed, tasks.total) + " tâches hors annulations"} to="/tasks"/>}
      {roadmaps && <Metric title="Objectifs réalisés" icon={Target} value={formatRate(roadmaps.completed, roadmaps.total)} detail={countPair(roadmaps.completed, roadmaps.total) + " objectifs de feuilles validées"} to="/roadmaps"/>}
      {hasWork && <Metric title="En retard" icon={TriangleAlert} value={number.format(overdue)} detail={[tasks ? tasks.overdue + " tâche(s)" : "", roadmaps ? roadmaps.overdue + " objectif(s)" : ""].filter(Boolean).join(" · ")} warning={overdue > 0}/>}
      {hasWork && <Metric title="Échéances sous 48 h" icon={CalendarClock} value={number.format(upcoming)} detail="Éléments non terminés"/>}
      {evaluations && <Metric title="Évaluations validées RH" icon={Award} value={formatRate(evaluations.validated, evaluations.total)} detail={countPair(evaluations.validated, evaluations.total) + " évaluations hors archives"} to="/evaluations"/>}
    </div>
    {hasWork && <div className="performance-columns">
      <section className="performance-card"><header className="performance-card-head"><span className="performance-icon"><ClipboardCheck size={19}/></span><div><h3>Avancement et preuves</h3><small>Indicateurs distincts, sans note automatique</small></div></header>
        {tasks && <><Progress title="Tâches achevées" done={tasks.completed} total={tasks.total} to="/tasks"/><Progress title="KPI obligatoires des tâches déposés" done={tasks.kpiDone} total={tasks.kpiTotal} to="/tasks" detail={tasks.blocked ? tasks.blocked + " tâche(s) bloquée(s)" : undefined}/></>}
        {roadmaps && <><Progress title="Objectifs réalisés" done={roadmaps.completed} total={roadmaps.total} to="/roadmaps"/><Progress title="KPI des objectifs validés" done={roadmaps.kpiDone} total={roadmaps.kpiTotal} to="/roadmaps" detail={[roadmaps.kpiPending ? roadmaps.kpiPending + " à vérifier" : "", roadmaps.kpiDiscussion ? roadmaps.kpiDiscussion + " à revoir" : ""].filter(Boolean).join(" · ") || undefined}/></>}
      </section>
      <section className="performance-card"><header className="performance-card-head"><span className="performance-icon"><Clock3 size={19}/></span><div><h3>Échéances à surveiller</h3><small>6 échéances prioritaires au maximum</small></div></header>
        <div className="performance-segment" aria-label="Filtrer les échéances"><button type="button" aria-pressed={dueTab === "overdue"} onClick={() => setDueTab("overdue")}>En retard <b>{overdue}</b></button><button type="button" aria-pressed={dueTab === "upcoming"} onClick={() => setDueTab("upcoming")}>Sous 48 h <b>{upcoming}</b></button></div>
        <DueList items={dueTab === "overdue" ? data.overdue : data.upcoming} upcoming={dueTab === "upcoming"}/>
      </section>
    </div>}
    {data.scope !== "personal" && <Breakdown data={data}/>}
  </>;
}
