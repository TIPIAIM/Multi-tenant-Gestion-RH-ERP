import { LockKeyhole, LogOut, RefreshCw, ShieldCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../features/auth/auth.context";
import { useTenantSettings } from "../../features/settings/settings.context";
import { appearanceVariables } from "../../features/settings/settings.appearance";
import { useSaasAccount } from "../../features/saas/saas-api";
import "./saas-page.css";

export default function SaasRestrictedPage() {
  const { logout } = useAuth();
  const { settings } = useTenantSettings();
  const account = useSaasAccount();
  const navigate = useNavigate();
  return <main className="saas-page saas-page--standalone" style={settings ? appearanceVariables(settings.branding) : undefined} aria-label="Accès restreint">
    <header className="saas-header"><div className="saas-header-title"><div className="saas-header-icon"><LockKeyhole size={16} aria-hidden="true" /></div><h1>Accès restreint</h1></div>
      <button type="button" className="saas-icon-btn" aria-label="Se déconnecter" title="Se déconnecter" onClick={() => void logout()}><LogOut size={16} aria-hidden="true" /></button></header>
    <div className="saas-content"><section className="saas-card saas-stack"><h2>Aucun module disponible</h2><p>Les autorisations actuelles de votre entreprise ne permettent pas d'accéder aux modules. Contactez votre administrateur ou le propriétaire pour rétablir vos accès.</p>
      {account.data?.supportContact && <small>Assistance : {account.data.supportContact}</small>}
      <button type="button" className="saas-secondary" onClick={() => navigate("/confidentialite")}><ShieldCheck size={15} aria-hidden="true" /> Confidentialité et données personnelles</button>
      <div className="saas-form-footer saas-form-footer--end"><button type="button" className="saas-secondary" disabled={account.isFetching} onClick={() => void account.refetch()}><RefreshCw size={16} aria-hidden="true" /> Actualiser les accès</button></div>
    </section></div>
  </main>;
}
