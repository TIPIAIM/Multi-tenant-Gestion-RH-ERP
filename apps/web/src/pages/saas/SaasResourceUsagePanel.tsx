import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, ChevronRight, Cloud, Database, Files, Gauge, HardDrive, Info, RefreshCw } from "lucide-react";
import { saasGet, saasPost } from "../../features/saas/saas-api";
import { CrmBadge, CrmPageNav, CrmSearch } from "./SaasCrmUi";
import SaasStorageManagementPanel, { QuotaMeter, type CompanyQuota } from "./SaasStorageManagementPanel";
import { SaasStorageExtensionsOwner } from "./SaasStorageExtensionsPanel";
import "./saas-resource-usage.css";

type Volume = { bytes: number; count: number };
type Mongo = Volume & { backupBytes: number; collections: { name: string; bytes: number; count: number }[] };
type CloudVolume = Volume & { documents: number; media: number; documentBytes: number; mediaBytes: number };
type State = "NOT_MEASURED" | "RUNNING" | "OK" | "UNAVAILABLE" | "LIMITED" | "NOT_CONFIGURED";
type Source = { state: State; asOf: string | null; attemptedAt: string | null; total: Volume | null; unattributed: Volume | null };
type Company = { id: string; name: string; status: string; internal: boolean; mongo: Mongo | null; cloud: CloudVolume | null; quota?: CompanyQuota | null };
type Leader = { id: string; name: string; bytes: number };
type Usage = { running: boolean; persisted: boolean | null; quotasAvailable?: boolean; nextRefreshAt: string | null; mongo: Source & { physical: { dataBytes: number; allocatedBytes: number; indexBytes: number } | null }; cloud: Source;
  leaders: { mongo: Leader[]; cloud: Leader[] }; items: Company[]; total: number; page: number; limit: number };
type Sort = "mongo" | "cloud" | "name";

const number = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const count = (value: number) => number.format(value);
function bytes(value?: number | null) {
  if (value == null) return "—";
  if (!value) return "0 o";
  const units = ["o", "Kio", "Mio", "Gio", "Tio"];
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  return `${number.format(value / 1024 ** index)} ${units[index]}`;
}
const date = (value: string) => new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Conakry" }).format(new Date(value));
const statusLabels: Record<State, string> = { NOT_MEASURED: "Non mesuré", RUNNING: "En cours", OK: "Mesuré", UNAVAILABLE: "Indisponible", LIMITED: "Capacité de mesure atteinte", NOT_CONFIGURED: "Non configuré" };
const tone = (state: State): "success" | "warning" | "neutral" => state === "OK" ? "success" : state === "NOT_MEASURED" || state === "RUNNING" ? "neutral" : "warning";

function SourceCard({ source, kind }: { source: Source; kind: "mongo" | "cloud" }) {
  const Icon = kind === "mongo" ? Database : Cloud;
  return <article className="saas-card resource-source">
    <div className="sup-toolbar"><h3><Icon size={15} aria-hidden="true" />{kind === "mongo" ? "MongoDB · BSON" : "Cloudinary · originaux"}</h3><CrmBadge label={statusLabels[source.state]} tone={tone(source.state)} /></div>
    <strong className="resource-total">{bytes(source.total?.bytes)}</strong>
    {source.total && <small>{count(source.total.count)} {kind === "mongo" ? "enregistrements (blocs inclus)" : "fichiers uniques"} · Non attribué : {bytes(source.unattributed?.bytes)}</small>}
    <small>{source.asOf ? `${source.state !== "OK" ? "Dernière mesure conservée : " : "Mesuré : "}${date(source.asOf)}` : "Aucune mesure disponible"}</small>
  </article>;
}

function Ranking({ title, items, source, onCompany }: { title: string; items: Leader[]; source: Source; onCompany: (id: string) => void }) {
  const max = items[0]?.bytes ?? 1;
  const share = (value: number) => source.total?.bytes ? `${number.format(value / source.total.bytes * 100)} % du volume mesuré` : "";
  return <section className="saas-card resource-ranking"><div className="sup-toolbar"><h3>{title}</h3><small>Top 5 clients</small></div>
    {items.length ? <div className="resource-rank-list">{items.map(item => <button type="button" key={item.id} className="resource-rank" onClick={() => onCompany(item.id)} title={`Ouvrir ${item.name} · ${bytes(item.bytes)} · ${share(item.bytes)}`}>
      <span><strong>{item.name}</strong><span>{bytes(item.bytes)}<ChevronRight size={12} aria-hidden="true" /></span></span>
      <span className="resource-track" aria-hidden="true"><span style={{ width: `${item.bytes / max * 100}%` }} /></span>
    </button>)}</div> : <p className="sup-empty">{source.total ? "Aucun volume client mesuré." : "En attente de la mesure."}</p>}
  </section>;
}

