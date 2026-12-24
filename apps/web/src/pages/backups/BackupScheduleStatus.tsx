import { CalendarClock, ShieldCheck } from "lucide-react";
import type { AutomaticBackupStatus } from "../../features/backups/backup.api";

const labels: Record<AutomaticBackupStatus["state"], string> = {
  DISABLED: "Désactivée", UNCONFIGURED: "Clé manquante", UP_TO_DATE: "À jour",
  LIMIT_REACHED: "Capacité atteinte", RUNNING: "En cours", FAILED: "Échec",
  DUE: "En attente", NOT_DUE: "Planifiée",
};
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Conakry" });

export default function BackupScheduleStatus({ status }: { status: AutomaticBackupStatus }) {
  const warning = ["FAILED", "LIMIT_REACHED", "UNCONFIGURED"].includes(status.state);
  return <section className="bk-panel bk-schedule" aria-label="Surveillance des sauvegardes automatiques">
    <header>
      <h3><CalendarClock size={16} aria-hidden="true" /> Sauvegarde automatique</h3>
      <span className={`bk-schedule-status${warning ? " is-warning" : status.state === "UP_TO_DATE" ? " is-ok" : ""}`} role="status">{labels[status.state]}</span>
    </header>
    <dl className="bk-schedule-grid">
      <div><dt>Programmation</dt><dd>{status.enabled ? `${String(status.utcHour).padStart(2, "0")}:00 UTC · ${status.mode === "cron" ? "Cron" : "Serveur"}` : "Non activée"}</dd></div>
      <div><dt>Dernière copie vérifiée</dt><dd title="Intégrité et chiffrement vérifiés lors de la création">{status.lastBackupAt ? date.format(new Date(status.lastBackupAt)) : "Aucune"}</dd></div>
      <div><dt>Copies automatiques</dt><dd>{status.copies} / {status.maxCopies}</dd></div>
    </dl>
    {status.state === "LIMIT_REACHED" ? <p className="bk-schedule-note" role="alert">Capacité atteinte. Téléchargez puis libérez manuellement une copie si nécessaire. Aucune suppression automatique.</p>
      : status.state === "FAILED" ? <p className="bk-schedule-note" role="alert">{status.lastAttemptMessage || "La dernière tentative a échoué. Consultez les opérations."}</p>
      : status.state === "UNCONFIGURED" ? <p className="bk-schedule-note" role="alert">La clé de chiffrement doit être configurée sur le serveur.</p>
      : status.enabled ? <p className="bk-schedule-note"><ShieldCheck size={14} aria-hidden="true"/> Copie chiffrée, vérifiée et isolée par organisation.</p>
      : <p className="bk-schedule-note">Activation depuis la configuration de l'hébergement.</p>}
  </section>;
}
