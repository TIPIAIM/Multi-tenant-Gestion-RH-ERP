import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Building2, CalendarClock, ChevronRight, LifeBuoy, Plus, RefreshCw, Save, Users, X, Link2 } from "lucide-react";
import { saasGet, dateLabel, licenseLabels } from "../../features/saas/saas-api";
import { crmRoot, crmCreate, crmPatch, crmPost, useCrmAction, stages, sources, relations, activities, dateInput, isDue,
  type Stage, type Source, type Relation, type ActivityKind, type ContactFields, type Relationship, type TenantOption, type CrmActivity, type CrmOverview, type Page } from "../../features/saas/crm-api";
import { CrmBadge, CrmIcon, CrmLoad, CrmNotice, CrmPageNav, CrmSearch } from "./SaasCrmUi";
import SaasSupportPanel from "./SaasSupportPanel";
import type { AlertTarget } from "../../features/saas/saas-alerts-api";
import "./saas-crm.css";

type Followup = "ALL" | "DUE" | "UPCOMING";
type Action = ReturnType<typeof useCrmAction>;
const emptyContact: ContactFields = { companyName: "", contactName: "", email: "", phone: "", source: "DIRECT", nextFollowUpAt: null };
function ContactForm({ value, update }: { value: ContactFields; update: (next: ContactFields) => void }) {
  return <div className="saas-form-grid crm-form"><label>Entreprise<input required maxLength={180} minLength={2} value={value.companyName} onChange={e => update({ ...value, companyName: e.target.value })} /></label>
    <label>Interlocuteur<input maxLength={120} value={value.contactName} onChange={e => update({ ...value, contactName: e.target.value })} /></label>
    <label>E-mail<input type="email" maxLength={180} value={value.email} onChange={e => update({ ...value, email: e.target.value })} /></label>
    <label>Téléphone<input type="tel" maxLength={40} value={value.phone} onChange={e => update({ ...value, phone: e.target.value })} /></label>
    <label>Origine<select value={value.source} onChange={e => update({ ...value, source: e.target.value as Source })}>{Object.entries(sources).map(([k,label]) => <option key={k} value={k}>{label}</option>)}</select></label>
    <label>Prochaine relance<input type="date" value={dateInput(value.nextFollowUpAt)} onChange={e => update({ ...value, nextFollowUpAt: e.target.value || null })} /></label>
  </div>;
}
function TenantPicker({ userKey, chosen, choose }: { userKey: string; chosen: TenantOption | null; choose: (tenant: TenantOption) => void }) {
  const [q, setQ] = useState("");
  const result = useQuery({ queryKey: ["saas", "crm", userKey, "tenant-options", q], queryFn: ({ signal }) => saasGet<TenantOption[]>(crmRoot + "/tenant-options?q=" + encodeURIComponent(q), signal), retry: false });
  return <div className="saas-stack"><CrmSearch label="Rechercher une entreprise inscrite" query={q} onSearch={setQ} />
    <small>Seules les entreprises actives et non encore associées peuvent être sélectionnées.</small>
    <CrmLoad loading={result.isLoading} failed={result.isError} retry={() => void result.refetch()}><div className="crm-picker-list">{result.data?.length ? result.data.map(item => <button type="button" className={"crm-row " + (chosen?.id === item.id ? "is-selected" : "")} key={item.id} disabled={item.linked} aria-pressed={chosen?.id === item.id} onClick={() => choose(item)}><div><strong>{item.name}</strong><small>{item.slug}</small><CrmBadge label={item.linked ? "Déjà associée" : item.awaitingSubscription ? "À souscrire" : licenseLabels[item.status]} /></div><ChevronRight size={15} aria-hidden="true" /></button>) : <p className="saas-muted">Aucune entreprise trouvée. Affinez la recherche.</p>}</div></CrmLoad>
    {chosen && <div className="crm-meta">Sélection : <strong>{chosen.name}</strong></div>}
  </div>;
}
function CreateRelationship({ mode, userKey, action, close, select }: { mode: "prospect" | "client"; userKey: string; action: Action; close: () => void; select: (id: string) => void }) {
  const [contact, setContact] = useState<ContactFields>(emptyContact);
  const [chosen, setChosen] = useState<TenantOption | null>(null);
  async function submit() {
    if (mode === "client" && !chosen) return;
    const input = mode === "client" && chosen ? { ...contact, companyName: chosen.name, email: chosen.contactEmail, phone: chosen.contactPhone, tenantId: chosen.id } : contact;
    if (await action.run(async () => select(await crmCreate(crmRoot + "/relationships", input)), "Dossier commercial créé.")) close();
  }
  return <section className="saas-card saas-stack crm-form">
    <div className="saas-section-heading"><h3>{mode === "prospect" ? "Nouveau prospect" : "Suivre une entreprise inscrite"}</h3><CrmIcon icon={X} label="Fermer le formulaire" onClick={close} /></div>
    {mode === "prospect" ? <form className="saas-stack" onSubmit={async event => { event.preventDefault(); await submit(); }}><ContactForm value={contact} update={setContact} /><div className="saas-actions crm-end"><button type="submit" className="saas-primary" disabled={action.busy}><Save size={15} aria-hidden="true" /> Enregistrer</button></div></form>
      : <><TenantPicker userKey={userKey} chosen={chosen} choose={setChosen} /><small>La création du dossier n'active pas l'abonnement et ne modifie pas les droits de l'entreprise.</small><div className="saas-actions crm-end"><button type="button" className="saas-primary" disabled={action.busy || !chosen} onClick={() => void submit()}><Save size={15} aria-hidden="true" /> Enregistrer</button></div></>}
  </section>;
}
function RelationshipEditor({ data, action }: { data: Relationship; action: Action }) {
  const [contact, setContact] = useState<ContactFields>({ companyName: data.companyName, contactName: data.contactName, phone: data.phone, email: data.email, source: data.source, nextFollowUpAt: dateInput(data.nextFollowUpAt) || null });
  const [stage, setStage] = useState(data.stage); const [relation, setRelation] = useState(data.relation);
  const [reason, setReason] = useState(data.relationReason); const [lostReason, setLostReason] = useState(data.lostReason);
  return <details className="saas-disclosure crm-disclosure" open><summary>Coordonnées et suivi</summary><form className="saas-stack crm-form" onSubmit={async e => {
    e.preventDefault(); await action.run(() => crmPatch(crmRoot + "/relationships/" + data.id, { ...contact, stage, relation, relationReason: reason, lostReason, revision: data.revision }), "Dossier mis à jour.");
  }}>
    <ContactForm value={contact} update={setContact} />
    {data.tenantId ? <label>Relation cliente<select value={relation} onChange={e => setRelation(e.target.value as Relation)}>{Object.entries(relations).map(([k,label]) => <option key={k} value={k}>{label}</option>)}</select></label>
      : <label>Étape commerciale<select value={stage} onChange={e => setStage(e.target.value as Stage)}>{Object.entries(stages).filter(([k]) => k !== "LINKED").map(([k,label]) => <option key={k} value={k}>{label}</option>)}</select></label>}
    {data.tenantId && relation !== "NORMAL" && <label>Motif du suivi<textarea required minLength={3} maxLength={500} rows={2} value={reason} onChange={e => setReason(e.target.value)} /></label>}
    {stage === "LOST" && <label>Motif de classement sans suite<textarea required minLength={3} maxLength={500} rows={2} value={lostReason} onChange={e => setLostReason(e.target.value)} /></label>}
    {relation === "NON_RENEWAL" && <small>Il s'agit d'une intention commerciale. L'accès et la licence ne sont pas résiliés par cette action.</small>}
    <div className="saas-actions crm-end"><button type="submit" className="saas-primary" disabled={action.busy}><Save size={15} aria-hidden="true" /> Enregistrer</button></div>
  </form></details>;
}
function RelationshipDetail({ data, userKey, action }: { data: Relationship; userKey: string; action: Action }) {
  const [linking, setLinking] = useState(false); const [chosen, setChosen] = useState<TenantOption | null>(null);
  const [kind, setKind] = useState<Exclude<ActivityKind, "CREATED" | "UPDATED" | "LINKED">>("CALL"); const [description, setDescription] = useState("");
  const [page, setPage] = useState(1);
  const history = useQuery({ queryKey: ["saas", "crm", userKey, "activities", data.id, page], queryFn: ({signal}) => saasGet<Page<CrmActivity>>(crmRoot + "/relationships/" + data.id + "/activities?page=" + page, signal), retry: false });
  const add = async (event: FormEvent) => {
    event.preventDefault(); if (await action.run(() => crmPost(crmRoot + "/relationships/" + data.id + "/activities", { revision: data.revision, kind, description }), "Activité enregistrée.")) { setDescription(""); setPage(1); }
  };
  return <div className="saas-stack"><div className="crm-detail-title"><div><h3>{data.companyName}</h3><small>{data.contactName || "Interlocuteur non renseigné"}</small></div><CrmBadge label={stages[data.stage]} tone={data.stage === "LINKED" ? "success" : data.stage === "LOST" ? "danger" : "neutral"} /></div>
    {data.nextFollowUpAt && <div className="crm-meta"><CalendarClock size={15} aria-hidden="true" /><span>Relance : {dateLabel(data.nextFollowUpAt)}</span>{isDue(data.nextFollowUpAt) && data.stage !== "LOST" && <CrmBadge label="À traiter" tone="warning" />}</div>}
    {data.tenantId && <div className="crm-linked"><div className="crm-inline"><Building2 size={16} aria-hidden="true" /><strong>{data.linkedTenant?.name ?? "Entreprise associée indisponible"}</strong></div>{data.linkedTenant && <><CrmBadge label={data.linkedTenant.status !== "ACTIVE" ? "Espace " + data.linkedTenant.status.toLowerCase() : data.linkedTenant.awaitingSubscription ? "À souscrire" : licenseLabels[data.linkedTenant.licenseStatus]} /><small>{data.linkedTenant.planName || "Sans offre contractuelle"}{data.linkedTenant.endsAt && !data.linkedTenant.awaitingSubscription ? " · Échéance " + dateLabel(data.linkedTenant.endsAt) : ""}</small></>}</div>}
    <RelationshipEditor key={data.id + ":" + data.revision} data={data} action={action} />
    {!data.tenantId && data.stage !== "LOST" && <div className="saas-card saas-stack"><div className="saas-section-heading"><h4>Association à un espace inscrit</h4><button type="button" className="saas-secondary" onClick={() => { setLinking(v => !v); setChosen(null); }}><Link2 size={15} aria-hidden="true" /> {linking ? "Annuler" : "Associer"}</button></div>
      {linking && <><TenantPicker userKey={userKey} chosen={chosen} choose={setChosen} /><small>Le lien est permanent. Une entreprise associée n'est considérée comme abonnée que selon sa licence réelle.</small><button type="button" className="saas-primary" disabled={!chosen || action.busy} onClick={async () => { if (chosen && await action.run(() => crmPost(crmRoot + "/relationships/" + data.id + "/link", { revision: data.revision, tenantId: chosen.id }), "Entreprise associée.")) { setLinking(false); setChosen(null); } }}>Confirmer l'association</button></>}
    </div>}
    <section className="saas-stack"><h4>Historique commercial</h4><form className="crm-form saas-stack" onSubmit={add}><label>Type d'activité<select value={kind} onChange={e => setKind(e.target.value as typeof kind)}>{Object.entries(activities).filter(([k]) => !["CREATED", "UPDATED", "LINKED"].includes(k)).map(([k,label]) => <option key={k} value={k}>{label}</option>)}</select></label>
      <label>Compte rendu interne<textarea required minLength={3} maxLength={1500} rows={3} placeholder="Objet, résultat et décision prise…" value={description} onChange={e => setDescription(e.target.value)} /></label>
      <div className="saas-actions crm-end"><button className="saas-secondary" type="submit" disabled={action.busy}><Plus size={15} aria-hidden="true" /> Ajouter l'activité</button></div>
    </form><CrmLoad loading={history.isLoading} failed={history.isError} retry={() => void history.refetch()}>{history.data?.items.length ? <div className="crm-timeline">{history.data.items.map(row => <article key={row.id}><div className="saas-section-heading"><strong>{activities[row.kind]}</strong><small>{dateLabel(row.createdAt)}</small></div><p className="crm-prewrap">{row.description}</p></article>)}</div> : <p className="saas-muted">Aucune activité.</p>}{history.data && <CrmPageNav page={page} limit={history.data.limit} total={history.data.total} change={setPage} />}</CrmLoad></section>
  </div>;
}
export default function SaasCrmPanel({ userKey, initialTarget }: { userKey: string; initialTarget?: AlertTarget | null }) {
  const [tab, setTab] = useState<"relationships" | "support">(initialTarget?.area === "support" ? "support" : "relationships");
  const [stage, setStage] = useState<"ALL" | Stage>("ALL"); const [followup, setFollowup] = useState<Followup>("ALL");
  const [q, setQ] = useState(""); const [page, setPage] = useState(1); const [selected, setSelected] = useState<string | null>(initialTarget?.area === "relationships" ? initialTarget.id : null);
  const [creating, setCreating] = useState<"prospect" | "client" | null>(null); const action = useCrmAction();
  const overview = useQuery({ queryKey: ["saas", "crm", userKey, "overview"], queryFn: ({ signal }) => saasGet<CrmOverview>(crmRoot + "/overview", signal), retry: false, refetchInterval: 60_000, refetchIntervalInBackground: false });
  const list = useQuery({ queryKey: ["saas", "crm", userKey, "relationships", stage, followup, q, page], queryFn: ({ signal }) => saasGet<Page<Relationship>>(crmRoot + "/relationships?stage=" + stage + "&followup=" + followup + "&page=" + page + "&q=" + encodeURIComponent(q), signal), enabled: tab === "relationships", retry: false });
  const detail = useQuery({ queryKey: ["saas", "crm", userKey, "relationship", selected], queryFn: ({ signal }) => saasGet<Relationship>(crmRoot + "/relationships/" + selected, signal), enabled: tab === "relationships" && !!selected, retry: false, refetchOnWindowFocus: false });
  const data = overview.data;
  function filterStage(value: "ALL" | Stage) { setStage(value); setFollowup("ALL"); setPage(1); setSelected(null); setTab("relationships"); }
  function filterFollowup(value: Followup) { setFollowup(value); setStage("ALL"); setPage(1); setSelected(null); setTab("relationships"); }
  return <section className="saas-stack crm-module" aria-label="Relation client SaaS">
    <div className="saas-card saas-section-heading"><div><h2>Relation client</h2><small>Prospection, fidélisation et assistance</small></div><div className="saas-actions"><CrmIcon icon={RefreshCw} label="Actualiser le CRM" onClick={() => { void overview.refetch(); if (tab === "relationships") { void list.refetch(); if (selected) void detail.refetch(); } }} /></div></div>
    <CrmLoad loading={overview.isLoading} failed={overview.isError} retry={() => void overview.refetch()}>{data && <>
      <div className="crm-kpis"><button className="saas-card crm-kpi" type="button" onClick={() => filterFollowup("DUE")}><span>Relances à traiter</span><strong>{data.due}</strong><small>{data.upcoming} dans les 7 jours suivants</small></button>
        <button className="saas-card crm-kpi" type="button" onClick={() => filterStage("LINKED")}><span>Entreprises suivies</span><strong>{data.stages.LINKED ?? 0}</strong><small>{data.linkedPaying} licences payantes actives · {data.atRisk} à risque · {data.nonRenewal} non-renouvellements envisagés</small></button>
        <button className="saas-card crm-kpi" type="button" onClick={() => { setTab("support"); setSelected(null); }}><span>Tickets ouverts</span><strong>{data.openTickets}</strong><small>{data.resolvedTickets} résolus</small></button>
        <div className="saas-card crm-kpi"><span>Satisfaction</span><strong>{data.satisfaction === null ? "—" : data.satisfaction.toLocaleString("fr-FR") + " / 5"}</strong><small>{data.rated} évaluation(s) client</small></div>
      </div>
      <section className="saas-card crm-retention"><div><small>Entreprises ayant payé au moins deux fois</small><strong>{data.repeatPaying} / {data.historicalPaying}</strong></div><div><small>Licences payantes à renouveler sous 30 j</small><strong>{data.renewals}</strong></div><small>Indicateurs historiques ; ils ne constituent pas un taux de résiliation.</small></section>
      <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Pipeline commercial</h3><CrmBadge label="Filtrer par étape" /></div><div className="crm-pipeline">{Object.entries(stages).map(([k,label]) => <button key={k} type="button" className={"crm-stage " + (stage === k && tab === "relationships" ? "is-selected" : "")} aria-pressed={stage === k && tab === "relationships"} onClick={() => filterStage(k as Stage)}><span>{label}</span><strong>{data.stages[k as Stage] ?? 0}</strong></button>)}</div></section>
    </>}</CrmLoad>
    <nav className="saas-tabs crm-tabs" aria-label="Sections CRM"><button type="button" className={tab === "relationships" ? "active" : ""} aria-pressed={tab === "relationships"} onClick={() => setTab("relationships")}><Users size={16} aria-hidden="true" /> Prospects et clients</button><button type="button" className={tab === "support" ? "active" : ""} aria-pressed={tab === "support"} onClick={() => setTab("support")}><LifeBuoy size={16} aria-hidden="true" /> Assistance</button></nav>
    {tab === "support" ? <SaasSupportPanel userKey={userKey} owner initialSelected={initialTarget?.area === "support" ? initialTarget.id : undefined} /> : <>
      <CrmNotice notice={action.notice} clear={() => action.setNotice(null)} />
      <div className="saas-card saas-section-heading"><h3>Dossiers commerciaux</h3><div className="saas-actions"><button className="saas-primary" type="button" onClick={() => { setCreating("prospect"); setSelected(null); }}><Plus size={15} aria-hidden="true" /> Prospect</button><button className="saas-secondary" type="button" onClick={() => { setCreating("client"); setSelected(null); }}><Building2 size={15} aria-hidden="true" /> Entreprise</button></div></div>
      {creating && <CreateRelationship key={creating} mode={creating} userKey={userKey} action={action} close={() => setCreating(null)} select={id => { setSelected(id); setPage(1); setStage("ALL"); setFollowup("ALL"); setQ(""); }} />}
      <div className={"crm-split" + (selected ? " has-selection" : "")}><section className="saas-card crm-index saas-stack">
        <div className="saas-section-heading"><h3>Répertoire</h3><small>{list.data?.total ?? 0}</small></div>
        <CrmSearch label="Entreprise ou interlocuteur" query={q} onSearch={value => { setQ(value); setPage(1); setSelected(null); }} />
        <div className="crm-form crm-filters"><label>Étape<select value={stage} onChange={e => filterStage(e.target.value as typeof stage)}><option value="ALL">Toutes les étapes</option>{Object.entries(stages).map(([k,label]) => <option key={k} value={k}>{label}</option>)}</select></label>
          <label>Relance<select value={followup} onChange={e => { setFollowup(e.target.value as Followup); setPage(1); setSelected(null); }}><option value="ALL">Toutes</option><option value="DUE">À traiter</option><option value="UPCOMING">À venir sous 7 j</option></select></label></div>
        <CrmLoad loading={list.isLoading} failed={list.isError} retry={() => void list.refetch()}>{list.data?.items.length ? <div className="crm-list">{list.data.items.map(row => <button key={row.id} type="button" className={"crm-row " + (selected === row.id ? "is-selected" : "")} aria-pressed={selected === row.id} onClick={() => { setSelected(row.id); setCreating(null); }}><div><strong>{row.companyName}</strong><small>{row.contactName || row.phone || row.email || "Contact non renseigné"}</small><div className="crm-row-meta"><CrmBadge label={stages[row.stage]} tone={row.stage === "LINKED" ? "success" : "neutral"} />{row.relation !== "NORMAL" && <CrmBadge label={relations[row.relation]} tone="warning" />}{row.stage !== "LOST" && isDue(row.nextFollowUpAt) && <CrmBadge label="Relance due" tone="warning" />}</div></div><ChevronRight size={15} aria-hidden="true" /></button>)}</div> : <p className="saas-muted">Aucun dossier pour ces critères.</p>}
        {list.data && <CrmPageNav page={page} total={list.data.total} limit={list.data.limit} change={setPage} />}</CrmLoad>
      </section><section className="saas-card crm-detail saas-stack">{selected ? <><div className="saas-section-heading"><CrmIcon icon={ArrowLeft} label="Retour aux dossiers" onClick={() => setSelected(null)} /><small>Fiche commerciale</small></div><CrmLoad loading={detail.isLoading} failed={detail.isError} retry={() => void detail.refetch()}>{detail.data && <RelationshipDetail key={detail.data.id} data={detail.data} userKey={userKey} action={action} />}</CrmLoad></> : <p className="saas-muted">Sélectionnez un dossier commercial.</p>}</section></div>
    </>}
  </section>;
}
