import mascot from "../assets/plateforme-rh-mascotte.webp";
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
          <div className="workspace-launch-orbit" />
          <div className="workspace-launch-sparkles"><i /><i /><i /></div>
          <div className="workspace-launch-walker">
            <div className="workspace-launch-footfall" />
            <img className="workspace-launch-mascot" src={mascot} alt="" width="224" height="224" fetchPriority="high" />
          </div>
        </div>
        <p className="workspace-launch-intro">Axolotl · votre compagnon RH</p>
        <h1>Moins d’administratif. <span>Plus d’humain.</span></h1>
        {onRetry ? (
          <>
            <p role="alert">L’apparence de votre entreprise est momentanément indisponible.</p>
            <div className="workspace-launch-actions">
              <button type="button" onClick={onRetry}>Réessayer</button>
              {onSignOut && <button type="button" onClick={onSignOut}>Se déconnecter</button>}
            </div>
          </>
        ) : (
          <div className="workspace-launch-progress" role="status">
            <p>Votre espace RH prend vie…</p>
            <div className="workspace-launch-track" aria-hidden="true" />
          </div>
        )}
      </div>
    </Container>
  );
}
