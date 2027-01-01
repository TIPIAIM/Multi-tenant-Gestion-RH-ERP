import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Building2, Cloud, Database, Gauge, RefreshCw, Save, Settings2, TrendingUp, Wallet, X, type LucideIcon } from "lucide-react";
import { saasGet, saasPatch, money } from "../../features/saas/saas-api";
import { CrmBadge, CrmIcon, CrmLoad, CrmNotice, CrmPageNav, CrmSearch } from "./SaasCrmUi";
import "./saas-profitability.css";

type Parameters = { revision: number; hostingGnf: number | null; mongoGnf: number | null; cloudGnf: number | null; mongoCapacityMiB: number | null; cloudCapacityMiB: number | null; mongoGrowthBps: number | null; cloudGrowthBps: number | null };
type Scenario = { state: string; asOf: string | null; fresh: boolean; totalBytes: number | null; capacityMiB: number | null; growthBps: number | null; projections: {month: number; bytes: number | null}[]; saturationMonth: number | null };
type Row = { id: string; name: string; status: string; planName: string; licenseKind: string | null; activePaid: boolean; mrrGnf: number | null; cashHtGnf: number; unallocatedCount: number;
  hostingGnf: number | null; mongoCostGnf: number | null; cloudCostGnf: number | null; costGnf: number | null; marginGnf: number | null; marginRate: number | null;
  mongoBytes: number | null; cloudBytes: number | null; mongoPercent: number | null; cloudPercent: number | null; quotaReview: boolean };
type Dashboard = { asOf: string; settings: Parameters; summary: { companies: number; vip: number; mrrGnf: number | null; configuredCostGnf: number | null; allocatedCostGnf: number | null; balanceGnf: number | null;
  cashHtGnf: number; unallocatedCount: number; lossCount: number; quotaCount: number; incompleteCount: number; unallocated: { hostingGnf: number | null; mongoGnf: number | null; cloudGnf: number | null } };
  capacity: { mongo: Scenario; cloud: Scenario }; items: Row[]; total: number; page: number; limit: number };
