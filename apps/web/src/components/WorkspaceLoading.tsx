import mascot from "../assets/plateforme-rh-mascotte.webp";
import { LogOut, RefreshCw } from "lucide-react";
import "./workspace-loading.css";

export default function WorkspaceLoading({
  onRetry,
  onSignOut,
  embedded = false,
}: {
  onRetry?: () => void;
  onSignOut?: () => void;
  embedded?: boolean;
}) {
  const Container = embedded ? "div" : "main";
  return (
    <Container className={embedded ? "workspace-launch workspace-launch-embedded" : "workspace-launch"}>
      <div className="workspace-launch-content">
        <div className="workspace-launch-art" aria-hidden="true">
          <img className="workspace-launch-mascot" src={mascot} alt="" width="120" height="120" fetchPriority="high" />
        </div>
        <h1>RH Plateforme</h1>
        {onRetry ? (
          <>
            <p role="alert">L’apparence de votre entreprise est momentanément indisponible.</p>
            <div className="workspace-launch-actions">
              <button type="button" onClick={onRetry}><RefreshCw size={16} aria-hidden="true"/>Réessayer</button>
              {onSignOut && <button type="button" onClick={onSignOut}><LogOut size={16} aria-hidden="true"/>Se déconnecter</button>}
            </div>
          </>
        ) : (
          <div className="workspace-launch-progress" role="status">
            <p>Chargement de votre espace…</p>
            <div className="workspace-launch-track" aria-hidden="true" />
          </div>
        )}
      </div>
    </Container>
  );
}
