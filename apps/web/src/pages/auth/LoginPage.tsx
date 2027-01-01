import { useTenantSettings } from "../../features/settings/settings.context";
import mascot from "../../assets/plateforme-rh-mascotte.webp";
import AuthSubmitButton from "../../components/AuthSubmitButton";
import { Link, useNavigate } from "react-router-dom";

import {
    useState,
    type ChangeEvent,
    type FormEvent,
  } from "react";
  import { useMutation } from "@tanstack/react-query";
  import {
    AlertCircle,
    LogIn,
    Eye,
    EyeOff,
    LockKeyhole,
    Mail,
    ShieldCheck,
  } from "lucide-react";
  import { getApiErrorCode, getApiErrorMessage } from "../../features/auth/auth.api";
  import { useAuth } from "../../features/auth/auth.context";
  import type { LoginInput } from "../../features/auth/auth.types";
  import "./login-page.css";
import TenantSelectionBootstrap from "../../features/tenant-registration/TenantSelectionBootstrap";
  //TenantSelectionBootstrap
  export default function LoginPage() {
    const { login } = useAuth();
    const { settings } = useTenantSettings();
    const navigate = useNavigate();
    const [formData, setFormData] = useState<LoginInput>({
      email: "",
      password: "",
    });
  
    const [showPassword, setShowPassword] = useState(false);
    const [needsCode, setNeedsCode] = useState(false);
    const [recoveryMode, setRecoveryMode] = useState(false);
    const fieldsReady = Boolean(formData.email.trim() && formData.password && (!needsCode || formData.verificationCode?.trim()));
  
    const loginMutation = useMutation({
        mutationFn: login,
        onSuccess: () => {
          navigate("/dashboard", { replace: true });
        },
      });
  
    function handleChange(
      event: ChangeEvent<HTMLInputElement>,
    ): void {
      const { name, value } = event.target;
      if (name === "email") { setNeedsCode(false); setRecoveryMode(false); loginMutation.reset(); }
  
      setFormData((currentValue) => ({
        ...currentValue,
        [name]: value,
        ...(name === "email" ? { verificationCode: "" } : {}),
      }));
    }
  
    async function handleSubmit(
      event: FormEvent<HTMLFormElement>,
    ): Promise<void> {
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
        if (["AUTH_SECOND_FACTOR_REQUIRED", "AUTH_SECOND_FACTOR_INVALID"].includes(getApiErrorCode(error) ?? "")) { setNeedsCode(true); setFormData(current => ({ ...current, verificationCode: "" })); }
      }
    }
  
    const errorMessage = loginMutation.isError
      ? getApiErrorMessage(loginMutation.error)
      : null;
  
    return (
      <main className="auth-page">
        <section className="auth-layout">
          <aside className="auth-brand-panel">
            <div className="brand-panel-content">
              {settings?.branding.logoUrl && <img className="auth-tenant-logo" src={settings.branding.logoUrl} alt={`Logo de ${settings.institution.shortName}`} />}
              <div className="auth-mascot-stage" aria-hidden="true">
                <img src={mascot} alt="" width="300" height="300" />
              </div>
              <div className="brand-copy">
                <h1>{settings?.institution.shortName || "Votre espace RH"}</h1>
                <p>Moins d’administratif. Plus d’humain.</p>
                <small className="auth-mascot-caption">Axolotl · votre compagnon RH</small>
              </div>
            </div>
  
            <div className="brand-decoration brand-decoration-one" />
            <div className="brand-decoration brand-decoration-two" />
          </aside>
  
          <section className="auth-form-panel">
            <div className="auth-form-wrapper">
              <div className="form-heading">
                <h2>Connexion à votre espace</h2>
              </div>
  
              {errorMessage && getApiErrorCode(loginMutation.error) !== "AUTH_SECOND_FACTOR_REQUIRED" && (
                <div
                  className="form-feedback error"
                  role="alert"
                  aria-live="assertive"
                >
                  <AlertCircle size={19} />
                  <span>{errorMessage}</span>
                </div>
              )}
  
              <form
                className="login-form"
                data-fields-ready={fieldsReady}
                onSubmit={handleSubmit}
                noValidate
              >
                <div className="form-field">
                  <label htmlFor="email">
                    Adresse email professionnelle
                  </label>
  
                  <div className="input-wrapper">
                    <Mail className="login-field-icon" size={19} aria-hidden="true" />
  
                    <input
                      id="email"
                      name="email"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      placeholder="nom@gn.com"
                      value={formData.email}
                      onChange={handleChange}
                      disabled={loginMutation.isPending}
                      required
                    />
                  </div>
                </div>
  
                <div className="form-field">
                  <label htmlFor="password">Mot de passe</label>
  
                  <div className="input-wrapper password-wrapper">
                    <LockKeyhole className="login-field-icon" size={19} aria-hidden="true" />
  
                    <input
                      id="password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      placeholder="Votre mot de passe"
                      value={formData.password}
                      onChange={handleChange}
                      disabled={loginMutation.isPending}
                      required
                    />
  
                    <button
                      className="password-toggle"
                      type="button"
                      onClick={() =>
                        setShowPassword((currentValue) => !currentValue)
                      }
                      aria-label={
                        showPassword
                          ? "Masquer le mot de passe"
                          : "Afficher le mot de passe"
                      }
                    >
                      {showPassword ? (
                        <EyeOff size={19} />
                      ) : (
                        <Eye size={19} />
                      )}
                    </button>
                  </div>
                </div>
  
                {needsCode && <div className="form-field auth-mfa-field"><label htmlFor="verificationCode">{recoveryMode ? "Code de secours" : "Code de sécurité"}</label><div className="input-wrapper"><ShieldCheck size={17} className="login-field-icon" aria-hidden="true" /><input id="verificationCode" name="verificationCode" type="text" inputMode={recoveryMode ? "text" : "numeric"} autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={recoveryMode ? 32 : 6} value={formData.verificationCode ?? ""} placeholder={recoveryMode ? "Votre code de secours" : "6 chiffres"} disabled={loginMutation.isPending} onChange={event => setFormData(current => ({ ...current, verificationCode: recoveryMode ? event.target.value : event.target.value.replace(/\D/g, "").slice(0, 6) }))} required /></div><small>{recoveryMode ? "Chaque code est utilisable une seule fois." : "Ouvrez votre application d’authentification."}</small><button type="button" className="auth-mfa-switch" disabled={loginMutation.isPending} onClick={() => { setRecoveryMode(value => !value); setFormData(current => ({ ...current, verificationCode: "" })); loginMutation.reset(); }}>{recoveryMode ? "Utiliser le code à 6 chiffres" : "Utiliser un code de secours"}</button></div>}
                <AuthSubmitButton
                  label="Se connecter"
                  pendingLabel="Connexion sécurisée…"
                  icon={LogIn}
                  busy={loginMutation.isPending}
                  disabled={!fieldsReady}
                />
                <TenantSelectionBootstrap />
              </form>
  
              <div className="auth-security-note">
                <ShieldCheck size={18} />
                <p>
                  Cet accès est réservé aux utilisateurs autorisés de votre organisation.
                </p>
              </div>
  
              <p className="auth-footer">
                {settings?.branding.appName ?? "Plateforme RH"} · Espace sécurisé
              </p>
              <nav className="auth-public-links" aria-label="Site public"><Link to="/">Accueil</Link><Link to="/register">Créer mon entreprise</Link></nav>
            </div>
          </section>
       

        </section>
      </main>
    );
  }
