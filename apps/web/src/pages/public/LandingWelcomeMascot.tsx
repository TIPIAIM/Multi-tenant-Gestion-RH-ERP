import { useEffect, useState, type CSSProperties } from "react";
import mascot from "../../assets/plateforme-rh-mascotte.webp";

export const MASCOT_ENTRY_MS = 420;
export const MASCOT_HOLD_MS = 3000;
export const MASCOT_EXIT_MS = 520;

type Phase = "loading" | "greeting" | "leaving" | "finished";

/** A decorative greeting, once per visit to the public home. No permanent overlay. */
export default function LandingWelcomeMascot() {
  const [phase, setPhase] = useState<Phase>("loading");

  useEffect(() => {
    if (phase !== "greeting" && phase !== "leaving") return;
    // Start only when the original artwork is loaded, so slow networks still
    // get the full greeting. Clean up on route changes and StrictMode remounts.
    const timer = window.setTimeout(() => {
      setPhase(phase === "greeting" ? "leaving" : "finished");
    }, phase === "greeting" ? MASCOT_ENTRY_MS + MASCOT_HOLD_MS : MASCOT_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  if (phase === "finished") return null;

  return <div className="rh-landing-mascot" data-phase={phase} aria-hidden="true" style={{
    "--rh-mascot-entry": `${MASCOT_ENTRY_MS}ms`,
    "--rh-mascot-exit": `${MASCOT_EXIT_MS}ms`,
  } as CSSProperties}>
    <span className="rh-mascot-halo" />
    <span className="rh-mascot-spark rh-mascot-spark-1" />
    <span className="rh-mascot-spark rh-mascot-spark-2" />
    <span className="rh-mascot-spark rh-mascot-spark-3" />
    <span className="rh-mascot-gesture">
      <img className="rh-mascot-body" src={mascot} width={640} height={640} alt="" draggable={false} decoding="async" onLoad={() => setPhase(current => current === "loading" ? "greeting" : current)} onError={() => setPhase("finished")} />
      {/* Two complementary masks of the original asset articulate the raised
          thumb without creating another mascot or altering its artwork. */}
      <img className="rh-mascot-arm" src={mascot} alt="" width={640} height={640} draggable={false} decoding="async" />
    </span>
  </div>;
}
