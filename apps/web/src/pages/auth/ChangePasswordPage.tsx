import { useState, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound, LockKeyhole, ShieldCheck, LogOut } from "lucide-react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../../features/auth/auth.context";
import { getApiErrorMessage } from "../../features/auth/auth.api";
import { passwordPolicyError } from "../../features/auth/password-policy";
import { useTenantSettings } from "../../features/settings/settings.context";
import AuthSubmitButton from "../../components/AuthSubmitButton";
import WorkspaceLoading from "../../components/WorkspaceLoading";
import "./change-password-page.css";

export default function ChangePasswordPage() {
  const { user, changePassword, logout } = useAuth();
  const { isLoading } = useTenantSettings();
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!user) return <Navigate to="/login" replace />;
  if (isLoading) return <WorkspaceLoading />;
  const required = user.mustChangePassword;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const invalid = passwordPolicyError(next) || (next !== confirmation ? "Les deux mots de passe ne correspondent pas." : null)
      || (next === current ? "Choisissez un mot de passe différent du mot de passe actuel." : null);
    if (invalid) { setError(invalid); return; }
    setError(null);
    setBusy(true);
    try {
      await changePassword({ currentPassword: current, newPassword: next });
      navigate("/dashboard", { replace: true });
    } catch (err) { setError(getApiErrorMessage(err)); }
    finally { setBusy(false); }
  }

  return <main className="rh-password-page">
    <section className="rh-password-card" aria-labelledby="rh-password-heading">
      <div className="rh-password-mark"><ShieldCheck size={22} aria-hidden="true" /></div>
      <h1 id="rh-password-heading">{required ? "Sécurisez votre compte" : "Modifier le mot de passe"}</h1>
      <p>{required ? "Choisissez un nouveau mot de passe avant d’accéder à votre espace RH." : "Vos autres sessions seront fermées après cette modification."}</p>
      <div className="rh-password-account">{user.email}</div>
      <form onSubmit={submit}>
        <label htmlFor="rh-password-current">Mot de passe actuel</label>
        <div className="rh-password-input"><LockKeyhole size={16} aria-hidden="true"/><input id="rh-password-current" type={visible ? "text" : "password"} value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" required disabled={busy}/></div>
        <label htmlFor="rh-password-next">Nouveau mot de passe</label>
        <div className="rh-password-input"><LockKeyhole size={16} aria-hidden="true"/><input id="rh-password-next" type={visible ? "text" : "password"} value={next} onChange={e => setNext(e.target.value)} autoComplete="new-password" minLength={12} required disabled={busy}/><button type="button" onClick={() => setVisible(v => !v)} aria-label={visible ? "Masquer les mots de passe" : "Afficher les mots de passe"} title={visible ? "Masquer les mots de passe" : "Afficher les mots de passe"}>{visible ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div>
        <small>12 caractères minimum. Préférez une phrase de passe unique, jusqu’à 72 octets UTF-8.</small>
        <label htmlFor="rh-password-confirmation">Confirmer le nouveau mot de passe</label>
        <div className="rh-password-input"><LockKeyhole size={16} aria-hidden="true"/><input id="rh-password-confirmation" type={visible ? "text" : "password"} value={confirmation} onChange={e => setConfirmation(e.target.value)} autoComplete="new-password" required disabled={busy}/></div>
        {error && <div className="rh-password-error" role="alert">{error}</div>}
        <AuthSubmitButton
          label="Enregistrer le mot de passe"
          pendingLabel="Enregistrement…"
          icon={KeyRound}
          busy={busy}
        />
      </form>
      {required ? <button type="button" className="rh-password-secondary" disabled={busy} onClick={() => { void logout().catch(() => {}).finally(() => navigate("/login", { replace: true })); }}><LogOut size={15}/> Se déconnecter</button> : <button type="button" className="rh-password-secondary" disabled={busy} onClick={() => navigate("/dashboard")}>Retour à mon espace</button>}
    </section>
  </main>;
}