function Fact({ label, value }: { label: string; value: string }) { return <div className="resource-fact"><span>{label}</span><strong>{value}</strong></div>; }
function CompanyRow({ company, onCompany, onFiles, onQuotas }: { company: Company; onCompany: (id: string) => void; onFiles: () => void; onQuotas: () => void }) {
  return <article className="saas-card resource-company">
    <div className="sup-toolbar">{company.internal ? <strong className="resource-name"><Building2 size={14} aria-hidden="true" />{company.name}</strong> : <button type="button" className="sup-company" onClick={() => onCompany(company.id)} title="Ouvrir la fiche entreprise"><Building2 size={14} aria-hidden="true" />{company.name}<ChevronRight size={14} aria-hidden="true" /></button>}
      <CrmBadge label={company.internal ? "Interne" : company.status === "ACTIVE" ? "Active" : company.status === "SUSPENDED" ? "Suspendue" : company.status} tone={company.internal ? "neutral" : company.status === "ACTIVE" ? "success" : "neutral"} /></div>
    <div className="resource-values"><Fact label="MongoDB · volume BSON" value={bytes(company.mongo?.bytes)} /><Fact label="Cloudinary · fichiers" value={bytes(company.cloud?.bytes)} />
      <Fact label="Enregistrements MongoDB" value={company.mongo ? count(company.mongo.count) : "—"} /><Fact label="Fichiers Cloudinary" value={company.cloud ? count(company.cloud.count) : "—"} /></div>
    {company.quota && <div className="storage-meter-grid"><QuotaMeter label="MongoDB" value={company.quota.mongo}/><QuotaMeter label="Cloudinary" value={company.quota.cloud}/></div>}
    <div className="storage-actions"><button type="button" className="saas-secondary" onClick={onFiles}><Files size={14} aria-hidden="true"/> Pièces</button>{!company.internal&&<button type="button" className="saas-secondary" onClick={onQuotas}><Gauge size={14} aria-hidden="true"/> Quota</button>}</div>
    {(company.mongo || company.cloud) && <details className="resource-details"><summary>Répartition des volumes</summary><div className="resource-detail-grid">
      <div><h4>MongoDB</h4>{company.mongo ? <><Fact label="Archives GridFS incluses" value={bytes(company.mongo.backupBytes)} /><small>Collections les plus volumineuses</small>{company.mongo.collections.length ? company.mongo.collections.map(c => <Fact key={c.name} label={c.name} value={bytes(c.bytes)} />) : <p className="sup-empty">Aucun enregistrement.</p>}</> : <p className="sup-empty">Non mesuré.</p>}</div>
      <div><h4>Cloudinary</h4>{company.cloud ? <><Fact label={`Fichiers bruts (${count(company.cloud.documents)})`} value={bytes(company.cloud.documentBytes)} /><Fact label={`Images, logos (${count(company.cloud.media)})`} value={bytes(company.cloud.mediaBytes)} /></> : <p className="sup-empty">Non mesuré.</p>}</div>
    </div></details>}
  </article>;
}

