import { useQuery } from "@tanstack/react-query";
import { Activity, RefreshCw, TriangleAlert } from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../../features/auth/auth.context";
import { scopeLabels, type PerformanceSnapshot } from "../../features/dashboard/performance";
import { PerformanceContent } from "./PerformanceContent";

const time = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Conakry" });
const sourceName = { tasks: "Tâches", roadmaps: "Feuilles de route", evaluations: "Évaluations" };
export default function DashboardPerformancePanel({ accessKey }: { accessKey: string }) {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ["dashboard-performance", user?.tenantId, user?.id, user?.role, accessKey],
    queryFn: async ({ signal }) => (await api.get<{ success: true; data: PerformanceSnapshot }>("/dashboard/performance", { signal })).data.data,
    enabled: Boolean(user), staleTime: 60_000, refetchInterval: 60_000, refetchIntervalInBackground: false,
    retry: false, refetchOnWindowFocus: true,
  });
  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  const data = status === 401 || status === 402 || status === 403 ? undefined : query.data;
  return <section className="performance-page" aria-label="Tableau de bord des performances">
    <header className="performance-page-head"><div><h2>Performances</h2><div className="performance-meta">{data ? scopeLabels[data.scope] : "Votre périmètre autorisé"}<span>·</span> État actuel {data && <><span>·</span> Actualisé à {time.format(new Date(data.generatedAt))}</>}</div></div>
      <button className="performance-icon-link performance-refresh" type="button" onClick={() => void query.refetch()} disabled={query.isFetching} aria-label="Actualiser les performances" title="Actualiser"><RefreshCw size={18} className={query.isFetching ? "db-spin" : ""}/></button></header>
    {query.isPending && <p className="performance-empty" role="status"><Activity size={16}/> Chargement des performances…</p>}
    {query.isError && <p className="performance-message" role="status"><TriangleAlert size={16}/>{data ? "Dernières données disponibles — actualisation momentanément impossible." : "Impossible de charger les performances. Réessayez."}</p>}
    {data && data.errors.length > 0 && <p className="performance-message" role="status"><TriangleAlert size={16}/> Données indisponibles : {data.errors.map(source => sourceName[source]).join(", ")}. Les autres résultats restent visibles.</p>}
    {data && <PerformanceContent data={data}/>}
  </section>;
}

