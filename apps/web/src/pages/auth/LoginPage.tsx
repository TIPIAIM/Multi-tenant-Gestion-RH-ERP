import { useState, type ChangeEvent, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertCircle, ArrowUpRight, Building2, ChevronDown, CircleHelp, Eye, EyeOff,
  House, LockKeyhole, LogIn, Mail, ShieldCheck,
} from "lucide-react";
import { useTenantSettings } from "../../features/settings/settings.context";
import { getApiErrorCode, getApiErrorMessage } from "../../features/auth/auth.api";
import { useAuth } from "../../features/auth/auth.context";
import type { LoginInput } from "../../features/auth/auth.types";
import TenantSelectionBootstrap from "../../features/tenant-registration/TenantSelectionBootstrap";
import AuthSubmitButton from "../../components/AuthSubmitButton";
import mascot from "../../assets/plateforme-rh-mascotte.webp";
import "./login-page.css";
import "./login-identity.css";

export default function LoginPage() {
  const { login } = useAuth();
  const { settings } = useTenantSettings();
  const navigate = useNavigate();
  const organizationName = settings?.institution.shortName?.trim();
  const organizationLogo = settings?.branding.logoUrl;
  const [formData, setFormData] = useState<LoginInput>({ email: "", password: "" });
  const [showPassword, setShowPassword] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const fieldsReady = Boolean(formData.email.trim() && formData.password && (!needsCode || formData.verificationCode?.trim()));

  const loginMutation = useMutation({
    mutationFn: login,
    onSuccess: () => { navigate("/dashboard", { replace: true }); },
  });

  function handleChange(event: ChangeEvent<HTMLInputElement>): void {
    const { name, value } = event.target;
    if (name === "email") {
      setNeedsCode(false);
      setRecoveryMode(false);
      loginMutation.reset();
    }
    setFormData(current => ({ ...current, [name]: value, ...(name === "email" ? { verificationCode: "" } : {}) }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!fieldsReady || loginMutation.isPending) return;
    loginMutation.reset();
    try {
      await loginMutation.mutateAsync({
        email: formData.email.trim().toLowerCase(),
        password: formData.password,
        ...(needsCode ? { verificationCode: formData.verificationCode } : {}),
      });
    } catch (error) {
      if (["AUTH_SECOND_FACTOR_REQUIRED", "AUTH_SECOND_FACTOR_INVALID"].includes(getApiErrorCode(error) ?? "")) {
        setNeedsCode(true);
        setFormData(current => ({ ...current, verificationCode: "" }));
      }
    }
  }

  const errorMessage = loginMutation.isError ? getApiErrorMessage(loginMutation.error) : null;

  return (
    <main className="auth-page rh-sign-in">
      <header className="rh-signin-topbar">
        <Link to="/" className="rh-signin-brand" aria-label="RH Plateforme, accueil">
          <img src={mascot} alt="" width={48} height={48} />
          <span>RH Plateforme</span>
        </Link>
        <nav className="rh-signin-nav" aria-label="Navigation publique">
          <Link to="/" className="rh-signin-home" aria-label="Accueil" title="Accueil"><House size={18} aria-hidden="true"/><span>Accueil</span></Link>
          <Link to="/register" className="rh-signin-register" aria-label="Créer mon entreprise"><Building2 size={17} aria-hidden="true"/><span>Créer mon entreprise</span><ArrowUpRight size={15} aria-hidden="true"/></Link>
        </nav>
      </header>

      <section className="auth-layout" aria-label="Accès à la plateforme">
        <section className="auth-form-panel" aria-labelledby="rh-signin-title">
          <div className="auth-form-wrapper">
            <div className="form-heading">
              <span className="rh-signin-heading-icon" aria-hidden="true"><LockKeyhole size={23}/></span>
              <h1 id="rh-signin-title">Connexion</h1>
              <p>Connectez-vous avec votre compte professionnel.</p>
            </div>

            {(organizationName || organizationLogo) && <div className="rh-signin-tenant">
              <span className="rh-signin-tenant-mark">{organizationLogo ? <img src={organizationLogo} alt=""/> : <Building2 size={18} aria-hidden="true"/>}</span>
              <div><small>Votre organisation</small><strong>{organizationName || "Espace entreprise"}</strong></div>
            </div>}

            {errorMessage && getApiErrorCode(loginMutation.error) !== "AUTH_SECOND_FACTOR_REQUIRED" && (
              <div className="form-feedback error" role="alert" aria-live="assertive">
                <AlertCircle size={19} aria-hidden="true"/><span>{errorMessage}</span>
              </div>
            )}

            <form className="login-form" data-fields-ready={fieldsReady} onSubmit={handleSubmit} noValidate>
              <div className="form-field">
                <label htmlFor="email">Adresse e-mail professionnelle</label>
                <div className="input-wrapper">
                  <Mail className="login-field-icon" size={19} aria-hidden="true"/>
                  <input id="email" name="email" type="email" inputMode="email" autoComplete="email" placeholder="vous@entreprise.com" value={formData.email} onChange={handleChange} disabled={loginMutation.isPending} required/>
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="password">Mot de passe</label>
                <div className="input-wrapper password-wrapper">
                  <LockKeyhole className="login-field-icon" size={19} aria-hidden="true"/>
                  <input id="password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" placeholder="Votre mot de passe" value={formData.password} onChange={handleChange} disabled={loginMutation.isPending} required/>
                  <button className="password-toggle" type="button" disabled={loginMutation.isPending} onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"} title={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"}>
                    {showPassword ? <EyeOff size={19} aria-hidden="true"/> : <Eye size={19} aria-hidden="true"/>}
                  </button>
                </div>
              </div>

              {needsCode && <div className="form-field auth-mfa-field">
                <div className="rh-signin-mfa-heading"><ShieldCheck size={17} aria-hidden="true"/><strong>Vérification en deux étapes</strong></div>
                <label htmlFor="verificationCode">{recoveryMode ? "Code de secours" : "Code de sécurité"}</label>
                <div className="input-wrapper">
                  <ShieldCheck size={17} className="login-field-icon" aria-hidden="true"/>
                  <input id="verificationCode" name="verificationCode" type="text" inputMode={recoveryMode ? "text" : "numeric"} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={recoveryMode ? 32 : 6} value={formData.verificationCode ?? ""} placeholder={recoveryMode ? "Votre code de secours" : "6 chiffres"} disabled={loginMutation.isPending} onChange={event => setFormData(current => ({ ...current, verificationCode: recoveryMode ? event.target.value : event.target.value.replace(/\D/g, "").slice(0, 6) }))} required autoFocus/>
                </div>
                <small>{recoveryMode ? "Chaque code est utilisable une seule fois." : "Ouvrez votre application d'authentification."}</small>
                <button type="button" className="auth-mfa-switch" disabled={loginMutation.isPending} onClick={() => { setRecoveryMode(value => !value); setFormData(current => ({ ...current, verificationCode: "" })); loginMutation.reset(); }}>{recoveryMode ? "Utiliser le code à 6 chiffres" : "Utiliser un code de secours"}</button>
              </div>}

              <AuthSubmitButton label={needsCode ? "Valider et se connecter" : "Se connecter"} pendingLabel="Connexion sécurisée…" icon={LogIn} busy={loginMutation.isPending} disabled={!fieldsReady}/>
              <TenantSelectionBootstrap/>
            </form>

            <details className="rh-signin-help">
              <summary><CircleHelp size={16} aria-hidden="true"/><span>Mot de passe oublié ?</span><ChevronDown size={15} aria-hidden="true"/></summary>
              <div><p>Contactez l'administrateur de votre organisation. Si vous êtes l'administrateur principal, vous pouvez demander l'assistance de RH Plateforme depuis la page d'accueil.</p><a href="/#contact">Contacter l'assistance <ArrowUpRight size={14} aria-hidden="true"/></a></div>
            </details>

            <div className="auth-security-note"><ShieldCheck size={16} aria-hidden="true"/><p>Accès réservé aux utilisateurs autorisés.</p></div>
            <Link to="/register" className="rh-signin-register-mobile"><Building2 size={17} aria-hidden="true"/> Créer mon entreprise <ArrowUpRight size={15} aria-hidden="true"/></Link>
          </div>
        </section>

        <aside className="rh-signin-context" aria-label="Votre espace RH">
          <div className="rh-signin-context-copy">
            <h2>Votre espace de travail.</h2>
            <p>Vos équipes et vos outils RH, au même endroit.</p>
          </div>
          <div className="rh-signin-art" aria-hidden="true"><img src={mascot} alt="" width={640} height={640}/></div>
        </aside>
      </section>
    </main>
  );
}
