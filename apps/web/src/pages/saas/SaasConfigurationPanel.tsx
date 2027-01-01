import { useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, FlaskConical, FileText, History, Palette, Receipt, RefreshCw, Save, ChevronRight, CheckCircle2, ShieldCheck, Settings2 } from "lucide-react";
import { saasGet, saasPatch, dateLabel, type PublicPlatform, type TermsPublication } from "../../features/saas/saas-api";
import { useAuth } from "../../features/auth/auth.context";
import { CrmIcon, CrmLoad, CrmNotice, CrmPageNav } from "./SaasCrmUi";
import "./saas-crm.css";
import "./saas-configuration.css";

type Brand = { displayName: string; mark: string; welcomeMessage: string; supportContact: string };
type Billing = { issuer: string; taxId: string; address: string; paymentInstructions: string };
type AlertSettings = { earlyRenewal: boolean; upcomingFollowup: boolean };
type Pilots = { supportImagePreview: boolean };
type Config = { revision: number; brand: Brand; billing: Billing; alerts: AlertSettings; pilots: Pilots; terms: TermsPublication | null };
type Section = "brand" | "billing" | "alerts" | "pilots" | "terms" | "history";
type EditSection = Exclude<Section, "history">;
const ROOT = "/platform/configuration";
const sections = [
  { id: "brand", title: "Identité", icon: Palette },
  { id: "billing", title: "Facturation", icon: Receipt },
  { id: "alerts", title: "Notifications", icon: Bell },
  { id: "terms", title: "Conditions d’utilisation", icon: FileText },
  { id: "pilots", title: "Fonctions optionnelles", icon: FlaskConical },
  { id: "history", title: "Historique", icon: History },
] as const;
type Update = { section: "brand"; values: Brand } | { section: "billing"; values: Billing; confirmPublicPaymentInstructions: true } |
  { section: "alerts"; values: AlertSettings } | { section: "pilots"; values: Pilots } | { section: "terms"; values: Pick<TermsPublication, "title" | "body">; confirmPublication: true };
