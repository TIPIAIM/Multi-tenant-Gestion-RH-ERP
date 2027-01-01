import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, Building2, CheckCircle2, Clock3, Copy, History, KeyRound, LogOut, Monitor, RefreshCw, ShieldCheck, Users, X, type LucideIcon } from "lucide-react";
import { useAuth } from "../../features/auth/auth.context";
import { getApiErrorMessage } from "../../features/auth/auth.api";
import { saasGet, saasPost } from "../../features/saas/saas-api";
import { api } from "../../lib/api";
import { CrmIcon, CrmLoad, CrmNotice, CrmPageNav, CrmSearch } from "./SaasCrmUi";
import "./saas-owner-controls.css";
import "./saas-security.css";

type Notice = { error: boolean; text: string } | null;
type CompanyFilter = { id: string; name: string } | null;
type Section = "sessions" | "events" | "mfa";
type EventFilter = "ALL" | "SUCCESS" | "FAILED" | "ALERTS" | "REVOKED" | "MFA";
type Session = { id: string; tenantId: string; userId: string; companyName: string; fullName: string; email: string; role: string; device: string; current: boolean; createdAt: string; lastUsedAt: string; expiresAt: string };
type SessionData = { total: number; users: number; companies: number; page: number; limit: number; items: Session[] };
type EventKind = "LOGIN_SUCCESS" | "LOGIN_FAILED" | "LOGIN_LIMITED" | "SESSION_REVOKED" | "MFA_ENABLED" | "MFA_DISABLED";
type SecurityEvent = { id: string; tenantId: string | null; userId: string | null; companyName: string | null; fullName: string | null; at: string; kind: EventKind; device?: string; unusualDevice?: boolean; reason?: string };
type EventData = { total: number; page: number; limit: number; summary: { success: number; failed: number; unusual: number; limited: number; bursts: number; revoked: number }; capture: { dropped: number; pending: number }; items: SecurityEvent[] };
type MfaStatus = { configured: boolean; enabled: boolean; remainingRecoveryCodes: number; enabledAt: string | null };
type Setup = { secret: string; recoveryCodes: string[]; setupToken: string; expiresAt: number };
const labels: Record<EventKind, string> = { LOGIN_SUCCESS: "Connexion réussie", LOGIN_FAILED: "Connexion refusée", LOGIN_LIMITED: "Limite de tentatives atteinte", SESSION_REVOKED: "Session déconnectée", MFA_ENABLED: "Double authentification activée", MFA_DISABLED: "Double authentification désactivée" };
const reasons: Record<string, string> = { RATE_LIMIT: "Protection automatique contre les tentatives répétées", AUTH_LOGIN_FAILED: "Identifiants incorrects ou compte indisponible", AUTH_PLATFORM_TENANT_BLOCKED: "Entreprise bloquée", AUTH_PLATFORM_USER_BLOCKED: "Utilisateur bloqué", AUTH_SECOND_FACTOR_INVALID: "Code de sécurité incorrect ou expiré" };
const formattedDate = (value?: string | null) => { const d = value ? new Date(value) : null; return d && Number.isFinite(d.getTime()) ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(d) : "—"; };
const qs = (page: number, q: string, company: CompanyFilter, extra: Record<string, string> = {}) => new URLSearchParams({ page: String(page), q, ...(company ? { tenantId: company.id } : {}), ...extra });
function Metric({ icon: Icon, label, value, onClick, selected }: { icon: LucideIcon; label: string; value?: number; onClick?: () => void; selected?: boolean }) {
  const body = <><Icon size={16} aria-hidden="true" /><strong>{value === undefined ? "—" : value.toLocaleString("fr-FR")}</strong><small>{label}</small></>;
  return onClick ? <button className="saas-security-metric" type="button" aria-pressed={Boolean(selected)} onClick={onClick}>{body}</button> : <div className="saas-security-metric">{body}</div>;
}