export default function SaasResourceUsagePanel({ userKey, onCompany, initialQuotaCompanyId }: { userKey: string; onCompany: (id: string) => void; initialQuotaCompanyId?: string }) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1), [search, setSearch] = useState(""), [sort, setSort] = useState<Sort>("mongo"), [now, setNow] = useState(Date.now);
  const [management,setManagement]=useState<{mode:"files"|"quotas"|"extensions";company:Company|null}|null>(initialQuotaCompanyId ? { mode:"quotas",company:{ id:initialQuotaCompanyId,name:"Entreprise",status:"",internal:false,mongo:null,cloud:null } } : null);
  const path = "/platform/supervision/resources";
  const q = useQuery({ queryKey: ["saas-resource-usage", userKey, page, search, sort], queryFn: ({ signal }) => saasGet<Usage>(`${path}?${new URLSearchParams({ page: String(page), q: search, sort })}`, signal),
    refetchInterval: query => query.state.data?.running ? 3000 : false, refetchOnWindowFocus: false, staleTime: 0, retry: false });
  const refresh = useMutation({ mutationFn: () => saasPost(`${path}/refresh`, {}), onSuccess: () => { void q.refetch(); setNow(Date.now()); } });
  const d = q.data, available = !d?.nextRefreshAt || now >= Date.parse(d.nextRefreshAt), busy = !!d?.running || refresh.isPending;
  const mongoAsOf = d?.mongo.asOf, cloudAsOf = d?.cloud.asOf, running = d?.running, persisted = d?.persisted;
  useEffect(() => {
    if (!running && persisted === true) {
      void queryClient.invalidateQueries({ queryKey: ["saas", "alerts"] });
      void queryClient.invalidateQueries({ queryKey: ["storage-quota-alerts"] });
      void queryClient.invalidateQueries({ queryKey: ["storage-company-quota"] });
      void queryClient.invalidateQueries({ queryKey: ["saas-supervision", "profitability"] });
    }
  }, [mongoAsOf, cloudAsOf, running, persisted, queryClient]);
  useEffect(() => {
    if (!d?.nextRefreshAt || available) return;
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, [d?.nextRefreshAt, available]);
  if(management?.mode==="extensions") return <SaasStorageExtensionsOwner userKey={userKey} onBack={()=>setManagement(null)}/>;
  if(management) return <SaasStorageManagementPanel key={`${management.mode}:${management.company?.id??"all"}`} userKey={userKey} mode={management.mode} initial={management.company} onBack={()=>setManagement(null)}/>;
  return <div className="sup-stack resource-usage">
    <div className="sup-toolbar"><div><h3>Consommation des ressources</h3><small>Volumes de stockage par entreprise</small></div><div className="sup-actions"><button type="button" className="saas-secondary resource-refresh" disabled={!d || busy || !available} title={busy ? "Mesure en cours" : !available && d?.nextRefreshAt ? `Prochaine mesure : ${date(d.nextRefreshAt)}` : "Lancer une mesure des deux stockages"} onClick={() => refresh.mutate()}><RefreshCw size={15} aria-hidden="true" className={busy ? "resource-spinning" : ""} />{busy ? "Mesure en cours" : d?.nextRefreshAt ? "Recalculer" : "Mesurer"}</button></div></div>
    <div className="storage-tabs"><button type="button" onClick={()=>setManagement({mode:"files",company:null})}><Files size={15} aria-hidden="true"/> Pièces par entreprise</button><button type="button" onClick={()=>setManagement({mode:"quotas",company:null})}><Gauge size={15} aria-hidden="true"/> Quotas de stockage</button><button type="button" onClick={()=>setManagement({mode:"extensions",company:null})}><HardDrive size={15} aria-hidden="true"/> Extensions commerciales</button></div>
    {q.isPending && <p className="saas-card" role="status">Chargement.</p>}
    {(q.isError || refresh.isError) && <div className="saas-card sup-toolbar" role="alert"><span>{refresh.isError ? "Impossible de lancer la mesure." : "Impossible de lire les résultats."}</span><button type="button" className="saas-icon-btn" aria-label="Réessayer la lecture" onClick={() => void q.refetch()} title="Réessayer"><RefreshCw size={15} /></button></div>}
    {d && <>
      {busy && <p className="sup-note" role="status"><Info size={14} aria-hidden="true" />Collecte en arrière-plan. Vous pouvez continuer à utiliser la plateforme ; les résultats se mettront à jour automatiquement.</p>}
      {!busy && d.persisted === false && <p className="sup-note" role="alert"><Info size={14} aria-hidden="true" />Résultat disponible en mémoire ; son enregistrement durable a échoué.</p>}
      {d.quotasAvailable===false && <p className="sup-note" role="alert"><Info size={14} aria-hidden="true"/>Quotas temporairement indisponibles. Les relevés restent consultables.</p>}
      {!busy && !available && d.nextRefreshAt && <small className="resource-next">Prochaine collecte possible : {date(d.nextRefreshAt)}</small>}
      <div className="sup-columns"><SourceCard source={d.mongo} kind="mongo" /><SourceCard source={d.cloud} kind="cloud" /></div>
      {d.mongo.physical && <section className="saas-card resource-physical"><h3><HardDrive size={15} aria-hidden="true" /> Base MongoDB entière</h3><div className="resource-values"><Fact label="Données logiques" value={bytes(d.mongo.physical.dataBytes)} /><Fact label="Stockage alloué aux données" value={bytes(d.mongo.physical.allocatedBytes)} /><Fact label="Index" value={bytes(d.mongo.physical.indexBytes)} /></div><small>Indicateurs globaux de la base, non répartissables exactement par entreprise.</small></section>}
      <div className="sup-columns"><Ranking title="Principaux volumes MongoDB" items={d.leaders.mongo} source={d.mongo} onCompany={onCompany} /><Ranking title="Principaux volumes Cloudinary" items={d.leaders.cloud} source={d.cloud} onCompany={onCompany} /></div>
      <p className="sup-note"><Info size={14} aria-hidden="true" /><span>MongoDB : taille logique BSON, pas la RAM ni la part des index. Cloudinary : originaux des namespaces gérés, y compris les fichiers non référencés ; les transformations, sauvegardes Cloudinary, crédits et pièces hors namespaces ne sont pas mesurés. Les résultats datés ne sont pas des quotas facturables.</span></p>
      <div className="resource-filter"><CrmSearch label="Rechercher une entreprise" query={search} onSearch={value => { setSearch(value); setPage(1); }} /><label className="sup-filter">Classer par<select value={sort} onChange={e => { setSort(e.target.value as Sort); setPage(1); }}><option value="mongo">Volume MongoDB</option><option value="cloud">Volume Cloudinary</option><option value="name">Nom</option></select></label></div>
      <div className="sup-list">{d.items.map(company => <CompanyRow key={company.id} company={company} onCompany={onCompany} onFiles={()=>setManagement({mode:"files",company})} onQuotas={()=>setManagement({mode:"quotas",company})} />)}</div>
      {!d.items.length && <p className="saas-card sup-empty">{d.nextRefreshAt ? "Aucune entreprise pour ce résultat." : "Lancez la première mesure pour afficher les entreprises."}</p>}
      <CrmPageNav page={page} total={d.total} limit={d.limit} change={setPage} />
    </>}
  </div>;
}
