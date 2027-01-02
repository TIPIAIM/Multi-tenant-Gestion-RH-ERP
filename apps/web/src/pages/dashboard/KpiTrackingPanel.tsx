import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Search, TriangleAlert } from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../features/auth/auth.context";
import { scopeLabels } from "../../features/dashboard/performance";
import { stateLabels, trackingStates, type TrackingFilter, type TrackingSnapshot, type TrackingSource, type DeadlineFilter } from "../../features/dashboard/kpi-tracking";
import { KpiTrackingContent, TrackingMetrics } from "./KpiTrackingContent";
import "./kpi-tracking.css";

const clock = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Conakry" });
export default function KpiTrackingPanel({ allowTasks, allowRoadmaps }: { allowTasks: boolean; allowRoadmaps: boolean }) {
  const { user } = useAuth();
  const [source, setSource] = useState<TrackingSource>("ALL");
  const [state, setState] = useState<TrackingFilter>("ALL");
  const [deadline, setDeadline] = useState<DeadlineFilter>("ALL");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    const id = window.setTimeout(() => { setQ(search.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(id);
  }, [search]);
  const effectiveSource = source === "TASK" && !allowTasks || source === "ROADMAP" && !allowRoadmaps ? "ALL" : source;
  const query = useQuery({
    queryKey: ["dashboard-kpi-tracking", user?.tenantId, user?.id, user?.role, allowTasks, allowRoadmaps, effectiveSource, state, deadline, q, page],
    queryFn: async ({ signal }) => (await api.get<{ success: true; data: TrackingSnapshot }>("/dashboard/kpi-tracking", { signal, params: { source: effectiveSource, state, deadline, q, page, limit: 20 } })).data.data,
    placeholderData: (previous, previousQuery) => {
      const key = previousQuery?.queryKey;
      return key && key[1] === user?.tenantId && key[2] === user?.id && key[3] === user?.role && key[4] === allowTasks && key[5] === allowRoadmaps && key[6] === effectiveSource && key[8] === deadline && key[9] === q ? previous : undefined;
    },
    enabled: Boolean(user), staleTime: 0, refetchOnMount: "always", refetchInterval: 45_000, refetchIntervalInBackground: false, retry: false,
  });
  const data = query.isError ? undefined : query.data;
  const changeState = (value: TrackingFilter) => { setState(value); setPage(1); };
  const clear = () => { setSource("ALL"); setState("ALL"); setDeadline("ALL"); setSearch(""); setQ(""); setPage(1); };
  return <section className="performance-page kpi-page" aria-label="Suivi automatique des KPI">
    <header className="performance-page-head"><div><h2>Suivi des objectifs et KPI</h2><div className="performance-meta">{data ? scopeLabels[data.scope] : "Votre périmètre autorisé"}{data && <><span>·</span> Actualisé à {clock.format(new Date(data.generatedAt))}</>}</div></div>
      <button className="performance-icon-link performance-refresh" type="button" onClick={() => void query.refetch()} disabled={query.isFetching} title="Actualiser" aria-label="Actualiser le suivi"><RefreshCw size={18} className={query.isFetching ? "db-spin" : ""}/></button>
    </header>
    {data && <TrackingMetrics data={data} filter={state} onFilter={changeState}/>}
    <section className="performance-card kpi-workspace" aria-label="Indicateurs détaillés">
      <div className="kpi-filters">
        <label className="kpi-search"><span className="kpi-sr-only">Rechercher</span><Search size={17} aria-hidden="true"/><input type="search" placeholder="Objectif, KPI, référence..." maxLength={100} value={search} onChange={event => setSearch(event.target.value)}/></label>
        <label><span>Source</span><select value={effectiveSource} onChange={event => { setSource(event.target.value as TrackingSource); setPage(1); }}><option value="ALL">Toutes</option>{allowTasks && <option value="TASK">Tâches</option>}{allowRoadmaps && <option value="ROADMAP">Feuilles de route</option>}</select></label>
        <label><span>État du KPI</span><select value={state} onChange={event => changeState(event.target.value as TrackingFilter)}>{(["ALL", "ACTION", ...trackingStates] as const).map(value => <option key={value} value={value}>{stateLabels[value]}</option>)}</select></label>
        <label><span>Échéance</span><select value={deadline} onChange={event => { setDeadline(event.target.value as DeadlineFilter); setPage(1); }}><option value="ALL">Toutes</option><option value="OVERDUE">En retard</option><option value="SOON">Dans les 48 h</option><option value="NONE">Sans échéance</option></select></label>
        {(source !== "ALL" || state !== "ALL" || deadline !== "ALL" || search) && <button className="performance-filter" type="button" onClick={clear}>Réinitialiser</button>}
      </div>
      {(query.isPending || query.isPlaceholderData) && <p className="performance-empty" role="status">Chargement du suivi…</p>}
      {query.isError && <p className="performance-message" role="status"><TriangleAlert size={17}/> Impossible de charger le suivi. Veuillez actualiser.</p>}
      {data && !query.isPlaceholderData && <KpiTrackingContent data={data} onPage={setPage}/>}
    </section>
  </section>;
}
