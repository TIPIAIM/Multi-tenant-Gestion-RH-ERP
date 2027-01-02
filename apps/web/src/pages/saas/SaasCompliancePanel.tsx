import { useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronDown, ChevronRight, ClipboardList, Download, FileText, History, LockKeyhole, LogOut, Mail, Plus, RefreshCw, Send, ShieldCheck, Timer, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../features/auth/auth.context";
import mascot from "../../assets/plateforme-rh-mascotte.webp";
import { saasGet, saasPatch, saasPost, type TermsPublication } from "../../features/saas/saas-api";
import { CrmBadge, CrmIcon, CrmLoad, CrmNotice, CrmPageNav } from "./SaasCrmUi";
import "./saas-page.css";
import "./saas-crm.css";
import "./saas-compliance.css";
import "./saas-privacy-theme.css";

const PERSON = "/privacy";
const OWNER = "/platform/compliance";
const date = (value?: string | null) => value ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Conakry" }).format(new Date(value)) : "—";
const kinds = { ACCESS: "Accès", EXPORT: "Exportation", RECTIFICATION: "Rectification", ERASURE: "Suppression", RESTRICTION: "Limitation du traitement" } as const;
const states = { SUBMITTED: "Transmise", IN_REVIEW: "En traitement", NEEDS_INFO: "Complément demandé", COMPLETED: "Traitée", DECLINED: "Refusée", CANCELLED: "Annulée" } as const;
type Scope = "ACCOUNT" | "WORKSPACE";
type Kind = keyof typeof kinds;
type State = keyof typeof states;
const openStates: State[] = ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO"];
type EvidenceDoc = TermsPublication & { digest: string };
type Model = { terms: EvidenceDoc | null; privacy: EvidenceDoc | null; acceptedAt: string | null; acknowledgedAt: string | null; preference: { enabled: boolean; revision: number }; workspaceReviewer: boolean };
type Settings = { revision: number; terms: TermsPublication | null; privacy: TermsPublication | null; retention: { closedRequestReviewDays: number; reviewNote: string } };
type Evidence = { id: string; kind: "TERMS_ACCEPTED" | "PRIVACY_ACKNOWLEDGED" | "COMMERCIAL_OPT_IN" | "COMMERCIAL_OPT_OUT"; version: number | null; digest: string | null; createdAt: string };
type RequestRow = { id: string; scope: Scope; kind: Kind; status: State; revision: number; requesterName: string; tenantName: string; createdAt: string; updatedAt: string; closedAt: string | null; lastReviewAt: string | null; reviewCount: number; history?: { status: State; by: "REQUESTER" | "REVIEWER"; at: string; message: string }[] };
type Paged<T> = { items: T[]; total: number; page: number; limit: number };
const scopeLabels: Record<Scope, string> = { ACCOUNT: "Compte RH Plateforme", WORKSPACE: "Données RH de l’entreprise" };
const evidenceLabels: Record<Evidence["kind"], string> = { TERMS_ACCEPTED: "Conditions acceptées", PRIVACY_ACKNOWLEDGED: "Politique consultée et confirmée", COMMERCIAL_OPT_IN: "Contact commercial autorisé", COMMERCIAL_OPT_OUT: "Autorisation retirée" };
function useAction(userKey: string) {
  const client = useQueryClient(), lock = useRef(false);
  const [busy, setBusy] = useState(false), [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  async function run(operation: () => Promise<unknown>, message: string, configurationChanged = false) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setNotice(null);
    try { await operation(); await Promise.all([client.invalidateQueries({ queryKey: ["saas", "compliance", userKey] }), ...(configurationChanged ? [client.invalidateQueries({ queryKey: ["saas", "configuration"] }), client.invalidateQueries({ queryKey: ["saas", "terms"] })] : [])]); setNotice({ error: false, text: message }); return true; }
    catch (error) { const result = (error as { response?: { status?: number; data?: { error?: { message?: string } } } })?.response; if (result?.status === 409) await client.invalidateQueries({ queryKey: ["saas", "compliance", userKey] }); setNotice({ error: true, text: result?.data?.error?.message ?? "Opération impossible. Veuillez réessayer." }); return false; }
    finally { lock.current = false; setBusy(false); }
  }
  return { run, busy, notice, setNotice };
}
type Action = ReturnType<typeof useAction>;
function Save({ busy, disabled, label = "Enregistrer" }: { busy: boolean; disabled?: boolean; label?: string }) { return <div className="saas-actions crm-end"><button type="submit" className="saas-primary" disabled={busy || disabled}><Check size={15} aria-hidden="true" /> {label}</button></div>; }
function DocumentCard({ doc, kind, dateValue, action }: { doc: EvidenceDoc; kind: "TERMS" | "PRIVACY"; dateValue: string | null; action: Action }) {
  const [open, setOpen] = useState(false), [confirm, setConfirm] = useState(false);
  const Icon = kind === "TERMS" ? FileText : ShieldCheck;
  return <section className="saas-card saas-stack privacy-document-card"><div className="saas-section-heading"><div className="privacy-card-title"><Icon size={20} aria-hidden="true" /><h3>{doc.title}</h3></div><button type="button" className="saas-secondary" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "Fermer" : "Consulter"}<ChevronDown size={16} aria-hidden="true" /></button></div>
    <div className="crm-inline"><small>Version {doc.version} · {date(doc.publishedAt)}</small>{dateValue && <CrmBadge tone="success" label={kind === "TERMS" ? "Acceptée" : "Prise de connaissance confirmée"} />}</div>
    {dateValue && <small>Confirmation enregistrée le {date(dateValue)}</small>}
    {open && <><article className="compliance-document" tabIndex={0} aria-label={doc.title}>{doc.body}</article>{!dateValue && <form className="saas-stack" onSubmit={async e => { e.preventDefault(); if (confirm && await action.run(() => saasPost(PERSON + "/acknowledgments", { document: kind, version: doc.version, digest: doc.digest, confirm: true }), "Confirmation enregistrée.")) setConfirm(false); }}>
      <label className="compliance-check"><input required type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} />{kind === "TERMS" ? "J’accepte cette version des conditions en mon nom personnel." : "Je confirme avoir pris connaissance de cette politique."}</label>
      <button className="saas-primary" disabled={!confirm || action.busy} type="submit"><Check size={15} aria-hidden="true" />{kind === "TERMS" ? "Accepter" : "Confirmer la lecture"}</button>
    </form>}</>}
  </section>;
}
function Preference({ initial, action }: { initial: Model["preference"]; action: Action }) {
  const [enabled, setEnabled] = useState(initial.enabled);
  return <form className="saas-card saas-stack" onSubmit={e => { e.preventDefault(); void action.run(() => saasPatch(PERSON + "/preference", { revision: initial.revision, enabled, confirm: true }), enabled ? "Votre choix est enregistré." : "Votre autorisation est retirée."); }}>
    <div className="privacy-card-title"><Mail size={20} aria-hidden="true" /><h3>Communications commerciales facultatives</h3></div>
    <label className="compliance-check"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> J’autorise RH Plateforme à me contacter pour des informations commerciales facultatives.</label><small>Ce choix est libre et révocable. Il ne concerne pas les messages indispensables au service et ne déclenche pas d’envoi automatique.</small>
    <Save busy={action.busy} disabled={enabled === initial.enabled} />
  </form>;
}
function RequestCreate({ action, close, created }: { action: Action; close: () => void; created: (id: string) => void }) {
  const [scope, setScope] = useState<Scope>("ACCOUNT"), [kind, setKind] = useState<Kind>("ACCESS"), [message, setMessage] = useState("");
  return <form className="saas-card saas-stack crm-form" onSubmit={e => { e.preventDefault(); void action.run(async () => { const result = await saasPost(PERSON + "/requests", { scope, kind, message }); if (typeof result.data?.data?.id === "string") created(result.data.data.id); }, "Demande transmise."); }}>
    <div className="saas-section-heading"><h3>Nouvelle demande</h3><CrmIcon icon={X} label="Fermer" onClick={close} /></div>
    <div className="saas-form-grid"><label>Concernant<select value={scope} onChange={e => setScope(e.target.value as Scope)}>{Object.entries(scopeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>Type<select value={kind} onChange={e => setKind(e.target.value as Kind)}>{Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
    <small>{scope === "ACCOUNT" ? "La demande est adressée au responsable de RH Plateforme." : "La demande est adressée aux administrateurs de votre entreprise."}</small>
    <label>Précisions facultatives<textarea value={message} rows={3} maxLength={600} onChange={e => setMessage(e.target.value)} placeholder="Décrivez votre besoin, sans mot de passe ni document confidentiel." /></label>
    <small>Une demande de suppression ne supprime pas automatiquement un compte ou un dossier.</small>
    <button type="submit" className="saas-primary" disabled={action.busy}><Send size={15} aria-hidden="true" /> Transmettre</button>
  </form>;
}
function RequestDetail({ row, reviewer, root, action, reviewDue }: { row: RequestRow; reviewer: boolean; root: string; action: Action; reviewDue: boolean }) {
  const choices: State[] = row.status === "SUBMITTED" ? ["IN_REVIEW", "NEEDS_INFO"] : row.status === "IN_REVIEW" ? ["NEEDS_INFO", "COMPLETED", "DECLINED"] : row.status === "NEEDS_INFO" ? ["IN_REVIEW", "COMPLETED", "DECLINED"] : [];
  const [next, setNext] = useState<State>(choices[0] ?? "IN_REVIEW"), [message, setMessage] = useState("");
  return <div className="saas-stack"><div className="saas-section-heading"><div><h3>{kinds[row.kind]}</h3><small>{scopeLabels[row.scope]} · {date(row.createdAt)}</small></div><CrmBadge tone={row.status === "COMPLETED" ? "success" : row.status === "DECLINED" ? "danger" : "warning"} label={states[row.status]} /></div>
    {reviewer && <small>{row.requesterName || "Utilisateur"} · {row.tenantName}</small>}
    {row.lastReviewAt && <small>Dernier réexamen : {date(row.lastReviewAt)} · {row.reviewCount} réexamen(s)</small>}
    {reviewer && reviewDue && row.closedAt && <button type="button" className="saas-secondary" disabled={action.busy} onClick={() => { if (window.confirm("Confirmer que vous avez réexaminé la conservation de cette demande ? Aucun effacement ne sera effectué.")) void action.run(() => saasPost(root + "/" + row.id + "/retention-review", { revision: row.revision, confirm: true }), "Réexamen enregistré."); }}><Check size={15} aria-hidden="true" /> Réexamen effectué</button>}
    <div className="compliance-timeline">{row.history?.map((entry, i) => <article key={i}><div className="saas-section-heading"><strong>{states[entry.status]}</strong><small>{date(entry.at)}</small></div><small>{entry.by === "REQUESTER" ? "Demandeur" : "Traitement"}</small>{entry.message && <p>{entry.message}</p>}</article>)}</div>
    {reviewer && choices.length > 0 && <form className="saas-stack crm-form" onSubmit={async e => { e.preventDefault(); if (await action.run(() => saasPatch(root + "/" + row.id, { revision: row.revision, status: next, message }), "Suivi mis à jour.")) setMessage(""); }}>
      <label>Action<select value={next} onChange={e => setNext(e.target.value as State)}>{choices.map(value => <option key={value} value={value}>{states[value]}</option>)}</select></label>
      <label>Réponse visible par le demandeur<textarea rows={3} maxLength={600} required={next !== "IN_REVIEW"} minLength={next === "IN_REVIEW" ? undefined : 3} value={message} onChange={e => setMessage(e.target.value)} /></label><small>Une clôture indique un traitement manuel. Aucun document ou compte n’est automatiquement supprimé.</small><Save busy={action.busy} />
    </form>}
    {!reviewer && row.status === "NEEDS_INFO" && <form className="saas-stack crm-form" onSubmit={async e => { e.preventDefault(); if (await action.run(() => saasPatch(root + "/" + row.id, { revision: row.revision, action: "respond", message }), "Complément transmis.")) setMessage(""); }}><label>Votre réponse<textarea required rows={3} minLength={3} maxLength={600} value={message} onChange={e => setMessage(e.target.value)} /></label><Save busy={action.busy} label="Envoyer le complément" /></form>}
    {!reviewer && openStates.includes(row.status) && <button type="button" className="saas-secondary" disabled={action.busy} onClick={() => { if (window.confirm("Annuler cette demande ? Son historique restera conservé.")) void action.run(() => saasPatch(root + "/" + row.id, { revision: row.revision, action: "cancel" }), "Demande annulée."); }}><X size={15} aria-hidden="true" /> Annuler la demande</button>}
  </div>;
}
function RequestInbox({ userKey, root, reviewer, action }: { userKey: string; root: string; reviewer: boolean; action: Action }) {
  const [status, setStatus] = useState<State | "ALL">("ALL"), [review, setReview] = useState(false), [page, setPage] = useState(1), [selected, setSelected] = useState<string | null>(null), [creating, setCreating] = useState(false);
  const query = useQuery({ queryKey: ["saas", "compliance", userKey, root, status, review, page], queryFn: ({ signal }) => saasGet<Paged<RequestRow>>(root + "?" + new URLSearchParams({ page: String(page), status, review: review ? "1" : "0" }), signal), retry: false });
  const detail = useQuery({ queryKey: ["saas", "compliance", userKey, root, "detail", selected], queryFn: ({ signal }) => saasGet<RequestRow>(root + "/" + selected, signal), enabled: Boolean(selected), retry: false });
  return <div className="saas-stack"><div className="saas-section-heading"><h3>{reviewer ? "Demandes à traiter" : "Mes demandes"}</h3><div className="crm-inline"><CrmIcon icon={RefreshCw} label="Actualiser" onClick={() => { void query.refetch(); if (selected) void detail.refetch(); }} />{!reviewer && <button type="button" className="saas-primary" onClick={() => { setCreating(true); setSelected(null); }}><Plus size={15} aria-hidden="true" /> Demande</button>}</div></div>
    {creating && <RequestCreate action={action} close={() => setCreating(false)} created={id => { setCreating(false); setStatus("ALL"); setPage(1); setSelected(id); }} />}
    <div className={"crm-split" + (selected ? " has-selection" : "")}><section className="saas-card saas-stack crm-index"><div className="crm-form"><label>Statut<select value={status} onChange={e => { setStatus(e.target.value as State | "ALL"); setPage(1); setSelected(null); }}><option value="ALL">Tous</option>{Object.entries(states).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
      {reviewer && <label className="compliance-check"><input type="checkbox" checked={review} onChange={e => { setReview(e.target.checked); setPage(1); setSelected(null); setStatus("ALL"); }} /> Dossiers clos à réexaminer</label>}
      <CrmLoad loading={query.isLoading} failed={query.isError} retry={() => void query.refetch()}>{query.data?.items.length ? <div className="crm-list">{query.data.items.map(row => <button key={row.id} type="button" className={"crm-row" + (row.id === selected ? " is-selected" : "")} aria-pressed={selected === row.id} onClick={() => { setSelected(row.id); setCreating(false); }}><div><strong>{kinds[row.kind]}</strong><small>{reviewer ? row.requesterName + " · " + row.tenantName : scopeLabels[row.scope]}</small><small>{date(row.updatedAt)}</small><CrmBadge tone={row.status === "COMPLETED" ? "success" : "warning"} label={states[row.status]} /></div><ChevronRight size={15} aria-hidden="true" /></button>)}</div> : <p className="saas-muted">Aucune demande.</p>}{query.data && <CrmPageNav page={page} total={query.data.total} limit={query.data.limit} change={setPage} />}</CrmLoad>
    </section><section className="saas-card saas-stack crm-detail">{selected ? <><CrmIcon icon={ArrowLeft} label="Retour aux demandes" onClick={() => setSelected(null)} /><CrmLoad loading={detail.isLoading} failed={detail.isError} retry={() => void detail.refetch()}>{detail.data && <RequestDetail key={detail.data.id + ":" + detail.data.revision} row={detail.data} root={root} reviewer={reviewer} action={action} reviewDue={review && Boolean(query.data?.items.some(row => row.id === selected))} />}</CrmLoad></> : <p className="saas-muted">Sélectionnez une demande.</p>}</section></div>
  </div>;
}
function EvidenceHistory({ userKey }: { userKey: string }) {
  const [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ["saas", "compliance", userKey, "evidence", page], queryFn: ({ signal }) => saasGet<Paged<Evidence>>(PERSON + "/evidence?page=" + page, signal), retry: false });
  return <section className="saas-card saas-stack"><h3>Mes confirmations et choix</h3><CrmLoad loading={query.isLoading} failed={query.isError} retry={() => void query.refetch()}>
    {query.data?.items.length ? <div className="compliance-timeline">{query.data.items.map(row => <article key={row.id}><strong>{evidenceLabels[row.kind]}</strong><small>{date(row.createdAt)}{row.version ? " · Version " + row.version : ""}</small>{row.digest && <details><summary>Empreinte du document</summary><code className="compliance-digest">{row.digest}</code></details>}</article>)}</div> : <p className="saas-muted">Aucune confirmation enregistrée.</p>}{query.data && <CrmPageNav page={page} total={query.data.total} limit={query.data.limit} change={setPage} />}
  </CrmLoad></section>;
}
function Tabs<T extends string>({ tabs, active, set }: { tabs: { id: T; label: string; icon: typeof FileText }[]; active: T; set: (id: T) => void }) {
  return <nav className="compliance-tabs" aria-label="Sections de confidentialité">{tabs.map(({ id, label, icon: Icon }) => <button key={id} className="compliance-tab" type="button" aria-pressed={id === active} title={label} onClick={() => set(id)}><Icon size={15} aria-hidden="true" /><span>{label}</span></button>)}</nav>;
}
export function PersonalPrivacyPage() {
  const { user, logout } = useAuth(), navigate = useNavigate();
  const userKey = `${user?.tenantId}:${user?.id}`, action = useAction(userKey);
  const [active, setActive] = useState<"documents" | "requests" | "evidence" | "workspace">("documents");
  const query = useQuery({ queryKey: ["saas", "compliance", userKey, "personal"], queryFn: ({ signal }) => saasGet<Model>(PERSON + "/me", signal), retry: false, staleTime: 15_000 });
  const data = query.data;
  async function exportAccount() {
    if (!window.confirm("Télécharger les informations de votre compte sur cet appareil ? Conservez ce fichier en lieu sûr.")) return;
    await action.run(async () => {
      const response = await saasPost(PERSON + "/export", {});
      const url = URL.createObjectURL(new Blob([JSON.stringify(response.data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = "mes-donnees-compte.json"; document.body.appendChild(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }, "Export du compte téléchargé.");
  }
  const tabs = [{ id: "documents" as const, label: "Documents et choix", icon: FileText }, { id: "requests" as const, label: "Mes demandes", icon: ClipboardList }, { id: "evidence" as const, label: "Historique", icon: History }, ...(data?.workspaceReviewer ? [{ id: "workspace" as const, label: "Demandes RH", icon: ShieldCheck }] : [])];
  return <main className="saas-page saas-page--standalone saas-page--privacy">
    <header className="saas-header privacy-header">
      <div className="saas-header-title">
        <CrmIcon icon={ArrowLeft} label="Retour à votre espace" onClick={() => navigate("/dashboard")} />
        <img className="privacy-mascot" src={mascot} alt="RH Plateforme" />
        <div><h1>Confidentialité</h1><small>{user?.fullName}</small></div>
      </div>
      <button type="button" className="saas-secondary privacy-logout" aria-label="Déconnexion" title="Déconnexion" onClick={() => void logout()}><LogOut size={18} aria-hidden="true" /><span>Déconnexion</span></button>
    </header>
    <div className="saas-content"><section className="saas-stack crm-module compliance-personal"><CrmNotice notice={action.notice} clear={() => action.setNotice(null)} /><CrmLoad loading={query.isLoading} failed={query.isError} retry={() => void query.refetch()}>
      {data && <div className="privacy-layout">
        <Tabs tabs={tabs} active={active} set={setActive} />
        <div className="privacy-view saas-stack">
          {active === "documents" && <>
            <div className="privacy-publications">
              {data.terms ? <DocumentCard key={"terms:" + data.terms.digest} doc={data.terms} kind="TERMS" dateValue={data.acceptedAt} action={action} /> : <div className="saas-card saas-muted">Conditions d’utilisation non publiées.</div>}
              {data.privacy ? <DocumentCard key={"privacy:" + data.privacy.digest} doc={data.privacy} kind="PRIVACY" dateValue={data.acknowledgedAt} action={action} /> : <div className="saas-card saas-muted">Politique de confidentialité non publiée.</div>}
            </div>
            <div className="privacy-tools">
              <Preference key={data.preference.revision} initial={data.preference} action={action} />
              <div className="saas-card saas-stack privacy-export">
                <div className="privacy-card-title"><Download size={20} aria-hidden="true" /><h3>Export de mon compte</h3></div>
                <small>Identité du compte, choix enregistrés et demandes récentes. Les dossiers RH et l’historique complet peuvent faire l’objet d’une demande dédiée. Le fichier ne contient aucun mot de passe ni secret.</small>
                <button type="button" className="saas-secondary" disabled={action.busy} onClick={() => void exportAccount()}><Download size={15} aria-hidden="true" /> Télécharger mes données de compte</button>
              </div>
            </div>
          </>}
          {active === "requests" && <RequestInbox key="personal" userKey={userKey} root={PERSON + "/requests"} reviewer={false} action={action} />}
          {active === "evidence" && <EvidenceHistory userKey={userKey} />}
          {active === "workspace" && data.workspaceReviewer && <RequestInbox key="workspace" userKey={userKey} root={PERSON + "/workspace/requests"} reviewer action={action} />}
        </div>
      </div>}
    </CrmLoad></section></div>
  </main>;
}
function PrivacyPublication({ initial, revision, action, onConfiguration }: { initial: Settings["privacy"]; revision: number; action: Action; onConfiguration: () => void }) {
  const [title, setTitle] = useState(initial?.title ?? "Politique de confidentialité"), [body, setBody] = useState(initial?.body ?? ""), [confirm, setConfirm] = useState(false), [preview, setPreview] = useState(false);
  return <form className="saas-card saas-stack crm-form" onSubmit={e => { e.preventDefault(); if (confirm) void action.run(() => saasPatch(OWNER + "/settings", { section: "privacy", revision, values: { title, body }, confirmPublication: true }), "Politique publiée.", true); }}>
    <div className="saas-section-heading"><h3>Politique de confidentialité</h3><small>{initial ? "Version " + initial.version + " publiée" : "Non publiée"}</small></div>
    <label>Titre<input required maxLength={160} minLength={2} value={title} onChange={e => { setTitle(e.target.value); setConfirm(false); }} /></label>
    <label>Texte à publier<textarea required minLength={50} maxLength={20000} rows={10} value={body} onChange={e => { setBody(e.target.value); setConfirm(false); }} /></label>
    <div className="saas-section-heading"><small>{body.length} / 20 000 caractères</small><button type="button" className="saas-secondary" aria-expanded={preview} onClick={() => setPreview(v => !v)}>{preview ? "Fermer" : "Aperçu"}</button></div>
    {preview && <article className="compliance-document">{body}</article>}<label className="compliance-check"><input type="checkbox" checked={confirm} onChange={e => setConfirm(e.target.checked)} /> Je confirme la publication du texte vérifié.</label>
    <small>Chaque version est conservée. Les utilisateurs peuvent confirmer leur lecture dans leur espace personnel ; aucun accès n’est bloqué pour absence de confirmation.</small>
    <div className="saas-actions"><button type="button" className="saas-secondary" onClick={onConfiguration}>Conditions d’utilisation</button><Save busy={action.busy} disabled={!confirm || title.trim().length < 2 || body.trim().length < 50 || (title === initial?.title && body === initial?.body)} label="Publier la politique" /></div>
  </form>;
}
function RetentionForm({ initial, revision, action }: { initial: Settings["retention"]; revision: number; action: Action }) {
  const [days, setDays] = useState(String(initial.closedRequestReviewDays)), [note, setNote] = useState(initial.reviewNote);
  return <form className="saas-card saas-stack crm-form" onSubmit={e => { e.preventDefault(); void action.run(() => saasPatch(OWNER + "/settings", { section: "retention", revision, values: { closedRequestReviewDays: Number(days), reviewNote: note } }), "Règles de réexamen enregistrées.", true); }}>
    <h3>Conservation et réexamen</h3><label>Réexaminer un dossier de confidentialité clos après (jours)<input required type="number" min={30} max={3650} step={1} value={days} onChange={e => setDays(e.target.value)} /></label>
    <label>Consignes internes de réexamen<textarea rows={4} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></label>
    <div className="compliance-warning"><Timer size={16} aria-hidden="true" /><small>Ce délai sert uniquement à identifier les dossiers à réexaminer. Il ne constitue pas une durée légale de conservation et ne déclenche aucune suppression automatique.</small></div>
    <Save busy={action.busy} disabled={Number(days) === initial.closedRequestReviewDays && note === initial.reviewNote} />
  </form>;
}
const auditLabels: Record<string, string> = { PRIVACY_TERMS_ACCEPTED: "Conditions acceptées", PRIVACY_POLICY_ACKNOWLEDGED: "Politique confirmée", PRIVACY_COMMERCIAL_PREFERENCE: "Choix commercial actualisé", PRIVACY_REQUEST_CREATED: "Demande transmise", PRIVACY_REQUEST_UPDATED: "Demande actualisée", PRIVACY_ACCOUNT_EXPORTED: "Export de compte", PRIVACY_RETENTION_REVIEWED: "Réexamen de conservation", PLATFORM_TERMS_PUBLISHED: "Conditions publiées", PLATFORM_PRIVACY_PUBLISHED: "Politique publiée", PLATFORM_RETENTION_UPDATED: "Conservation paramétrée" };
function Journal({ userKey }: { userKey: string }) {
  const [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ["saas", "compliance", userKey, "journal", page], queryFn: ({ signal }) => saasGet<Paged<{ id: string; action: string; actorUserId: string; tenantId: string | null; createdAt: string; details: { version?: number; revision?: number; status?: State; digest?: string } }>>(OWNER + "/journal?page=" + page, signal), retry: false });
  return <section className="saas-card saas-stack"><h3>Registre de conformité SaaS</h3><CrmLoad loading={query.isLoading} failed={query.isError} retry={() => void query.refetch()}>{query.data?.items.length ? <div className="compliance-timeline">{query.data.items.map(event => <article key={event.id}><div className="saas-section-heading"><strong>{auditLabels[event.action] ?? event.action}</strong><small>{date(event.createdAt)}</small></div><small>Compte {event.actorUserId.slice(-8)}{event.tenantId ? " · Entreprise " + event.tenantId.slice(-8) : " · Plateforme"}{event.details.version ? " · Version " + event.details.version : ""}{event.details.status ? " · " + states[event.details.status] : ""}</small>{event.details.digest && <details><summary>Empreinte du document</summary><code className="compliance-digest">{event.details.digest}</code></details>}</article>)}</div> : <p className="saas-muted">Aucune opération enregistrée.</p>}{query.data && <CrmPageNav page={page} total={query.data.total} limit={query.data.limit} change={setPage} />}</CrmLoad></section>;
}
export default function SaasCompliancePanel({ userKey, onConfiguration }: { userKey: string; onConfiguration: () => void }) {
  const action = useAction(userKey), [active, setActive] = useState<"requests" | "privacy" | "retention" | "journal">("requests");
  const query = useQuery({ queryKey: ["saas", "compliance", userKey, "settings"], queryFn: ({ signal }) => saasGet<Settings>(OWNER + "/settings", signal), retry: false });
  const data = query.data;
  let content: ReactNode = null;
  if (active === "requests") content = <RequestInbox userKey={userKey} root={OWNER + "/requests"} reviewer action={action} />;
  else if (active === "journal") content = <Journal userKey={userKey} />;
  else if (data && active === "privacy") content = <PrivacyPublication key={data.revision} initial={data.privacy} revision={data.revision} action={action} onConfiguration={onConfiguration} />;
  else if (data && active === "retention") content = <RetentionForm key={data.revision} initial={data.retention} revision={data.revision} action={action} />;
  return <section className="saas-stack crm-module"><div className="saas-card saas-section-heading"><div className="crm-inline"><LockKeyhole size={17} aria-hidden="true" /><h2>Conformité et confidentialité</h2></div><CrmIcon icon={RefreshCw} label="Actualiser" onClick={() => void query.refetch()} /></div>
    <CrmNotice notice={action.notice} clear={() => action.setNotice(null)} /><Tabs tabs={[{ id: "requests", label: "Demandes de compte", icon: ClipboardList }, { id: "privacy", label: "Politique", icon: FileText }, { id: "retention", label: "Conservation", icon: Timer }, { id: "journal", label: "Registre", icon: History }]} active={active} set={setActive} />
    {active === "requests" && <div className="compliance-warning"><ShieldCheck size={16} aria-hidden="true" /><small>Seules les demandes relatives aux comptes de la plateforme apparaissent ici. Les demandes RH sont traitées par les administrateurs de chaque entreprise.</small></div>}
    {active === "privacy" || active === "retention" ? <CrmLoad loading={query.isLoading} failed={query.isError} retry={() => void query.refetch()}>{content}</CrmLoad> : content}
  </section>;
}
