import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  BriefcaseBusiness,
  CalendarDays,
  CheckCheck,
  CheckSquare2,
  ChevronRight,
  Clock3,
  GraduationCap,
  LayoutGrid,
  RefreshCw,
  TriangleAlert,
  Users,
  type LucideIcon,
} from "lucide-react";
import { getNavigationGroups, roleLabels } from "../../config/navigation";
import { featureForPath } from "../../features/settings/module-access";
import { isModuleAllowedForPath } from "../../features/saas/module-access";
import { getApiErrorMessage } from "../../features/auth/auth.api";
import { useDashboard } from "../../features/dashboard/use-dashboard";
import {
  attendanceDistribution,
  downloadSummary,
  palette,
  periodLabels,
  taskDistribution,
  taskLabels,
  type Period,
} from "../../features/dashboard/dashboard.utils";
import "./dashboard-home-page.css";
import type {ChartKind,ChartSeries} from "./DashboardChart";
const ChartView = lazy(() => import("./DashboardChart"));
const dateFormatter = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Africa/Conakry",
});
const timeFormatter = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Africa/Conakry",
});
const shortDate = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "short",
  timeZone: "Africa/Conakry",
});
const numberFormatter = new Intl.NumberFormat("fr-FR");
const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: "Africa/Conakry",
});
const number = (n: number | undefined) =>
  n === undefined ? "—" : numberFormatter.format(n);