type Save = (input: Update) => Promise<void>;
function SaveRow({ busy, disabled, label = "Enregistrer" }: { busy: boolean; disabled?: boolean; label?: string }) {
  return <div className="saas-actions crm-end"><button type="submit" className="saas-primary" disabled={busy || disabled}><Save size={15} aria-hidden="true" />{busy ? "Enregistrement…" : label}</button></div>;
}
function Toggle({ checked, change, title, detail, disabled }: { checked: boolean; change: (value: boolean) => void; title: string; detail?: string; disabled?: boolean }) {
  return <label className="configuration-toggle"><span><strong>{title}</strong>{detail && <small>{detail}</small>}</span><input type="checkbox" role="switch" checked={checked} onChange={e => change(e.target.checked)} disabled={disabled} /></label>;
}
function BrandPreview({ name, mark, message }: { name: string; mark: string; message?: string }) {
  return <div className="configuration-brand-preview"><span className="configuration-mark" aria-hidden="true">{mark}</span><div><strong>{name}</strong>{message && <p>{message}</p>}</div></div>;
}
function BrandForm({ initial, busy, save }: { initial: Brand; busy: boolean; save: Save }) {
  const [values, setValues] = useState(initial);
  const edit = (key: keyof Brand, value: string) => setValues(old => ({ ...old, [key]: value }));
  return <form className="saas-card saas-stack crm-form" onSubmit={e => { e.preventDefault(); void save({ section: "brand", values }); }}>
    <h3>Identité de la plateforme</h3><BrandPreview name={values.displayName || "RH Plateforme"} mark={values.mark || "RH"} message={values.welcomeMessage} />
    <div className="saas-form-grid"><label>Nom public<input required minLength={2} maxLength={100} value={values.displayName} onChange={e => edit("displayName", e.target.value)} /></label>
      <label>Monogramme<input required minLength={2} maxLength={4} value={values.mark} pattern="[\p{L}\p{N}]{2,4}" onChange={e => edit("mark", e.target.value.toUpperCase())} /></label></div>
    <label>Message d’accueil dans l’abonnement<textarea rows={2} maxLength={300} value={values.welcomeMessage} onChange={e => edit("welcomeMessage", e.target.value)} /></label>
    <label>Contact commercial et assistance<input maxLength={200} value={values.supportContact} onChange={e => edit("supportContact", e.target.value)} placeholder="Téléphone ou adresse de contact" /></label>
    <small>Ces informations sont visibles par les entreprises clientes. Les logos et couleurs propres à chaque entreprise sont conservés.</small>
    <SaveRow busy={busy} disabled={JSON.stringify(values) === JSON.stringify(initial)} />
  </form>;
}
function BillingForm({ initial, busy, save, onOffers }: { initial: Billing; busy: boolean; save: Save; onOffers: () => void }) {
  const [values, setValues] = useState(initial), [confirmed, setConfirmed] = useState(false);
  const edit = (key: keyof Billing, value: string) => { setConfirmed(false); setValues(old => ({ ...old, [key]: value })); };
  return <form className="saas-card saas-stack crm-form" onSubmit={e => { e.preventDefault(); if (confirmed) void save({ section: "billing", values, confirmPublicPaymentInstructions: true }); }}>
    <div className="saas-section-heading"><h3>Émetteur et règlement</h3><span className="saas-badge">TVA 18 %</span></div>
    <div className="saas-form-grid"><label>Nom de l’émetteur<input required minLength={2} maxLength={180} value={values.issuer} onChange={e => edit("issuer", e.target.value)} /></label>
      <label>NIF<input maxLength={80} value={values.taxId} onChange={e => edit("taxId", e.target.value)} /></label></div>
    <label>Adresse de l’émetteur<textarea rows={2} maxLength={300} value={values.address} onChange={e => edit("address", e.target.value)} /></label>
    <label>Instructions de règlement complémentaires<textarea rows={4} maxLength={1200} value={values.paymentInstructions} onChange={e => edit("paymentInstructions", e.target.value)} /></label>
    <small>Vérifiez les coordonnées de règlement avant publication. Le bénéficiaire et le raccourci Orange Money restent définis dans Render ; aucun code secret ne doit être saisi ici. Les documents historiques ne sont pas modifiés.</small>
    <Toggle checked={confirmed} change={setConfirmed} title="Je confirme l’exactitude des informations publiques et des instructions." disabled={busy} />
    <div className="configuration-actions"><button type="button" className="saas-secondary" onClick={onOffers}><Receipt size={15} aria-hidden="true" /> Offres et rabais <ChevronRight size={14} aria-hidden="true" /></button><SaveRow busy={busy} disabled={!confirmed || JSON.stringify(values) === JSON.stringify(initial)} /></div>
  </form>;
}
function AlertsForm({ initial, busy, save }: { initial: AlertSettings; busy: boolean; save: Save }) {
  const [values, setValues] = useState(initial);
  return <form className="saas-card saas-stack crm-form" onSubmit={e => { e.preventDefault(); void save({ section: "alerts", values }); }}>
    <h3>Rappels commerciaux facultatifs</h3>
    <Toggle checked={values.earlyRenewal} change={earlyRenewal => setValues(old => ({ ...old, earlyRenewal }))} title="Renouvellements à 30 jours" detail="Masquer uniquement les rappels anticipés, sans supprimer les urgences." disabled={busy} />
    <Toggle checked={values.upcomingFollowup} change={upcomingFollowup => setValues(old => ({ ...old, upcomingFollowup }))} title="Relances commerciales à venir" detail="Les relances échues restent visibles." disabled={busy} />
    <div className="configuration-protected"><ShieldCheck size={17} aria-hidden="true" /><small>Les paiements à vérifier, les échéances urgentes, les tickets, les alertes de sécurité et les risques restent actifs.</small></div>
    <SaveRow busy={busy} disabled={JSON.stringify(values) === JSON.stringify(initial)} />
  </form>;
}
function PilotsForm({ initial, busy, save }: { initial: Pilots; busy: boolean; save: Save }) {
  const [values, setValues] = useState(initial);
  return <form className="saas-card saas-stack crm-form" onSubmit={e => { e.preventDefault(); void save({ section: "pilots", values }); }}>
    <h3>Contrôle des fonctions optionnelles</h3>
    <Toggle checked={values.supportImagePreview} change={supportImagePreview => setValues({ supportImagePreview })} title="Aperçu des images dans les tickets" detail="Le téléchargement sécurisé des documents reste disponible." disabled={busy} />
    <small>Les autorisations des modules et la sécurité des comptes restent gérées dans leurs espaces dédiés.</small>
    <SaveRow busy={busy} disabled={values.supportImagePreview === initial.supportImagePreview} />
  </form>;
}
function TermsForm({ initial, busy, save }: { initial: Config["terms"]; busy: boolean; save: Save }) {
  const [values, setValues] = useState({ title: initial?.title ?? "Conditions générales d’utilisation", body: initial?.body ?? "" });
  const [confirmed, setConfirmed] = useState(false), [preview, setPreview] = useState(false);
  const changed = values.title !== initial?.title || values.body !== initial?.body;
  return <form className="saas-card saas-stack crm-form" onSubmit={e => { e.preventDefault(); if (confirmed) void save({ section: "terms", values, confirmPublication: true }); }}>
    <div className="saas-section-heading"><h3>Conditions d’utilisation</h3>{initial ? <span className="saas-badge saas-badge--active">Version {initial.version} publiée</span> : <span className="saas-badge">Non publiées</span>}</div>
    {initial && <small>Publication du {dateLabel(initial.publishedAt)}. Les versions antérieures restent dans l’historique.</small>}
    <label>Titre<input required minLength={2} maxLength={160} value={values.title} onChange={e => { setConfirmed(false); setValues(old => ({ ...old, title: e.target.value })); }} /></label>
    <label>Texte des conditions<textarea required minLength={50} maxLength={20000} rows={10} value={values.body} onChange={e => { setConfirmed(false); setValues(old => ({ ...old, body: e.target.value })); }} /></label>
    <div className="saas-section-heading"><small>{values.body.length.toLocaleString("fr-FR")} / 20 000 caractères</small><button type="button" className="saas-secondary" aria-expanded={preview} onClick={() => setPreview(v => !v)}>{preview ? "Fermer l’aperçu" : "Aperçu"}</button></div>
    {preview && <article className="configuration-terms-text"><h3>{values.title}</h3><p>{values.body}</p></article>}
    <small>La publication rend le texte consultable par les clients. Elle ne les oblige pas à accepter les conditions et ne bloque aucun compte.</small>
    <Toggle checked={confirmed} change={setConfirmed} title="Je confirme la publication de cette version." disabled={busy} />
    <SaveRow busy={busy} disabled={!confirmed || !changed || values.body.trim().length < 50} label={initial ? "Publier une nouvelle version" : "Publier"} />
  </form>;
}
type HistoryItem = { revision: number; section: EditSection | "privacy" | "retention"; actorUserId: string; createdAt: string };
type HistoryDetail = Pick<HistoryItem, "revision" | "section" | "createdAt"> & { values: Record<string, unknown> };
const fieldLabels: Record<string, string> = { closedRequestReviewDays: "Delai de reexamen (jours)", reviewNote: "Consignes de reexamen", displayName: "Nom public", mark: "Monogramme", welcomeMessage: "Message", supportContact: "Contact", issuer: "Émetteur", taxId: "NIF", address: "Adresse", paymentInstructions: "Instructions de règlement", earlyRenewal: "Rappels à 30 jours", upcomingFollowup: "Relances à venir", supportImagePreview: "Aperçu des images", title: "Titre", body: "Texte", version: "Version", publishedAt: "Date de publication" };
function HistoryPanel({ userKey }: { userKey: string }) {
  const { user } = useAuth();
  const [page, setPage] = useState(1), [selected, setSelected] = useState<number | null>(null);
  const list = useQuery({ queryKey: ["saas", "configuration", userKey, "history", page], queryFn: ({ signal }) => saasGet<{ items: HistoryItem[]; total: number; page: number; limit: number }>(ROOT + "/history?page=" + page, signal), retry: false });
  const detail = useQuery({ queryKey: ["saas", "configuration", userKey, "history-detail", selected], queryFn: ({ signal }) => saasGet<HistoryDetail>(ROOT + "/history/" + selected, signal), enabled: selected !== null, retry: false });
  return <section className="saas-card saas-stack"><h3>Historique des publications et réglages</h3><CrmLoad loading={list.isLoading} failed={list.isError} retry={() => void list.refetch()}>
    {list.data?.items.length ? <div className="crm-list">{list.data.items.map(row => <button type="button" key={row.revision} className={"crm-row" + (selected === row.revision ? " is-selected" : "")} aria-expanded={selected === row.revision} onClick={() => setSelected(selected === row.revision ? null : row.revision)}><div><strong>{sections.find(s => s.id === row.section)?.title ?? (row.section === "privacy" ? "Politique de confidentialite" : "Conservation")}</strong><small>Révision {row.revision} · {new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Conakry" }).format(new Date(row.createdAt))} · {row.actorUserId === user?.id ? "Vous" : "Compte propriétaire"}</small></div><ChevronRight size={15} aria-hidden="true" /></button>)}</div> : <p className="saas-muted">Aucun changement enregistré.</p>}
    {list.data && <CrmPageNav page={page} limit={list.data.limit} total={list.data.total} change={p => { setSelected(null); setPage(p); }} />}
    {selected !== null && <CrmLoad loading={detail.isLoading} failed={detail.isError} retry={() => void detail.refetch()}>{detail.data && <div className="configuration-history-detail"><h4>Valeurs enregistrées · révision {detail.data.revision}</h4>{Object.entries(detail.data.values).map(([key, value]) => <div key={key}><small>{fieldLabels[key] ?? key}</small><p>{typeof value === "boolean" ? value ? "Activé" : "Désactivé" : value === "" ? "Non renseigné" : String(value)}</p></div>)}</div>}</CrmLoad>}
  </CrmLoad></section>;
}
export default function SaasConfigurationPanel({ userKey, onOffers }: { userKey: string; onOffers: () => void }) {
  const client = useQueryClient(), [active, setActive] = useState<Section>("brand"), [busy, setBusy] = useState(false);
  const lock = useRef(false), dirty = useRef(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const queryKey = ["saas", "configuration", userKey, "current"];
  const query = useQuery({ queryKey, queryFn: ({ signal }) => saasGet<Config>(ROOT, signal), retry: false, staleTime: 30_000, refetchOnWindowFocus: false });
  const data = query.data;
  async function save(input: Update) {
    if (!data || lock.current) return;
    lock.current = true; setBusy(true); setNotice(null);
    try {
      const response = await saasPatch(ROOT, { ...input, revision: data.revision });
      client.setQueryData(queryKey, response.data.data);
      dirty.current = false;
      await Promise.all([client.invalidateQueries({ queryKey: ["saas", "account"] }), client.invalidateQueries({ queryKey: ["saas", "alerts"] }), client.invalidateQueries({ queryKey: ["saas", "configuration", userKey, "history"] }), client.invalidateQueries({ queryKey: ["saas", "terms"] })]);
      setNotice({ error: false, text: input.section === "terms" ? "Version publiée." : "Configuration enregistrée." });
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: { error?: { message?: string } } } })?.response;
      setNotice({ error: true, text: response?.status === 409 ? "Une autre modification a été enregistrée. Actualisez avant de ressaisir vos changements." : response?.data?.error?.message ?? "Enregistrement impossible." });
    } finally { lock.current = false; setBusy(false); }
  }
  function mayLeave() { return !dirty.current || window.confirm("Quitter cette section sans enregistrer les modifications ?"); }
  async function refresh() {
    if (!mayLeave()) return;
    const result = await query.refetch();
    if (result.isSuccess) { dirty.current = false; setRefreshToken(value => value + 1); setNotice(null); }
  }
  let form: ReactNode = null;
  if (data) {
    if (active === "brand") form = <BrandForm initial={data.brand} busy={busy} save={save} />;
    else if (active === "billing") form = <BillingForm initial={data.billing} busy={busy} save={save} onOffers={() => { if (mayLeave()) onOffers(); }} />;
    else if (active === "alerts") form = <AlertsForm initial={data.alerts} busy={busy} save={save} />;
    else if (active === "pilots") form = <PilotsForm initial={data.pilots} busy={busy} save={save} />;
    else if (active === "terms") form = <TermsForm initial={data.terms} busy={busy} save={save} />;
    else form = <HistoryPanel userKey={userKey} />;
  }
  return <section className="saas-stack crm-module configuration-panel" aria-label="Configuration globale">
    <header className="saas-card saas-section-heading"><div className="crm-inline"><Settings2 size={17} aria-hidden="true" /><h2>Configuration globale</h2></div><div className="crm-inline">{data && <small title="Révision enregistrée"><CheckCircle2 size={13} aria-hidden="true" /> {data.revision}</small>}<CrmIcon icon={RefreshCw} label="Actualiser la configuration" disabled={busy || query.isFetching} onClick={() => void refresh()} /></div></header>
    <CrmNotice notice={notice} clear={() => setNotice(null)} />
    <CrmLoad loading={query.isLoading} failed={query.isError} retry={() => void query.refetch()}>
      <div className="configuration-layout"><nav className="saas-card configuration-nav" aria-label="Sections de configuration">{sections.map(({ id, title, icon: Icon }) => <button key={id} type="button" disabled={busy} className="configuration-nav-item" aria-pressed={active === id} title={title} onClick={() => { if (active !== id && mayLeave()) { dirty.current = false; setActive(id); setNotice(null); } }}><Icon size={15} aria-hidden="true" /><span>{title}</span></button>)}</nav>
        <div className="configuration-content" key={active + ":" + (data?.revision ?? 0) + ":" + refreshToken} onChangeCapture={() => { dirty.current = true; }}>{form}</div></div>
    </CrmLoad>
  </section>;
}
export function CustomerPlatformInfo({ platform, userKey }: { platform: PublicPlatform; userKey: string }) {
  const [reading, setReading] = useState(false);
  const terms = useQuery({ queryKey: ["saas", "terms", userKey, platform.terms?.version], queryFn: ({ signal }) => saasGet<TermsPublication | null>("/terms", signal), enabled: reading && Boolean(platform.terms), retry: false, staleTime: 30_000 });
  return <><BrandPreview name={platform.displayName} mark={platform.mark} message={platform.welcomeMessage} />
    {platform.terms && <section className="saas-card saas-stack"><div className="saas-section-heading"><div className="crm-inline"><FileText size={16} aria-hidden="true" /><h3>{platform.terms.title}</h3></div><button type="button" className="saas-secondary" aria-expanded={reading} onClick={() => setReading(v => !v)}>{reading ? "Fermer" : "Consulter"}</button></div><small>Version {platform.terms.version} · {dateLabel(platform.terms.publishedAt)}</small>
      {reading && <CrmLoad loading={terms.isLoading} failed={terms.isError} retry={() => void terms.refetch()}>{terms.data ? <article className="configuration-terms-text"><h4>{terms.data.title} · Version {terms.data.version}</h4><p>{terms.data.body}</p></article> : <p>Aucune version publiée.</p>}</CrmLoad>}
    </section>}</>;
}
