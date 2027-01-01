import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { HardDrive, ShoppingCart, X } from "lucide-react";
import { STORAGE_QUOTA_EVENT } from "../../lib/api";
import { useAuth } from "../auth/auth.context";
import { useSaasAccount } from "./saas-api";
import { isModuleAllowedForPath } from "./module-access";
import "./storage-quota-dialog.css";

type QuotaDetails = { resource: "MONGODB" | "CLOUDINARY"; usedBytes: number; limitBytes: number; requestedBytes: number };
function parseDetails(value: unknown): QuotaDetails | null {
  if (!value || typeof value !== "object") return null;
  const d = value as Partial<QuotaDetails>;
  if (d.resource !== "MONGODB" && d.resource !== "CLOUDINARY") return null;
  if (![d.usedBytes, d.limitBytes, d.requestedBytes].every(n => typeof n === "number" && Number.isFinite(n) && n >= 0) || !d.limitBytes) return null;
  return d as QuotaDetails;
}
const size = (n: number) => n >= 1024 ** 3
  ? new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(n / 1024 ** 3) + " Gio"
  : new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(n / 1024 ** 2) + " Mio";

/** Background exports/backups cannot return an HTTP error to the initiating request. */
export function StorageQuotaRecoveryLink() {
  const { user } = useAuth();
  const { data } = useSaasAccount();
  if (user?.role !== "TENANT_ADMIN") return <small>Contactez l'administrateur de votre entreprise pour augmenter le stockage.</small>;
  if (!isModuleAllowedForPath("/abonnement", data?.modules)) return <small>Contactez le propriétaire pour obtenir une extension.</small>;
  const buy = data?.selfService && data.license.kind === "PAID" && data.license.status === "ACTIVE";
  return <Link to="/abonnement?storage=1" className="rh-storage-quota-recovery-link">{buy ? "Acheter du stockage supplémentaire" : "Voir les extensions de stockage"}</Link>;
}

export default function StorageQuotaDialog() {
  const { user } = useAuth();
  const account = useSaasAccount();
  const navigate = useNavigate();
  const [details, setDetails] = useState<QuotaDetails | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId(), descId = useId();
  useEffect(() => {
    const receive = (event: Event) => {
      const value = parseDetails((event as CustomEvent<unknown>).detail);
      if (value) setDetails(value);
    };
    window.addEventListener(STORAGE_QUOTA_EVENT, receive);
    return () => window.removeEventListener(STORAGE_QUOTA_EVENT, receive);
  }, []);
  useEffect(() => {
    if (details && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [details]);
  function close() { dialog.current?.close(); setDetails(null); }
  const admin = user?.role === "TENANT_ADMIN" && !account.data?.operator;
  const canView = admin && isModuleAllowedForPath("/abonnement", account.data?.modules);
  const vip = account.data?.license.kind === "VIP";
  const canBuy = canView && account.data?.selfService && account.data.license.kind === "PAID" && account.data.license.status === "ACTIVE";
  const percent = details ? Math.min(100, Math.round(details.usedBytes / details.limitBytes * 100)) : 0;
  return <dialog ref={dialog} className="rh-storage-quota-dialog" aria-labelledby={titleId} aria-describedby={descId} onClose={() => setDetails(null)}>
    {details && <>
      <header><span className="rh-storage-quota-icon"><HardDrive size={22} aria-hidden="true"/></span><div>
        <h2 id={titleId}>Espace de stockage {details.usedBytes >= details.limitBytes ? "rempli" : "insuffisant"}</h2>
        <span>{details.resource === "MONGODB" ? "MongoDB · Base de données" : "Cloudinary · Fichiers et médias"}</span>
      </div><button type="button" className="rh-storage-quota-close" onClick={close} aria-label="Fermer"><X size={20}/></button></header>
      <p id={descId}>L'envoi a été refusé : aucun fichier de cet envoi n'a été enregistré. Libérez de l'espace ou augmentez la capacité de stockage de votre entreprise.</p>
      <div className="rh-storage-quota-meter"><div><strong>{size(details.usedBytes)} / {size(details.limitBytes)}</strong><strong>{percent} %</strong></div>
        <progress aria-label="Stockage utilisé" value={percent} max={100}/><small>Espace requis pour cet envoi : {size(details.requestedBytes)}</small>
      </div>
      <p className="rh-storage-quota-help">{account.data?.operator ? "Ajustez la capacité de l'entreprise concernée ou attribuez-lui une extension dans la gestion du stockage." : !admin ? "Contactez l'administrateur de votre entreprise pour augmenter le stockage." : vip ? "Votre entreprise VIP peut demander une attribution gratuite au propriétaire de la plateforme." : !canBuy ? "Consultez votre capacité ou contactez le propriétaire pour obtenir une extension." : "Choisissez une extension de stockage. Elle sera activée après validation du paiement."}</p>
      <footer>{canView && <button type="button" className="rh-storage-quota-buy" onClick={() => { close(); navigate("/abonnement?storage=1"); }}><ShoppingCart size={16} aria-hidden="true"/>{canBuy ? "Acheter du stockage supplémentaire" : "Voir les extensions de stockage"}</button>}
        <button type="button" className="rh-storage-quota-secondary" onClick={close}>Fermer</button></footer>
    </>}
  </dialog>;
}
