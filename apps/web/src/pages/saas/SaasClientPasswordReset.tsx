import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, KeyRound, X } from "lucide-react";
import { api } from "../../lib/api";
import { saasGet } from "../../features/saas/saas-api";
import { CrmIcon } from "./SaasCrmUi";

type Props = {
  company: { id: string; name: string; slug: string };
  account: { id: string; fullName: string; email: string };
  ownerKey: string;
  onClose: () => void;
  onSuccess: () => void;
};
type Result = { temporaryPassword: string; revokedSessions: number };

export default function SaasClientPasswordReset({ company, account, ownerKey, onClose, onSuccess }: Props) {
  const titleId = useId(), temporaryId = useId(), dialog = useRef<HTMLDialogElement>(null), lock = useRef(false);
  const [reason, setReason] = useState(""), [password, setPassword] = useState(""), [code, setCode] = useState(""), [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [result, setResult] = useState<Result | null>(null), [copyStatus, setCopyStatus] = useState("");
  const mfa = useQuery({ queryKey: ["saas", "client-password-reset", ownerKey, "mfa"], queryFn: ({ signal }) => saasGet<{ enabled: boolean }>("/platform/security/mfa", signal), retry: false, staleTime: 0 });
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);
  const close = () => { if (!lock.current) { setPassword(""); setCode(""); setResult(null); onClose(); } };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !mfa.data || mfa.isFetching || mfa.isError || !password || !confirm || reason.trim().length < 3 || (mfa.data.enabled && !code.trim())) return;
    lock.current = true; setBusy(true); setError("");
    try {
      // Do not retain the temporary password in the shared React Query cache.
      const response = await api.post<{ data: Result }>(`/saas/platform/access/${company.id}/users/${account.id}/reset-password`, { reason: reason.trim(), password, ...(mfa.data.enabled ? { code: code.trim() } : {}), confirm: true });
      setResult(response.data.data); setReason(""); setConfirm(false); onSuccess();
    } catch (err) {
      const detail = (err as { response?: { data?: { error?: { code?: string; message?: string } } } })?.response?.data?.error;
      setError(detail?.message ?? "La réinitialisation n’a pas pu être confirmée. Vérifiez le journal avant de réessayer.");
      if (detail?.code === "AUTH_SECOND_FACTOR_REQUIRED") void mfa.refetch();
    } finally { setPassword(""); setCode(""); lock.current = false; setBusy(false); }
  }
  async function copy() {
    if (!result) return;
    try { await navigator.clipboard.writeText(result.temporaryPassword); setCopyStatus("Mot de passe copié. Transmettez-le par un canal sécurisé."); }
    catch { setCopyStatus("Sélectionnez et copiez le mot de passe manuellement."); }
  }
  return <dialog ref={dialog} className="saas-client-password-dialog" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); close(); }}>
    <div className="saas-stack">
      <header className="saas-section-heading"><h3 id={titleId}><KeyRound size={17} aria-hidden="true" /> Réinitialiser le mot de passe</h3><CrmIcon icon={X} label="Fermer" disabled={busy} onClick={close} /></header>
      <div className="saas-access-copy"><div><strong>{account.fullName}</strong><small>{account.email} · {company.name}</small></div></div>
      {result ? <div className="saas-stack">
        <p role="status" className="saas-owner-ok saas-password-feedback">Mot de passe réinitialisé. {result.revokedSessions} session(s) révoquée(s).</p>
        <div className="saas-stack"><label htmlFor={temporaryId}>Mot de passe provisoire (affiché uniquement maintenant)</label><div className="saas-password-value"><input id={temporaryId} readOnly value={result.temporaryPassword} autoComplete="off" onFocus={event => event.currentTarget.select()} /><CrmIcon icon={Copy} label="Copier le mot de passe provisoire" onClick={() => void copy()} /></div></div>
        {copyStatus && <small role="status">{copyStatus}</small>}
        <small>Transmettez-le uniquement à l'administrateur dont vous avez vérifié l'identité. Il devra le remplacer à sa prochaine connexion. La double authentification reste active si elle était configurée.</small>
        <button type="button" className="saas-primary" onClick={close}>Terminer</button>
      </div> : <form className="saas-stack" onSubmit={submit}>
        <small>Vérifiez l'identité et la demande du client. L'ancien mot de passe sera invalidé et les sessions de cet administrateur seront révoquées.</small>
        {error && <p role="alert" className="saas-alert">{error}</p>}
        <label>Motif de la demande<input value={reason} onChange={event => setReason(event.target.value)} minLength={3} maxLength={250} required disabled={busy} placeholder="Ex. : oubli confirmé par le client" /><small>N'indiquez aucun mot de passe dans le motif.</small></label>
        <label>Votre mot de passe propriétaire<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} maxLength={1024} required disabled={busy} /></label>
        {mfa.isFetching && <small role="status">Vérification de votre double authentification…</small>}
        {mfa.isError && <p role="alert">Vérification de sécurité indisponible. <button className="saas-secondary" type="button" onClick={() => void mfa.refetch()}>Réessayer</button></p>}
        {mfa.data?.enabled && <label>Votre code d'authentification ou de secours<input autoComplete="one-time-code" value={code} maxLength={32} onChange={event => setCode(event.target.value)} required disabled={busy} /></label>}
        <label className="saas-owner-confirm"><input type="checkbox" checked={confirm} onChange={event => setConfirm(event.target.checked)} disabled={busy} required /> Je confirme la demande de cet administrateur et la fermeture de ses sessions.</label>
        <div className="saas-actions"><button type="button" className="saas-secondary" onClick={close} disabled={busy}>Annuler</button><button type="submit" className="saas-primary" disabled={busy || !mfa.data || mfa.isFetching || mfa.isError || !password || !confirm || reason.trim().length < 3 || Boolean(mfa.data.enabled && !code.trim())}>{busy ? "Réinitialisation…" : "Confirmer la réinitialisation"}</button></div>
      </form>}
    </div>
  </dialog>;
}
