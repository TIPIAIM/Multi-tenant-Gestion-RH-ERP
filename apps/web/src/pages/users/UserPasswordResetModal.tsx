import { useUserDialog } from "./use-user-dialog";
import { useState } from "react";
import { KeyRound, LoaderCircle, X } from "lucide-react";
import { passwordPolicyError } from "../../features/auth/password-policy";

type Props = {
  userName: string;
  isSubmitting?: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onConfirm: (password?: string) => Promise<void>;
};

export default function UserPasswordResetModal({
  userName,
  isSubmitting = false,
  errorMessage,
  onClose,
  onConfirm,
}: Props) {
  useUserDialog(isSubmitting, onClose, ".users-modal");
  const [password, setPassword] = useState("");
  const [clientError, setClientError] = useState<string | null>(null);

  async function submit(): Promise<void> {
    setClientError(null);

    const invalid = password ? passwordPolicyError(password) : null;
    if (invalid) { setClientError(invalid); return; }

    await onConfirm(password || undefined);
  }

  return (
    <div className="users-modal-layer">
      <button
        className="users-modal-backdrop"
        type="button"
        aria-label="Fermer"
        title="Fermer cette fenêtre"
        disabled={isSubmitting}
        onClick={onClose}
      />

      <section
        className="users-modal users-modal-small"
        role="dialog"
        aria-modal="true"
      >
        <header className="users-modal-header">
          <div>
            <h3>Réinitialiser le mot de passe</h3>
          </div>

          <button
            data-ui-action="compact"
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Fermer"
          >
            <X size={20} />
          </button>
        </header>

        {(clientError || errorMessage) && (
          <div className="users-error">{clientError || errorMessage}</div>
        )}

        <div className="users-reset-panel">
          <KeyRound size={28} />
          <p>
            Le mot de passe de <strong>{userName}</strong> sera remplacé. Si le
            champ reste vide, un mot de passe temporaire sera généré
            automatiquement.
          </p>

          <label>
            <span>Nouveau mot de passe facultatif</span>
            <input
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Laisser vide pour générer"
            />
          </label>
        </div>

        <footer className="users-modal-actions">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            title="Fermer sans enregistrer"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={isSubmitting}
            aria-busy={isSubmitting}
            title="Confirmer la réinitialisation du mot de passe"
            onClick={() => void submit()}
          >
            {isSubmitting && <LoaderCircle className="is-spinning" size={16} />}
            Réinitialiser
          </button>
        </footer>
      </section>
    </div>
  );
}
