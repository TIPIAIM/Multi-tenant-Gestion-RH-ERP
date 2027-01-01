import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, KeyRound, LockKeyhole, LockKeyholeOpen, Search, ShieldCheck, UserRound, X } from "lucide-react";
import { useAuth } from "../../features/auth/auth.context";
import { dateLabel, saasGet, saasPost, type ClientDetail } from "../../features/saas/saas-api";
import { CrmIcon, CrmPageNav } from "./SaasCrmUi";
import SaasClientPasswordReset from "./SaasClientPasswordReset";
import "./saas-owner-controls.css";

type Access = { blocked: boolean; revision: number };
type Account = Access & { id: string; fullName: string; email: string; role: string; isActive: boolean; lastLoginAt: string | null };
type Company = Access & { id: string; name: string; slug: string; status: string };
type Data = { company: Company; items: Account[]; total: number; blockedUsers: number; page: number; limit: number };
type Change = { target: "company" | "user"; id: string; name: string; blocked: boolean; revision: number };
type Filter = "ALL" | "BLOCKED" | "ALLOWED" | "INACTIVE";
const roleLabels: Record<string, string> = { TENANT_ADMIN: "Administrateur", DIRECTION: "Direction", RH_MANAGER: "RH", SERVICE_MANAGER: "Responsable", AGENT: "Agent" };
const errorMessage = (error: unknown) => (error as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "L'opération n'a pas pu être confirmée. Actualisez la fiche.";

export default function SaasPlatformAccessPanel({ client }: { client: ClientDetail }) {
  const { user } = useAuth(), queryClient = useQueryClient();
  const [open, setOpen] = useState(false), [search, setSearch] = useState(""), [q, setQ] = useState(""), [filter, setFilter] = useState<Filter>("ALL"), [page, setPage] = useState(1);
  const [change, setChange] = useState<Change | null>(null), [reason, setReason] = useState(""), [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false);
  const [resetAccount, setResetAccount] = useState<Account | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null), lock = useRef(false);
  const path = `/platform/access/${client.id}`, prefix = ["saas", "platform-access", user?.tenantId, user?.id, client.id] as const;
  const list = useQuery({ queryKey: [...prefix, page, q, filter], queryFn: ({ signal }) => saasGet<Data>(`${path}?page=${page}&q=${encodeURIComponent(q)}&state=${filter}`, signal), enabled: open, retry: false, staleTime: 10_000 });
  const company = list.data?.company;
  const clear = () => { setChange(null); setReason(""); setConfirm(false); };
  const prepare = (target: Change["target"], item: Access & { id: string }, name: string) => { setNotice(null); setReason(""); setConfirm(false); setChange({ target, id: item.id, name, blocked: !item.blocked, revision: item.revision }); };
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!change || !confirm || reason.trim().length < 3 || lock.current) return;
    lock.current = true; setBusy(true); setNotice(null);
    try {
      await saasPost(`${path}/${change.target === "company" ? "company" : `users/${change.id}`}`, { blocked: change.blocked, revision: change.revision, confirm: true, reason: reason.trim() });
      setNotice({ error: false, text: change.blocked ? "Accès bloqué. Les sessions existantes ont été révoquées." : "Restriction propriétaire levée. Les autres autorisations restent inchangées." });
      clear(); await Promise.all([queryClient.invalidateQueries({ queryKey: prefix }), queryClient.invalidateQueries({ queryKey: ["saas", "clients"] }), queryClient.invalidateQueries({ queryKey: ["saas", "client"] })]);
    } catch (error) { setNotice({ error: true, text: errorMessage(error) }); await queryClient.invalidateQueries({ queryKey: prefix }); clear(); }
    finally { lock.current = false; setBusy(false); }
  }
  return <details className="saas-card saas-disclosure saas-owner-control" open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary><ShieldCheck size={16} aria-hidden="true" /> Accès à la plateforme</summary>
    {open && <div className="saas-stack">{notice && <p role={notice.error ? "alert" : "status"} className={notice.error ? "saas-alert" : "saas-muted"}>{notice.text}</p>}
      {list.isLoading ? <small role="status">Chargement…</small> : list.isError ? <p role="alert">Accès indisponibles. <button type="button" className="saas-secondary" onClick={() => void list.refetch()}>Réessayer</button></p> : company && <>
        <div className="saas-access-company"><div className="saas-access-copy"><Building2 size={18} aria-hidden="true" /><div><strong>{company.name}</strong><small>{company.blocked ? "Toutes les connexions sont bloquées" : company.status === "ACTIVE" ? "Aucune restriction propriétaire" : `Statut de l'entreprise : ${company.status}`}</small></div></div><button type="button" className={company.blocked ? "saas-primary" : "saas-secondary saas-danger"} disabled={busy || company.status === "ARCHIVED"} onClick={() => prepare("company", company, company.name)}>{company.blocked ? <LockKeyholeOpen size={15} aria-hidden="true" /> : <LockKeyhole size={15} aria-hidden="true" />}{company.blocked ? "Lever le blocage" : "Bloquer l'entreprise"}</button></div>
        <small>Le blocage est indépendant de la licence, de la facturation et des quotas. Les comptes et données restent conservés.</small>
        {change && <form className="saas-inline-form saas-stack" onSubmit={submit}><div className="saas-section-heading"><strong>{change.blocked ? "Bloquer" : "Lever le blocage"} : {change.name}</strong><CrmIcon icon={X} label="Annuler" disabled={busy} onClick={clear} /></div><label>Motif interne<input required minLength={3} maxLength={250} value={reason} onChange={event => setReason(event.target.value)} /></label><label className="saas-owner-confirm"><input type="checkbox" checked={confirm} onChange={event => setConfirm(event.target.checked)} /> {change.blocked ? "Je confirme le blocage et la révocation des sessions concernées." : "Je confirme la levée de la restriction propriétaire, sans modifier les autres droits."}</label><div className="saas-actions"><button type="submit" className={change.blocked ? "saas-secondary saas-danger" : "saas-primary"} disabled={busy || !confirm || reason.trim().length < 3}>{change.blocked ? "Confirmer le blocage" : "Confirmer la réactivation"}</button></div></form>}
        <div className="saas-section-heading"><h3>Utilisateurs de l'entreprise</h3><span className="saas-badge">{list.data?.blockedUsers ?? 0} bloqué(s)</span></div>
        {company.blocked && <small role="status">Le blocage général prévaut sur les autorisations individuelles.</small>}
        <form className="saas-owner-filters" onSubmit={event => { event.preventDefault(); setQ(search.trim()); setPage(1); }}><label>Accès<select value={filter} onChange={event => { setFilter(event.target.value as Filter); setPage(1); }}><option value="ALL">Tous</option><option value="BLOCKED">Bloqués par le propriétaire</option><option value="ALLOWED">Comptes actifs non bloqués</option><option value="INACTIVE">Inactifs côté RH</option></select></label><label>Rechercher<input maxLength={80} placeholder="Nom ou e-mail" value={search} onChange={event => setSearch(event.target.value)} /></label><button type="submit" className="saas-icon-btn" title="Rechercher" aria-label="Rechercher"><Search size={16} aria-hidden="true" /></button></form>
        {!list.data?.items.length ? <small>Aucun utilisateur correspondant.</small> : list.data.items.map(account => <article key={account.id} className="saas-owner-row"><div className="saas-access-copy"><UserRound size={17} aria-hidden="true" /><div><strong>{account.fullName}</strong><small>{account.email} · {roleLabels[account.role] ?? account.role}</small><small>Dernière connexion : {dateLabel(account.lastLoginAt)}</small></div></div><div className="saas-owner-row-side"><span className={`saas-badge ${account.blocked || company.blocked ? "saas-owner-danger" : !account.isActive ? "saas-owner-neutral" : "saas-owner-ok"}`}>{account.blocked ? "Bloqué par le propriétaire" : !account.isActive ? "Inactif côté RH" : company.blocked ? "Entreprise bloquée" : "Non bloqué"}</span>{account.role === "TENANT_ADMIN" && <CrmIcon icon={KeyRound} label={`Réinitialiser le mot de passe de ${account.fullName}`} disabled={busy || !account.isActive || account.blocked || company.blocked || company.status !== "ACTIVE"} onClick={() => { clear(); setNotice(null); setResetAccount(account); }} />}<CrmIcon icon={account.blocked ? LockKeyholeOpen : LockKeyhole} label={account.blocked ? `Lever le blocage de ${account.fullName}` : `Bloquer ${account.fullName}`} disabled={busy || company.status === "ARCHIVED"} onClick={() => prepare("user", account, account.fullName)} /></div></article>)}
        {list.data && <CrmPageNav page={page} total={list.data.total} limit={list.data.limit} change={setPage} />}
        {resetAccount && user && <SaasClientPasswordReset company={company} account={resetAccount} ownerKey={`${user.tenantId}:${user.id}`} onClose={() => setResetAccount(null)} onSuccess={() => { setNotice({ error: false, text: "Mot de passe provisoire généré. Changement obligatoire à la prochaine connexion." }); void queryClient.invalidateQueries({ queryKey: prefix }); void queryClient.invalidateQueries({ queryKey: ["saas", "client"] }); }} />}
      </>}
    </div>}</details>;
}
