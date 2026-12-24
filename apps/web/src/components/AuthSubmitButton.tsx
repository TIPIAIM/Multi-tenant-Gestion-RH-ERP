import { LoaderCircle, type LucideIcon } from "lucide-react";
import "./auth-submit.css";

type Props = {
  label: string;
  pendingLabel: string;
  icon: LucideIcon;
  busy: boolean;
  disabled?: boolean;
};

export default function AuthSubmitButton({ label, pendingLabel, icon: Icon, busy, disabled }: Props) {
  return (
    <button type="submit" className="auth-submit" aria-busy={busy} disabled={busy || disabled}>
      <span>{busy ? pendingLabel : label}</span>
      <span className="auth-submit-icon" aria-hidden="true">
        {busy ? <LoaderCircle className="auth-submit-spinner" size={17} /> : <Icon size={17} />}
      </span>
    </button>
  );
}