const taskKeys = ["TODO", "IN_PROGRESS", "BLOCKED", "COMPLETED", "CANCELLED"];
const taskColors = [
  palette[1]!,
  palette[2]!,
  palette[3]!,
  palette[0]!,
  palette[4]!,
];
const attendanceLabels = [
  "À l’heure",
  "En retard",
  "Absence enregistrée",
  "En congé",
  "Télétravail",
  "Mission",
  "Absence justifiée",
];
class ChartBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p className="db-empty">
        Graphique indisponible. Consultez les valeurs ci-dessous.
      </p>
    ) : (
      this.props.children
    );
  }
}
function SectionHeading({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <header className="db-panel-heading">
      <div>
        <p className="db-eyebrow">{eyebrow}</p>
        <h3>{title}</h3>
      </div>
      {children}
    </header>
  );
}
function DataState({
  loading,
  error,
  children,
}: {
  loading: boolean;
  error: boolean;
  children: ReactNode;
}) {
  if (loading)
    return (
      <div className="db-placeholder" role="status">
        <span className="db-skeleton" />
        <span className="db-skeleton" />
        Chargement des données…
      </div>
    );
  if (error)
    return (
      <p className="db-empty">
        Données indisponibles. Utilisez « Actualiser » pour réessayer.
      </p>
    );
  return children;
}
function Metric({
  icon: Icon,
  label,
  value,
  helper,
  to,
  onClick,
  tone = "green",
}: {
  icon: LucideIcon;
  label: string;
  value: number | undefined;
  helper: string;
  to?: string;
  onClick?: () => void;
  tone?: string;
}) {
  const body = (
    <>
      <span className={`db-metric-icon db-tone-${tone}`}>
        <Icon size={18} />
      </span>
      <span className="db-metric-copy">
        <span>{label}</span>
        <strong>{number(value)}</strong>
        <small>{helper}</small>
      </span>
      <ArrowUpRight size={15} className="db-metric-arrow" />
    </>
  );
  return to ? (
    <Link to={to} className="db-metric">
      {body}
    </Link>
  ) : (
    <button type="button" className="db-metric" onClick={onClick}>
      {body}
    </button>
  );
}
function ChartPanel({title,eyebrow,labels,values,colors,kind='doughnut',loading,error,selected,onSelect,children,extraSeries=[]}:{title:string;eyebrow:string;labels:string[];values:number[]|undefined;colors:string[];kind?:ChartKind;loading:boolean;error:boolean;selected:number|null;onSelect:(index:number)=>void;children?:ReactNode;extraSeries?:ChartSeries[]}){
 const total=values?.reduce((a,b)=>a+b,0)??0,hasValues=total+extraSeries.reduce((sum,s)=>sum+s.values.reduce((a,b)=>a+b,0),0)>0;
 return <article className="db-panel db-compact-panel"><SectionHeading eyebrow={eyebrow} title={title}>{children}</SectionHeading><DataState loading={loading} error={error&&!values}>{values&&hasValues?<><div className={`db-chart-wrap db-kind-${kind}`}><ChartBoundary><Suspense fallback={<div className="db-chart-canvas db-placeholder" role="status">Chargement du graphique…</div>}><ChartView title={title} kind={kind} labels={labels} values={values} colors={colors} selected={selected} onSelect={onSelect} extraSeries={extraSeries}/></Suspense></ChartBoundary></div><div className="db-mini-legend" aria-label="Légende">{labels.slice(0,kind==='line'?0:7).map((label,index)=><button type="button" key={label} aria-pressed={selected===index} onClick={()=>onSelect(index)}><span className="db-dot" style={{backgroundColor:colors[index%colors.length]}}/>{label}<strong>{number(values[index])}</strong></button>)}</div><details className="db-chart-details"><summary>Valeurs et sélection{selected!==null?` · ${labels[selected]} : ${number(values[selected])}`:''}</summary><div className="db-chart-legend">{labels.map((label,index)=><button key={label} type="button" aria-pressed={selected===index} onClick={()=>onSelect(index)}><span className="db-dot" style={{backgroundColor:colors[index%colors.length]}}/><span>{label}</span><strong>{number(values[index])}{extraSeries.map(series=>` · ${series.label} : ${number(series.values[index])}`)}</strong></button>)}</div></details></>:<p className="db-empty">Aucune valeur enregistrée pour ces catégories.</p>}</DataState></article>;
}
export default function DashboardHomePage() {
  const [now, setNow] = useState(() => new Date()),
    [period, setPeriod] = useState<Period>("7d"),
    [taskFilter, setTaskFilter] = useState("ALL"),
    [selectedTask, setSelectedTask] = useState<number | null>(null),
    [selectedAttendance, setSelectedAttendance] = useState<number | null>(null),
    [selectedAgent, setSelectedAgent] = useState<number | null>(null),
    [exportNotice, setExportNotice] = useState("");
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const [selections,setSelections]=useState<Record<string,number|null>>({});
  const selectChart=(name:string,index:number)=>setSelections(current=>({...current,[name]:current[name]===index?null:index}));
  const today = dayFormatter.format(now),
    d = useDashboard(period, today, taskFilter),
    taskSection = useRef<HTMLElement>(null);
  const scopeLabel =
    d.user?.role === "AGENT"
      ? "Vue personnelle"
      : d.user?.role === "DIRECTION"
        ? "Vue direction"
        : d.user?.role === "SERVICE_MANAGER"
          ? "Vue service"
          : "Vue organisation";
  const tasks = d.enabled.tasks ? d.tasks.data : undefined,
    attendance = d.enabled.attendance ? d.attendance.data : undefined,
    agents = d.enabled.agents ? d.agents.data : undefined,
    leaves = d.enabled.leaves ? d.leaves.data : undefined;
  const taskValues = useMemo(
    () => (tasks ? taskDistribution(tasks) : undefined),
    [tasks],
  );
  const attendanceValues = useMemo(
    () => (attendance ? attendanceDistribution(attendance) : undefined),
    [attendance],
  );
  const agentValues = useMemo(
    () =>
      agents
        ? [
            agents.active,
            agents.onLeave,
            agents.inactive,
            agents.suspended,
            agents.left,
          ]
        : undefined,
    [agents],
  );
  const enabledFlags = d.settingsState.settings?.featureFlags;
  const links =
    d.user && enabledFlags
      ? getNavigationGroups(d.user.role)
          .flatMap((g) => g.items)
          .filter(
            (item) =>
              item.available &&
              item.to !== "/dashboard" && isModuleAllowedForPath(item.to, d.moduleAccess) &&
              (!featureForPath(item.to) ||
                enabledFlags[featureForPath(item.to)!]),
          )
      : [];
  const anyEnabled = Object.values(d.enabled).some(Boolean),
    hasData = d.entries.some((x) => x.query.data !== undefined);
  const completion =
    tasks && tasks.total > 0
      ? Math.round(
          (tasks.completed /
            Math.max(1, tasks.total - (taskValues?.[4] ?? 0))) *
            100,
        )
      : null;
  function exploreTasks(filter: string) {
    setTaskFilter(filter);
    setSelectedTask(
      taskKeys.indexOf(filter) >= 0 ? taskKeys.indexOf(filter) : null,
    );
    taskSection.current?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
      block: "start",
    });
  }
  function exportData() {
    const rows: unknown[][] = [
      ["Indicateur", "Valeur", "Périmètre", "Période"],
      ["Vue", scopeLabel, d.user?.fullName ?? "", ""],
      ["Exporté le", new Date().toISOString(), "", ""],
    ];
    if (d.enabled.agents && agents)
      rows.push(
        ["Agents actifs", agents.active, scopeLabel, "État actuel"],
        ["Agents au total", agents.total, scopeLabel, "État actuel"],
      );
    if (d.enabled.tasks && tasks)
      for (const [label, value] of Object.entries({
        Total: tasks.total,
        "À faire": tasks.todo,
        "En cours": tasks.inProgress,
        Bloquées: tasks.blocked,
        Terminées: tasks.completed,
        "En retard": tasks.overdue,
      }))
        rows.push([`Tâches — ${label}`, value, scopeLabel, "État actuel"]);
    if (d.enabled.attendance && attendance)
      attendanceLabels.forEach((label, index) =>
        rows.push([
          `Pointage — ${label}`,
          attendanceValues?.[index],
          scopeLabel,
          `${d.range.dateFrom} au ${d.range.dateTo}`,
        ]),
      );
    if (d.enabled.leaves && leaves)
      rows.push(
        ["Congés soumis", leaves.submitted, scopeLabel, d.year],
        [
          "Congés validés par le responsable",
          leaves.managerApproved,
          scopeLabel,
          d.year,
        ],
      );
    if (d.enabled.training && d.training.data)
      rows.push([
        "Sessions de formation ouvertes",
        d.training.data.openSessions,
        scopeLabel,
        "État actuel",
      ]);
    if (d.enabled.recruitment && d.recruitment.data)
      rows.push([
        "Offres de recrutement ouvertes",
        d.recruitment.data.openJobs,
        scopeLabel,
        "État actuel",
      ]);
    for (const entry of d.errors)
      rows.push([entry.name, "Données indisponibles", scopeLabel, ""]);
    downloadSummary(rows);
    setExportNotice(
      "Synthèse téléchargée. Les modules indisponibles sont signalés dans le fichier.",
    );
  }
  return (
    <section className="db-home">
      <header className="db-hero">
        <div>
          <p className="db-eyebrow">{dateFormatter.format(now)}</p>
          <h2>
            Bonjour, {d.user?.fullName?.split(" ")[0] || "à vous"}
            <span>.</span>
          </h2>
        </div>
        <div className="db-header-actions">
          <button
            className="db-button"
            type="button"
            data-ui-action="compact"
            data-tooltip={d.isFetching ? "Actualisation en cours" : "Actualiser"}
            aria-label={d.isFetching ? "Actualisation en cours" : "Actualiser"}
            disabled={d.isFetching || d.settingsState.isLoading}
            onClick={() => {
              if (d.settingsState.isError) void d.settingsState.refetch();
              else void d.refresh();
            }}
          >
            <RefreshCw size={18} className={d.isFetching ? "db-spin" : ""} />
            <span>{d.isFetching ? "Actualisation…" : "Actualiser"}</span>
          </button>
          <button
            className="db-button"
            type="button"
            data-ui-action="compact"
            data-tooltip="Exporter la synthèse"
            aria-label="Exporter la synthèse"
            disabled={!hasData}
            onClick={exportData}
          >
            <ArrowDownToLine size={18} />
            <span>Exporter la synthèse</span>
          </button>
        </div>
      </header>
      <div className="db-context">
        <span className="db-scope">
          <span />
          {scopeLabel}
        </span>
        <span>{d.user ? roleLabels[d.user.role] : ""}</span>
        <span className="db-update">
          {hasData
            ? `Données actualisées à ${timeFormatter.format(new Date(d.updatedAt))}`
            : "Données de votre espace"}{" "}
          · mise à jour automatique chaque minute
        </span>
      </div>
      {exportNotice && (
        <p className="db-notice" role="status">
          {exportNotice}
        </p>
      )}
      {d.settingsState.isError && (
        <p className="db-alert" role="alert">
          Impossible de charger la configuration de votre espace. Cliquez sur «
          Actualiser » pour réessayer.
        </p>
      )}
      {!!d.errors.length && (
        <div className="db-alert" role="alert">
          <TriangleAlert size={18} />
          <div>
            <strong>
              Certaines données sont temporairement indisponibles.
            </strong>
            <p>
              {d.errors.map((e) => e.name).join(", ")}. Les autres indicateurs
              restent accessibles ; les valeurs déjà chargées peuvent dater de
              la dernière actualisation.
            </p>
            <details>
              <summary>Voir le détail</summary>
              {d.errors.map((e) => (
                <p key={e.name}>
                  {e.name} : {getApiErrorMessage(e.query.error)}
                </p>
              ))}
            </details>
          </div>
        </div>
      )}
      {d.settingsState.isLoading && (
        <p className="db-empty" role="status">
          Préparation de votre tableau de bord…
        </p>
      )}
      {!d.settingsState.isLoading &&
        !d.settingsState.isError &&
        !anyEnabled && (
          <p className="db-empty">
            Aucun indicateur métier n’est activé pour votre profil. Retrouvez
            vos espaces dans les accès rapides.
          </p>
        )}
      <div className="db-metrics">
        {d.enabled.agents && (
          <Metric
            icon={Users}
            label="Agents actifs"
            value={agents?.active}
            helper={
              agents
                ? `${number(agents.total)} agents dans votre périmètre`
                : "Effectif de votre périmètre"
            }
            to="/agents"
          />
        )}
        {d.enabled.tasks && (
          <Metric
            icon={CheckSquare2}
            label="Tâches en cours"
            value={tasks?.inProgress}
            helper={
              tasks
                ? `${number(tasks.overdue)} en retard · ${number(tasks.blocked)} bloquées`
                : "Suivi des tâches"
            }
            onClick={() => exploreTasks("IN_PROGRESS")}
            tone="navy"
          />
        )}
        {d.enabled.attendance && (
          <Metric
            icon={Clock3}
            label="Présences enregistrées"
            value={attendance?.present}
            helper={`${periodLabels[period]} · retards inclus`}
            to="/attendance"
            tone="gold"
          />
        )}
        {d.enabled.leaves && (
          <Metric
            icon={CalendarDays}
            label={
              d.user?.role === "AGENT"
                ? "Mes demandes en attente"
                : "Congés en attente"
            }
            value={
              leaves ? leaves.submitted + leaves.managerApproved : undefined
            }
            helper={`Demandes soumises ou en validation · ${d.year}`}
            to="/leaves"
          />
        )}
      </div>
      {d.enabled.tasks && tasks && (tasks.overdue > 0 || tasks.blocked > 0) && (
        <div className="db-attention">
          <span className="db-attention-icon">
            <TriangleAlert size={20} />
          </span>
          <div>
            <strong>Un point d’attention sur vos tâches</strong>
            <p>
              {number(tasks.overdue)} en retard et {number(tasks.blocked)}{" "}
              bloquées. Une tâche peut appartenir aux deux catégories.
            </p>
          </div>
          <button
            type="button"
            className="db-button"
            onClick={() => exploreTasks(tasks.overdue ? "OVERDUE" : "BLOCKED")}
          >
            Examiner
            <ArrowRight size={16} />
          </button>
        </div>
      )}
      <div className="db-charts-grid">
        {d.enabled.tasks && (
          <ChartPanel
            eyebrow="ACTIVITÉ"
            title="Où en sont les tâches ?"
            labels={Object.values(taskLabels)}
            values={taskValues}
            colors={taskColors}
            loading={d.tasks.isPending}
            error={d.tasks.isError}
            selected={selectedTask}
            onSelect={(index) => {
              const reset = selectedTask === index;
              setSelectedTask(reset ? null : index);
              setTaskFilter(reset ? "ALL" : taskKeys[index]!);
            }}
          >
            <span className="db-pill">{number(tasks?.total)} tâches</span>
          </ChartPanel>
        )}
        {d.enabled.attendance && (
          <ChartPanel
            eyebrow="PRÉSENCE"
            title="Le point sur les pointages"
            labels={attendanceLabels}
            values={attendanceValues}
            colors={[
              palette[0]!,
              palette[2]!,
              palette[3]!,
              palette[1]!,
              palette[5]!,
              palette[6]!,
              palette[4]!,
            ]}
            kind="bar"
            loading={d.attendance.isPending}
            error={d.attendance.isError}
            selected={selectedAttendance}
            onSelect={(i) =>
              setSelectedAttendance(selectedAttendance === i ? null : i)
            }
          >
            <label className="db-select">
              <span className="db-sr">Période du pointage</span>
              <select
                value={period}
                onChange={(e) => {
                  setPeriod(e.target.value as Period);
                  setSelectedAttendance(null);
                }}
              >
                {Object.entries(periodLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </ChartPanel>
        )}

        {d.enabled.attendance&&<ChartPanel eyebrow="ÉVOLUTION QUOTIDIENNE" title="Présences et absences" kind="line" labels={d.series.data?.days.map(day=>day.date.slice(8)+'/'+day.date.slice(5,7))??[]} values={d.series.data?.days.map(day=>day.present)} colors={[palette[0]!]} extraSeries={d.series.data?[{label:'Absences enregistrées',values:d.series.data.days.map(day=>day.absent),color:palette[3]!}]:[]} loading={d.series.isPending} error={d.series.isError} selected={selections.timeline??null} onSelect={index=>selectChart('timeline',index)}><span className="db-pill">{periodLabels[period]}</span></ChartPanel>}
        {d.enabled.attendance&&<ChartPanel eyebrow="HISTOGRAMME · INTERVALLES DE 2 H" title="Durées de travail enregistrées" kind="histogram" labels={d.series.data?.durations.map(bin=>bin.label)??[]} values={d.series.data?.durations.map(bin=>bin.count)} colors={[palette[0]!]} loading={d.series.isPending} error={d.series.isError} selected={selections.duration??null} onSelect={index=>selectChart('duration',index)}><span className="db-pill">Pointages clôturés</span></ChartPanel>}
        {d.enabled.agents && (
          <ChartPanel
            eyebrow="ÉQUIPE"
            title="La composition de l’effectif"
            labels={["Actifs", "En congé", "Inactifs", "Suspendus", "Départs"]}
            values={agentValues}
            colors={palette.slice(0, 5)}
            loading={d.agents.isPending}
            error={d.agents.isError}
            selected={selectedAgent}
            onSelect={(i) => setSelectedAgent(selectedAgent === i ? null : i)}
          >
            <Link className="db-text-link" to="/agents">
              Agents
              <ArrowUpRight size={15} />
            </Link>
          </ChartPanel>
        )}

        {d.enabled.leaves&&<ChartPanel eyebrow={`CONGÉS · ${d.year}`} title="Les demandes par étape" kind="pie" labels={['Brouillon','Soumises','Validation responsable','Approuvées','Refusées','Annulées']} values={leaves?[leaves.draft,leaves.submitted,leaves.managerApproved,leaves.approved,leaves.rejected,leaves.cancelled]:undefined} colors={palette.slice(0,6)} loading={d.leaves.isPending} error={d.leaves.isError} selected={selections.leaves??null} onSelect={index=>selectChart('leaves',index)}><Link className="db-text-link" to="/leaves">Ouvrir<ArrowUpRight size={15}/></Link></ChartPanel>}
        {d.enabled.training&&<ChartPanel eyebrow="FORMATIONS · INSCRIPTIONS" title="Du besoin à la réalisation" kind="column" labels={['Demandées','Approuvées','Terminées']} values={d.training.data?[d.training.data.requested,d.training.data.approved,d.training.data.completed]:undefined} colors={[palette[2]!,palette[1]!,palette[0]!]} loading={d.training.isPending} error={d.training.isError} selected={selections.training??null} onSelect={index=>selectChart('training',index)}><Link className="db-text-link" to="/trainings">Ouvrir<ArrowUpRight size={15}/></Link></ChartPanel>}
        {d.enabled.recruitment&&<ChartPanel eyebrow="RECRUTEMENT · CANDIDATURES" title="Le parcours des candidatures" kind="bar" labels={['Reçues','Présélection','Entretien','Offre','Recrutées','Refusées','Retirées']} values={d.recruitment.data?['APPLIED','SCREENING','INTERVIEW','OFFERED','HIRED','REJECTED','WITHDRAWN'].map(stage=>d.recruitment.data!.pipeline.find(row=>row._id===stage)?.total??0):undefined} colors={palette.slice(0,7)} loading={d.recruitment.isPending} error={d.recruitment.isError} selected={selections.recruitment??null} onSelect={index=>selectChart('recruitment',index)}><Link className="db-text-link" to="/recruitment">Ouvrir<ArrowUpRight size={15}/></Link></ChartPanel>}
      </div>
      {d.enabled.attendance && (
        <p className="db-footnote">
          Pointages du {d.range.dateFrom.split("-").reverse().join("/")} au{" "}
          {d.range.dateTo.split("-").reverse().join("/")} : nombre de fiches,
          pas d’agents uniques. L’absence de pointage n’est pas comptée comme
          une absence.
        </p>
      )}
      {d.enabled.attendance&&<p className="db-footnote">L’histogramme porte uniquement sur les pointages avec entrée et sortie, de moins de 24 heures. {d.series.data?.excludedDurations?`${d.series.data.excludedDurations} durée(s) de 24 heures ou plus non incluse(s).`:''} Les jours sans fiche valent zéro enregistrement, sans présumer une absence.</p>}
      <div className="db-main-grid db-secondary-grid">
        {d.enabled.tasks && (
          <article className="db-panel db-task-panel" ref={taskSection}>
            <SectionHeading
              eyebrow="PASSER À L’ACTION"
              title="Votre liste de suivi"
            >
              <Link className="db-text-link" to="/tasks">
                Toutes les tâches
                <ArrowUpRight size={15} />
              </Link>
            </SectionHeading>
            <div className="db-task-toolbar">
              <label className="db-select">
                <span>Afficher</span>
                <select
                  aria-label="Filtrer les tâches du tableau de bord"
                  value={taskFilter}
                  onChange={(e) => {
                    setTaskFilter(e.target.value);
                    setSelectedTask(
                      taskKeys.includes(e.target.value)
                        ? taskKeys.indexOf(e.target.value)
                        : null,
                    );
                  }}
                >
                  <option value="ALL">Toutes les tâches</option>
                  <option value="OVERDUE">En retard</option>
                  <option value="NEXT_7_DAYS">Échéance sous 7 jours</option>
                  {Object.entries(taskLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {completion !== null && (
                <span>
                  <CheckCheck size={15} />
                  {completion}% terminées, hors annulations
                </span>
              )}
            </div>
            <DataState
              loading={d.taskList.isPending}
              error={d.taskList.isError && !d.taskList.data}
            >
              {d.taskList.data?.items.length ? (
                <>
                  <ul className="db-task-list">
                    {d.taskList.data.items.map((task) => (
                      <li key={task.id}>
                        <div className="db-task-mark">
                          <CheckSquare2 size={17} />
                        </div>
                        <div className="db-task-main">
                          <strong>{task.title}</strong>
                          <small>
                            {task.reference} ·{" "}
                            {task.dueDate
                              ? `Échéance ${shortDate.format(new Date(task.dueDate))}`
                              : "Sans échéance"}
                          </small>
                          <div className="db-progress">
                            <span
                              style={{
                                width: `${Math.min(100, Math.max(0, task.progressPercentage))}%`,
                              }}
                            />
                          </div>
                        </div>
                        <div className="db-task-meta">
                          <span
                            className={`db-status db-status-${task.status.toLowerCase()}`}
                          >
                            {taskLabels[task.status] ?? task.status}
                          </span>
                          <small>{task.progressPercentage}%</small>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <p className="db-footnote">
                    {d.taskList.data.items.length} sur{" "}
                    {number(d.taskList.data.pagination.total)} tâche(s), triées
                    par échéance. Ouvrez le module pour consulter et modifier
                    les dossiers.
                  </p>
                </>
              ) : (
                <p className="db-empty">
                  Aucune tâche pour ce filtre. Votre liste est à jour.
                </p>
              )}
            </DataState>
          </article>
        )}
        {!d.enabled.agents && d.enabled.leaves && (
          <article className="db-panel">
            <SectionHeading
              eyebrow={`CONGÉS · ${d.year}`}
              title="Vos prochaines dates"
            >
              <Link className="db-text-link" to="/leaves">
                Ouvrir
                <ArrowUpRight size={15} />
              </Link>
            </SectionHeading>
            <DataState
              loading={d.leaves.isPending}
              error={d.leaves.isError && !leaves}
            >
              {leaves?.upcomingApproved.length ? (
                <ul className="db-date-list">
                  {leaves.upcomingApproved.slice(0, 4).map((leave) => (
                    <li key={leave.id}>
                      <CalendarDays size={18} />
                      <span>
                        <strong>Congé approuvé</strong>
                        <small>
                          Du {shortDate.format(new Date(leave.startDate))} au{" "}
                          {shortDate.format(new Date(leave.endDate))}
                        </small>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="db-empty">Aucun congé approuvé à venir.</p>
              )}
            </DataState>
          </article>
        )}
      </div>
      {(d.enabled.training || d.enabled.recruitment) && (
        <div className="db-opportunities">
          {d.enabled.training && (
            <Link to="/trainings" className="db-opportunity">
              <span className="db-opportunity-icon">
                <GraduationCap size={23} />
              </span>
              <div>
                <p className="db-eyebrow">DÉVELOPPEMENT DES COMPÉTENCES</p>
                <h3>Formations</h3>
                <p>
                  {d.training.data ? (
                    <>
                      <strong>{number(d.training.data.openSessions)}</strong>{" "}
                      session(s) ouverte(s) ·{" "}
                      {number(d.training.data.requested)} inscription(s)
                      demandée(s)
                    </>
                  ) : d.training.isPending ? (
                    "Chargement…"
                  ) : (
                    "Données indisponibles"
                  )}
                </p>
              </div>
              <ArrowUpRight size={20} />
            </Link>
          )}
          {d.enabled.recruitment && (
            <Link to="/recruitment" className="db-opportunity">
              <span className="db-opportunity-icon db-tone-gold">
                <BriefcaseBusiness size={23} />
              </span>
              <div>
                <p className="db-eyebrow">ACQUISITION DES TALENTS</p>
                <h3>Recrutement</h3>
                <p>
                  {d.recruitment.data ? (
                    <>
                      <strong>{number(d.recruitment.data.openJobs)}</strong>{" "}
                      offre(s) ouverte(s) ·{" "}
                      {number(d.recruitment.data.activeApplications)}{" "}
                      candidature(s) actives
                    </>
                  ) : d.recruitment.isPending ? (
                    "Chargement…"
                  ) : (
                    "Données indisponibles"
                  )}
                </p>
              </div>
              <ArrowUpRight size={20} />
            </Link>
          )}
        </div>
      )}
      {!!links.length && (
        <article className="db-panel db-shortcuts">
          <SectionHeading eyebrow="VOS ESPACES" title="Accès rapides">
            <LayoutGrid size={19} />
          </SectionHeading>
          <nav aria-label="Accès rapides aux modules">
            {links.map((item) => {
              const Icon = item.icon;
              return (
                <Link to={item.to} key={item.to}>
                  <Icon size={18} />
                  <span>{item.label}</span>
                  <ChevronRight size={15} />
                </Link>
              );
            })}
          </nav>
        </article>
      )}
      <footer className="db-page-footer">
        Les indicateurs suivent les droits de votre profil et les modules
        activés. Les graphiques d’état reflètent la situation actuelle ; seule
        la période du pointage est filtrée.
      </footer>
    </section>
  );
}