function Sessions({ userKey, company, onFilter, onCompany }: { userKey: string; company: CompanyFilter; onFilter: (company: CompanyFilter) => void; onCompany: (id: string) => void }) {
  const { user } = useAuth(), client = useQueryClient();
  const [q, setQ] = useState(""), [page, setPage] = useState(1), [target, setTarget] = useState<Session | null>(null), [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState<Notice>(null);
  const lock = useRef(false);
  const query = useQuery({ queryKey: ["saas", "security", userKey, "sessions", company?.id, q, page], queryFn: ({ signal }) => saasGet<SessionData>(`/platform/security/sessions?${qs(page, q, company)}`, signal), retry: false, staleTime: 20_000, refetchInterval: 60_000 });
  const data = query.data;
  function close() { setTarget(null); setReason(""); setConfirmed(false); }
  function prepare(row: Session) { setNotice(null); setTarget(row); setReason(""); setConfirmed(false); }
  async function revoke(event: FormEvent) {
    event.preventDefault(); if (!target || target.current || !confirmed || reason.trim().length < 3 || lock.current) return;
    lock.current = true; setBusy(true); setNotice(null);
    try { await saasPost(`/platform/security/sessions/${target.id}/revoke`, { tenantId: target.tenantId, userId: target.userId, reason: reason.trim(), confirm: true }); close(); setNotice({ error: false, text: "Session révoquée. Le compte et ses autres sessions restent inchangés." }); }
    catch (error) { setNotice({ error: true, text: getApiErrorMessage(error) }); }
    finally { await client.invalidateQueries({ queryKey: ["saas", "security", userKey] }); lock.current = false; setBusy(false); }
  }
  return <section className="saas-card saas-stack saas-security-card">
    <div className="saas-section-heading"><div><h3>Sessions valides</h3><small>Une session ouverte n’implique pas une présence en temps réel.</small></div><CrmIcon icon={RefreshCw} label="Actualiser les sessions" disabled={query.isFetching} onClick={() => void query.refetch()} /></div>
    <div className="saas-security-metrics"><Metric icon={Monitor} label="Sessions" value={data?.total} /><Metric icon={Users} label="Comptes" value={data?.users} /><Metric icon={Building2} label="Entreprises" value={data?.companies} /></div>
    <CrmSearch label="Rechercher un compte ou une entreprise" query={q} onSearch={value => { close(); setQ(value); setPage(1); }} />
    <CrmNotice notice={notice} clear={() => setNotice(null)} />
    <CrmLoad loading={query.isLoading} failed={query.isError} retry={() => void query.refetch()}>
      {!data?.items.length ? <p className="saas-empty">Aucune session correspondante.</p> : <div className="saas-security-list">{data.items.map(row => <div className="saas-security-row" key={row.id}>
        <div className="saas-security-row-main"><span className="saas-security-icon"><Monitor size={17} aria-hidden="true" /></span><div className="saas-security-row-copy"><strong>{row.fullName} {row.current && <span className="saas-badge saas-owner-ok">Session actuelle</span>}</strong><small>{row.companyName} · {row.email}</small><small>{row.device}</small><small><Clock3 size={12} aria-hidden="true" /> Dernier renouvellement : {formattedDate(row.lastUsedAt)}</small></div><div className="saas-security-row-actions">{row.tenantId !== user?.tenantId && <><CrmIcon icon={Building2} label={`Filtrer ${row.companyName}`} disabled={busy} onClick={() => { close(); setPage(1); onFilter({ id: row.tenantId, name: row.companyName }); }} /><CrmIcon icon={ArrowUpRight} label="Ouvrir la fiche de l’entreprise" onClick={() => onCompany(row.tenantId)} /></>}{!row.current && <CrmIcon icon={LogOut} label={`Déconnecter ${row.fullName} sur cet appareil`} disabled={busy} onClick={() => prepare(row)} />}</div></div>
        {target?.id === row.id && <form className="saas-inline-form saas-stack" onSubmit={revoke}><div className="saas-section-heading"><strong>Déconnecter cet appareil</strong><CrmIcon icon={X} label="Annuler" disabled={busy} onClick={close} /></div><small>La session sera refusée au prochain accès serveur. L’utilisateur pourra se reconnecter si son compte reste autorisé.</small><label>Motif<input value={reason} onChange={e => setReason(e.target.value)} minLength={3} maxLength={250} required disabled={busy} /></label><label className="saas-owner-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} /> Confirmer la déconnexion</label><button className="saas-secondary saas-danger" type="submit" disabled={busy || !confirmed || reason.trim().length < 3}>{busy ? "Déconnexion…" : "Confirmer"}</button></form>}
      </div>)}</div>}
      {data && <CrmPageNav page={page} total={data.total} limit={data.limit} change={value => { close(); setPage(Math.min(value, 1000)); }} />}
    </CrmLoad>
  </section>;
}

function Events({ userKey, company, onFilter }: { userKey: string; company: CompanyFilter; onFilter: (company: CompanyFilter) => void }) {
  const [days, setDays] = useState("7"), [kind, setKind] = useState<EventFilter>("ALL"), [q, setQ] = useState(""), [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ["saas", "security", userKey, "events", company?.id, days, kind, q, page], queryFn: ({ signal }) => saasGet<EventData>(`/platform/security/events?${qs(page, q, company, { days, kind })}`, signal), retry: false, staleTime: 30_000, refetchInterval: 60_000 });
  const data = query.data;
  const choose = (value: EventFilter) => { setKind(value); setPage(1); };
  return <section className="saas-card saas-stack saas-security-card"><div className="saas-section-heading"><div><h3>Journal de sécurité</h3><small>Historique collecté depuis l’activation, jusqu’à 30 jours.</small></div><CrmIcon icon={RefreshCw} label="Actualiser le journal" disabled={query.isFetching} onClick={() => void query.refetch()} /></div>
    <div className="saas-security-metrics"><Metric icon={CheckCircle2} label="Connexions réussies" value={data?.summary.success} selected={kind === "SUCCESS"} onClick={() => choose(kind === "SUCCESS" ? "ALL" : "SUCCESS")} /><Metric icon={AlertTriangle} label="Tentatives refusées" value={data?.summary.failed} selected={kind === "FAILED"} onClick={() => choose(kind === "FAILED" ? "ALL" : "FAILED")} /><Metric icon={ShieldCheck} label="Signaux inhabituels" value={data ? data.summary.unusual + data.summary.limited : undefined} selected={kind === "ALERTS"} onClick={() => choose(kind === "ALERTS" ? "ALL" : "ALERTS")} /></div>
    {data && data.summary.bursts > 0 && <div className="saas-security-warning"><AlertTriangle size={16} aria-hidden="true" /><span>{data.summary.bursts} groupe(s) de tentatives avec au moins 5 refus en 15 minutes.</span><button className="saas-secondary" type="button" onClick={() => choose("FAILED")}>Consulter</button></div>}
    {data && data.capture.dropped > 0 && <small role="status">La collecte a connu des interruptions ou une saturation depuis le dernier démarrage. Les chiffres peuvent être incomplets.</small>}
    <div className="saas-security-filters"><label>Période<select value={days} onChange={e => { setDays(e.target.value); setPage(1); }}><option value="1">24 heures</option><option value="7">7 jours</option><option value="30">30 jours</option></select></label><label>Événements<select value={kind} onChange={e => choose(e.target.value as EventFilter)}><option value="ALL">Tous</option><option value="ALERTS">À surveiller</option><option value="SUCCESS">Connexions réussies</option><option value="FAILED">Connexions refusées</option><option value="REVOKED">Déconnexions forcées</option><option value="MFA">Double authentification</option></select></label></div>
    <CrmSearch label="Rechercher une entreprise ou un compte" query={q} onSearch={value => { setQ(value); setPage(1); }} />
    <CrmLoad loading={query.isLoading} failed={query.isError} retry={() => void query.refetch()}>{!data?.items.length ? <p className="saas-empty">Aucun événement correspondant.</p> : <div className="saas-security-list">{data.items.map(row => { const alert = row.kind === "LOGIN_FAILED" || row.kind === "LOGIN_LIMITED" || row.unusualDevice; const Icon = alert ? AlertTriangle : row.kind === "SESSION_REVOKED" ? LogOut : row.kind.startsWith("MFA_") ? KeyRound : CheckCircle2; return <article key={row.id} className="saas-security-row"><div className="saas-security-row-main"><span className={`saas-security-icon${alert ? " is-warning" : ""}`}><Icon size={16} aria-hidden="true" /></span><div className="saas-security-row-copy"><strong>{labels[row.kind] ?? row.kind}</strong><small>{row.companyName ?? "Entreprise non attribuée"}{row.fullName ? ` · ${row.fullName}` : ""}</small>{row.device && <small>{row.device}{row.unusualDevice ? " · Environnement différent du dernier connu" : ""}</small>}{row.reason && <small>{reasons[row.reason] ?? row.reason}</small>}<small><Clock3 size={12} aria-hidden="true" /> {formattedDate(row.at)}</small></div>{row.tenantId && row.companyName && <CrmIcon icon={Building2} label={`Filtrer ${row.companyName}`} onClick={() => { setPage(1); onFilter({ id: row.tenantId!, name: row.companyName! }); }} />}</div></article>; })}</div>}
    {data && <CrmPageNav page={page} total={data.total} limit={data.limit} change={value => setPage(Math.min(value, 1000))} />}</CrmLoad>
    <small>Les signaux sont indicatifs, pas des preuves d’intrusion. Les limitateurs sont journalisés au maximum une fois par minute. Aucun mot de passe, code secret ni adresse IP brute n’est affiché.</small>
  </section>;
}

function Personal({ userKey }: { userKey: string }) {
  const { user, logout } = useAuth(), [mode, setMode] = useState<"enable" | "disable" | null>(null), [setup, setSetup] = useState<Setup | null>(null), [password, setPassword] = useState(""), [code, setCode] = useState(""), [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [notice, setNotice] = useState<Notice>(null), lock = useRef(false);
  const status = useQuery({ queryKey: ["saas", "security", userKey, "mfa"], queryFn: ({ signal }) => saasGet<MfaStatus>("/platform/security/mfa", signal), retry: false, staleTime: 15_000 });
  function cancel() { setMode(null); setSetup(null); setPassword(""); setCode(""); setConfirmed(false); }
  async function begin() {
    if (lock.current) return; lock.current = true; setBusy(true); setNotice(null);
    try { const response = await api.post<{ data: Setup }>("/saas/platform/security/mfa/setup", {}); setSetup(response.data.data); setMode("enable"); }
    catch (error) { setNotice({ error: true, text: getApiErrorMessage(error) }); }
    finally { lock.current = false; setBusy(false); }
  }
  async function copy(value: string) { try { await navigator.clipboard.writeText(value); setNotice({ error: false, text: "Copié. Conservez ces informations dans un espace privé." }); } catch { setNotice({ error: true, text: "Copie indisponible. Vous pouvez sélectionner le texte manuellement." }); } }
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!mode || !confirmed || !password || !code.trim() || lock.current || (mode === "enable" && !setup)) return;
    if (mode === "enable" && setup!.expiresAt <= Date.now()) { cancel(); setNotice({ error: true, text: "Configuration expirée. Recommencez l’activation." }); return; }
    lock.current = true; setBusy(true); setNotice(null);
    try { await saasPost(`/platform/security/mfa/${mode}`, mode === "enable" ? { setupToken: setup!.setupToken, password, code: code.trim(), savedRecoveryCodes: true } : { password, code: code.trim(), confirm: true }); cancel(); await logout(); }
    catch (error) { setPassword(""); setCode(""); setNotice({ error: true, text: getApiErrorMessage(error) }); }
    finally { lock.current = false; setBusy(false); }
  }
  return <section className="saas-card saas-stack saas-security-card"><div className="saas-section-heading"><div><h3>Double authentification (2FA)</h3><small>Protégez votre compte propriétaire.</small></div><ShieldCheck size={19} aria-hidden="true" /></div>
    <CrmNotice notice={notice} clear={() => setNotice(null)} />
    <CrmLoad loading={status.isLoading} failed={status.isError} retry={() => void status.refetch()}>{status.data && <>
      <div className="saas-security-status"><div><strong>{user?.fullName}</strong><small>{status.data.enabled ? `${status.data.remainingRecoveryCodes} code(s) de secours disponible(s)` : "Connexion avec mot de passe"}</small></div><span className={`saas-badge ${status.data.enabled ? "saas-owner-ok" : "saas-owner-warn"}`}>{status.data.enabled ? "Activée" : "Non activée"}</span></div>
      {!status.data.configured && <div className="saas-security-warning"><AlertTriangle size={16} aria-hidden="true" /><span>La clé serveur <code>AUTH_MFA_ENCRYPTION_KEY</code> doit être configurée avant l’activation. Utilisez la même clé sur les serveurs partageant la même base. Ne la communiquez jamais à vos clients.</span></div>}
      {!mode && <div className="saas-actions">{status.data.enabled ? <button type="button" className="saas-secondary" onClick={() => { setNotice(null); setMode("disable"); }}>Désactiver la 2FA</button> : <button type="button" className="saas-primary" disabled={busy || !status.data.configured} onClick={() => void begin()}><KeyRound size={15} aria-hidden="true" /> {busy ? "Préparation…" : "Activer la 2FA"}</button>}</div>}
      {mode && <form className="saas-inline-form saas-stack" onSubmit={submit}><div className="saas-section-heading"><strong>{mode === "enable" ? "Configurer votre application" : "Désactiver la double authentification"}</strong><CrmIcon icon={X} label="Annuler" disabled={busy} onClick={cancel} /></div>
      {mode === "enable" && setup && <><ol className="saas-security-steps"><li>Ouvrez votre application d’authentification sur votre téléphone et ajoutez un compte avec une clé manuelle.</li><li>Choisissez un code à durée limitée (TOTP, 6 chiffres, 30 secondes).</li></ol><div className="saas-security-key"><code>{setup.secret}</code><CrmIcon icon={Copy} label="Copier la clé d’authentification" onClick={() => void copy(setup.secret)} /></div><div className="saas-section-heading"><strong>Codes de secours</strong><CrmIcon icon={Copy} label="Copier les codes de secours" onClick={() => void copy(setup.recoveryCodes.join("\n"))} /></div><div className="saas-security-codes">{setup.recoveryCodes.map(value => <code key={value}>{value}</code>)}</div><small>Conservez ces codes hors de la plateforme. Ils ne seront plus affichés après l’activation. Chaque code est utilisable une seule fois.</small></>}
      <label>Mot de passe actuel<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required disabled={busy} /></label><label>{mode === "enable" ? "Code à 6 chiffres" : "Code de sécurité ou de secours"}<input autoComplete="one-time-code" inputMode={mode === "enable" ? "numeric" : "text"} maxLength={mode === "enable" ? 6 : 32} value={code} onChange={e => setCode(mode === "enable" ? e.target.value.replace(/\D/g, "").slice(0, 6) : e.target.value)} required disabled={busy} /></label><label className="saas-owner-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} /> {mode === "enable" ? "J’ai sauvegardé mes codes de secours" : "Je confirme la désactivation"}</label><small>Les sessions de votre compte seront révoquées. Vous devrez vous reconnecter ; attendez le prochain code après l’activation.</small><button className={mode === "enable" ? "saas-primary" : "saas-secondary"} type="submit" disabled={busy || !confirmed || !password || (mode === "enable" ? code.length !== 6 : !code.trim())}>{busy ? "Validation…" : mode === "enable" ? "Confirmer l’activation" : "Confirmer la désactivation"}</button></form>}
      </>}</CrmLoad>
  </section>;
}

export default function SaasSecurityPanel({ userKey, onCompany }: { userKey: string; onCompany: (id: string) => void }) {
  const [section, setSection] = useState<Section>("sessions"), [company, setCompany] = useState<CompanyFilter>(null);
  const tabs: { id: Section; label: string; icon: LucideIcon }[] = [{ id: "sessions", label: "Sessions", icon: Monitor }, { id: "events", label: "Journal", icon: History }, { id: "mfa", label: "Mon compte", icon: ShieldCheck }];
  return <section className="saas-security saas-stack"><header className="saas-card saas-section-heading"><div><h2>Centre de sécurité</h2><small>Sessions, événements et protection de votre compte.</small></div><ShieldCheck size={20} aria-hidden="true" /></header><nav aria-label="Centre de sécurité" className="saas-security-nav">{tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={section === id} onClick={() => setSection(id)}><Icon size={16} aria-hidden="true" /><span>{label}</span></button>)}</nav>
  {section !== "mfa" && company && <div className="saas-security-filter-chip"><Building2 size={14} aria-hidden="true" /><span>{company.name}</span><CrmIcon icon={X} label="Afficher toutes les entreprises" onClick={() => setCompany(null)} /></div>}
  {section === "sessions" ? <Sessions key={company?.id ?? "all"} userKey={userKey} company={company} onFilter={setCompany} onCompany={onCompany} /> : section === "events" ? <Events key={company?.id ?? "all"} userKey={userKey} company={company} onFilter={setCompany} /> : <Personal userKey={userKey} />}</section>;
}