type Notice = { error: boolean; text: string } | null;
type Field = Exclude<keyof Parameters, "revision">;
const route = "/platform/supervision/profitability";
const key = ["saas-supervision", "profitability"];
const mib = 1024 ** 2;
const nf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const cost = (n: number | null) => n === null ? "—" : money(n);
const volume = (n: number | null) => n === null ? "—" : n >= 1024 ** 3 ? `${nf.format(n / 1024 ** 3)} Gio` : n >= mib ? `${nf.format(n / mib)} Mio` : n >= 1024 ? `${nf.format(n / 1024)} Kio` : `${nf.format(n)} o`;
const pct = (n: number | null) => n === null ? "—" : `${nf.format(n)} %`;
const time = (s: string | null) => s ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Conakry" }).format(new Date(s)) : "Non mesuré";
const labels: { field: Field; label: string; max: number; step: number; min: number; factor: number }[] = [
  { field: "hostingGnf", label: "Render / hébergement (GNF HT/mois)", max: 42_480_000_000, min: 0, step: 1, factor: 1 },
  { field: "mongoGnf", label: "MongoDB Atlas (GNF HT/mois)", max: 42_480_000_000, min: 0, step: 1, factor: 1 },
  { field: "cloudGnf", label: "Cloudinary (GNF HT/mois)", max: 42_480_000_000, min: 0, step: 1, factor: 1 },
  { field: "mongoCapacityMiB", label: "Capacité de suivi MongoDB (Mio)", max: 1_048_576, min: 1, step: 1, factor: 1 },
  { field: "cloudCapacityMiB", label: "Capacité de suivi Cloudinary (Mio)", max: 1_048_576, min: 1, step: 1, factor: 1 },
  { field: "mongoGrowthBps", label: "Croissance MongoDB (%/mois)", max: 100, min: 0, step: 0.01, factor: 100 },
  { field: "cloudGrowthBps", label: "Croissance Cloudinary (%/mois)", max: 100, min: 0, step: 0.01, factor: 100 },
];
function SettingsForm({ settings, close, userKey }: { settings: Parameters; close: () => void; userKey: string }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState(() => Object.fromEntries(labels.map(f => [f.field, settings[f.field] === null ? "" : String(settings[f.field]! / f.factor)])) as Record<Field, string>);
  const [notice, setNotice] = useState<Notice>(null);
  const mutation = useMutation({ mutationFn: (input: Parameters) => saasPatch(`${route}/settings`, input),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: [...key, userKey] }); close(); },
    onError: error => setNotice({ error: true, text: (error as {response?: {data?: {error?: {message?: string}}}}).response?.data?.error?.message ?? "Impossible d’enregistrer les paramètres." }) });
  const valid = labels.every(f => draft[f.field] === "" || (Number.isFinite(Number(draft[f.field])) && Number(draft[f.field]) >= f.min && Number(draft[f.field]) <= f.max && /^\d+(?:\.\d{1,2})?$/.test(draft[f.field]) && (f.factor !== 1 || Number.isInteger(Number(draft[f.field])))));
  function save(event: FormEvent) {
    event.preventDefault(); if (!valid || mutation.isPending) return;
    const fields = Object.fromEntries(labels.map(f => [f.field, draft[f.field] === "" ? null : Math.round(Number(draft[f.field]) * f.factor)])) as Omit<Parameters, "revision">;
    mutation.mutate({ ...fields, revision: settings.revision });
  }
  return <form className="saas-card profit-form sup-stack" onSubmit={save}><div className="sup-toolbar"><h3>Hypothèses de coûts et de capacité</h3><CrmIcon icon={X} label="Fermer les paramètres" disabled={mutation.isPending} onClick={close}/></div>
    <p className="sup-note">Budget mensuel HT à saisir d'après vos offres fournisseur. Saisissez 0 pour une offre gratuite ; laissez vide si le coût est inconnu. Les taux de croissance sont facultatifs.</p>
    <CrmNotice notice={notice} clear={() => setNotice(null)}/><div className="profit-fields">{labels.map(f => <label key={f.field}>{f.label}<input type="number" inputMode={f.factor === 100 ? "decimal" : "numeric"} min={f.min} max={f.max} step={f.step} placeholder="Non renseigné" value={draft[f.field]} disabled={mutation.isPending} onChange={e => setDraft(prev => ({ ...prev, [f.field]: e.target.value }))}/></label>)}</div>
    <small>La capacité est un plafond de pilotage logique, pas la capacité physique ou les crédits facturés. Aucune modification de votre abonnement fournisseur ni des tarifs clients.</small><div className="profit-actions"><button className="saas-secondary" type="button" disabled={mutation.isPending} onClick={close}>Annuler</button><button className="saas-primary" disabled={!valid || mutation.isPending} type="submit"><Save size={14}/>{mutation.isPending ? "Enregistrement…" : "Enregistrer"}</button></div>
  </form>;
}
function Metric({ icon: Icon, title, value, hint, negative }: { icon: LucideIcon; title: string; value: string; hint?: string; negative?: boolean }) {
  return <div className="saas-card sup-metric"><span><Icon size={15} aria-hidden="true"/>{title}</span><strong className={negative ? "profit-negative" : undefined}>{value}</strong>{hint && <small>{hint}</small>}</div>;
}
function Forecast({ icon: Icon, label, data }: { icon: LucideIcon; label: string; data: Scenario }) {
  const maximum = data.capacityMiB === null ? null : data.capacityMiB * mib;
  const rows = [{ month: 0, bytes: data.totalBytes }, ...data.projections];
  const scale = Math.max(1, maximum ?? 0, ...rows.map(row => row.bytes ?? 0));
  const message = !data.fresh ? "Relevé indisponible ou ancien" : data.saturationMonth === 0 ? "Capacité atteinte" : data.capacityMiB === null || data.growthBps === null ? "Scénario à configurer" : data.saturationMonth !== null ? `Capacité atteinte à M+${data.saturationMonth}` : "Pas de dépassement simulé à 12 mois";
  return <section className="saas-card profit-forecast sup-stack"><div className="sup-toolbar"><h3><Icon size={15}/>{label}</h3><CrmBadge label={message} tone={!data.fresh ? "neutral" : data.saturationMonth !== null ? "warning" : "neutral"}/></div><small>Relevé : {time(data.asOf)} · Capacité : {volume(maximum)} · Croissance : {data.growthBps === null ? "—" : pct(data.growthBps / 100)}/mois</small>
    <div className="profit-bars" aria-label={`Scénario ${label}`}>{rows.map(row => <div className="profit-bar-row" key={row.month}><span>{row.month === 0 ? "Relevé" : `M+${row.month}`}</span><div className="profit-bar" title={`${volume(row.bytes)}${maximum ? ` / ${volume(maximum)}` : ""}`}><div style={{width: `${row.bytes === null ? 0 : Math.min(100, row.bytes / scale * 100)}%`}} className={maximum !== null && row.bytes !== null && row.bytes >= maximum ? "profit-over" : ""}/>{maximum !== null && <i style={{left: `${Math.min(99.5, maximum / scale * 100)}%`}}/>}</div><strong>{volume(row.bytes)}</strong></div>)}</div>
  </section>;
}
function Fact({ label, value, negative = false }: {label: string; value: string; negative?: boolean}) { return <div className="sup-fact"><span>{label}</span><strong className={negative ? "profit-negative" : undefined}>{value}</strong></div>; }
export default function SaasProfitabilityPanel({ userKey, onCompany, onQuota, onStorage }: { userKey: string; onCompany: (id: string) => void; onQuota: (id: string) => void; onStorage: () => void }) {
  const [page, setPage] = useState(1), [q, setQ] = useState(""), [sort, setSort] = useState("cost"), [filter, setFilter] = useState("ALL"), [editing, setEditing] = useState(false);
  const query = useQuery({ queryKey: [...key, userKey, page, q, sort, filter], queryFn: ({signal}) => saasGet<Dashboard>(`${route}?${new URLSearchParams({page: String(page), q, sort, filter})}`, signal), staleTime: 30_000, retry: false, refetchOnMount: "always", refetchOnWindowFocus: false });
  const d = query.data, s = d?.summary;
  const month = d ? new Intl.DateTimeFormat("fr-FR", {month: "long", year: "numeric", timeZone: "UTC"}).format(new Date(d.asOf)) : "";
  return <section className="profitability sup-stack"><div className="sup-toolbar"><div><h3>Rentabilité technique</h3><small>{d ? `Situation au ${time(d.asOf)}` : "Pilotage des coûts mensuels"}</small></div><div className="sup-actions"><CrmIcon icon={Database} label="Ouvrir les mesures de stockage" onClick={onStorage}/><CrmIcon icon={RefreshCw} label="Actualiser les indicateurs" disabled={query.isFetching} onClick={() => void query.refetch()}/><CrmIcon icon={Settings2} label="Configurer les hypothèses" disabled={!d || editing} onClick={() => setEditing(true)}/></div></div>
  <CrmLoad loading={query.isPending} failed={query.isError} retry={() => void query.refetch()}>{d && s && <>
    {editing && <SettingsForm key={d.settings.revision} userKey={userKey} settings={d.settings} close={() => setEditing(false)}/>}
    {!editing && d.settings.revision === 0 && <div className="saas-card sup-toolbar"><span>Renseignez vos coûts réels ou prévisionnels pour calculer les marges.</span><button className="saas-secondary" type="button" onClick={() => setEditing(true)}><Settings2 size={14}/>Configurer</button></div>}
    <div className="sup-metrics profit-metrics"><Metric icon={Wallet} title="Encaissements HT du mois" value={cost(s.cashHtGnf)} hint={`${month}${s.unallocatedCount ? ` · ${s.unallocatedCount} HT inconnus` : " · confirmés"}`}/><Metric icon={TrendingUp} title="Revenu mensuel normalisé" value={cost(s.mrrGnf)} hint="Contrats payés en cours, hors TVA"/><Metric icon={Gauge} title="Budget technique mensuel" value={cost(s.configuredCostGnf)} hint="Paramètres fournisseur"/><Metric icon={Wallet} title="Solde technique estimé" value={cost(s.balanceGnf)} hint="Revenu normalisé − budget technique" negative={s.balanceGnf !== null && s.balanceGnf < 0}/></div>
    <div className="profit-signals"><button type="button" className="saas-card" onClick={() => {setFilter("LOSS");setPage(1);}} aria-pressed={filter === "LOSS"}><AlertTriangle size={15}/><strong>{s.lossCount}</strong> En déficit technique</button><button type="button" className="saas-card" onClick={() => {setFilter("QUOTA");setPage(1);}} aria-pressed={filter === "QUOTA"}><Gauge size={15}/><strong>{s.quotaCount}</strong> Quotas à revoir</button><button type="button" className="saas-card" onClick={() => {setFilter("VIP");setPage(1);}} aria-pressed={filter === "VIP"}><Building2 size={15}/><strong>{s.vip}</strong> VIP</button><button type="button" className="saas-card" onClick={() => {setFilter("INCOMPLETE");setPage(1);}} aria-pressed={filter === "INCOMPLETE"}><AlertTriangle size={15}/><strong>{s.incompleteCount}</strong> Calculs incomplets</button></div>
    <div className="sup-columns"><Forecast icon={Database} label="MongoDB" data={d.capacity.mongo}/><Forecast icon={Cloud} label="Cloudinary" data={d.capacity.cloud}/></div>
    <p className="sup-note">Projection à croissance mensuelle constante, pas une prévision garantie. Les volumes sont les mesures logiques du dernier relevé complet ; Cloudinary ne comprend pas les crédits de transformation et de bande passante.</p>
    <section className="saas-card sup-stack"><div className="sup-toolbar"><h3>Répartition du budget technique</h3><small title="Les volumes internes, non attribués et les arrondis restent hors affectation.">Coûts estimés</small></div><div className="profit-fields"><Fact label="Total affecté aux clients" value={cost(s.allocatedCostGnf)}/><Fact label="Hébergement non affecté" value={cost(s.unallocated.hostingGnf)}/><Fact label="MongoDB non affecté sur relevé" value={cost(s.unallocated.mongoGnf)}/><Fact label="Cloudinary non affecté sur relevé" value={cost(s.unallocated.cloudGnf)}/></div><small>Hébergement réparti à parts égales entre les entreprises clientes ; stockage réparti au prorata du volume global mesuré, y compris les espaces internes et non attribués. Ces estimations n'écrivent aucune charge dans le journal financier.</small></section>
    <div className="sup-toolbar"><h3>Entreprises · {s.companies}</h3><small>HT / mois, sauf encaissements</small></div><div className="profit-filters"><CrmSearch label="Rechercher une entreprise ou une offre" query={q} onSearch={value => {setQ(value);setPage(1);}}/><label className="sup-filter">Trier<select value={sort} onChange={e => {setSort(e.target.value);setPage(1);}}><option value="cost">Coût décroissant</option><option value="margin">Marge croissante</option><option value="mongo">Volume MongoDB</option><option value="cloud">Volume Cloudinary</option><option value="mrr">Revenu décroissant</option><option value="name">Nom</option></select></label><label className="sup-filter">Filtrer<select value={filter} onChange={e => {setFilter(e.target.value);setPage(1);}}><option value="ALL">Toutes</option><option value="LOSS">Déficit technique</option><option value="QUOTA">Quotas à revoir</option><option value="VIP">VIP</option><option value="INCOMPLETE">Calcul incomplet</option></select></label></div>
    {!d.items.length && <p className="saas-card sup-empty">Aucune entreprise correspondant aux critères.</p>}
    <div className="sup-list">{d.items.map(row => <article className="saas-card sup-row" key={row.id}><div className="sup-toolbar"><button className="sup-company" type="button" title="Ouvrir la fiche entreprise" onClick={() => onCompany(row.id)}><Building2 size={15}/>{row.name}</button><div className="sup-actions">{row.licenseKind === "VIP" && <CrmBadge label="VIP" tone="success"/>}{row.quotaReview && <CrmBadge label="Quota à revoir" tone="warning"/>}<CrmBadge label={row.marginGnf === null ? "Incomplet" : row.marginGnf < 0 ? "Déficit" : "Solde positif ou nul"} tone={row.marginGnf === null ? "neutral" : row.marginGnf < 0 ? "danger" : "success"}/><CrmIcon icon={Gauge} label="Examiner les quotas de cette entreprise" onClick={() => onQuota(row.id)}/></div></div><small>{row.planName}{row.status !== "ACTIVE" ? ` · ${row.status === "SUSPENDED" ? "Suspendue" : "Archivée"}` : ""}</small><div className="sup-row-grid"><Fact label="Encaissements du mois" value={`${cost(row.cashHtGnf)}${row.unallocatedCount ? " (HT partiel)" : ""}`}/><Fact label="Revenu normalisé" value={cost(row.mrrGnf)}/><Fact label="Coût technique" value={cost(row.costGnf)}/><Fact label="Solde technique" value={cost(row.marginGnf)} negative={row.marginGnf !== null && row.marginGnf < 0}/><Fact label="Taux de marge" value={pct(row.marginRate)}/><Fact label="Hébergement" value={cost(row.hostingGnf)}/><Fact label={`MongoDB${!d.capacity.mongo.fresh ? " (ancien/non mesuré)" : ""}`} value={`${volume(row.mongoBytes)} · ${cost(row.mongoCostGnf)}${row.mongoPercent !== null ? ` · ${pct(row.mongoPercent)}` : ""}`}/><Fact label={`Cloudinary${!d.capacity.cloud.fresh ? " (ancien/non mesuré)" : ""}`} value={`${volume(row.cloudBytes)} · ${cost(row.cloudCostGnf)}${row.cloudPercent !== null ? ` · ${pct(row.cloudPercent)}` : ""}`}/></div></article>)}</div><CrmPageNav page={page} total={d.total} limit={d.limit} change={setPage}/>
    <small>Le solde technique n'est pas le résultat comptable : il exclut notamment les coûts de personnel, de support et autres charges. Les encaissements HT du mois sont distincts du revenu mensuel estimé. Un VIP peut consommer des ressources sans revenu récurrent. Aucun supplément n'est facturé automatiquement.</small>
  </>}</CrmLoad></section>;
}
