import { useState } from "react";
import { ChevronDown, ChevronUp, LifeBuoy } from "lucide-react";
import SaasSupportPanel from "./SaasSupportPanel";

export default function SaasCustomerSupportLauncher({ userKey }: { userKey: string }) {
  const [open, setOpen] = useState(false);
  return <section className="saas-stack crm-module" aria-label="Assistance client">
    <button type="button" className="saas-card crm-row" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <div><strong className="crm-inline"><LifeBuoy size={16} aria-hidden="true" /> Assistance et réclamations</strong><small>Consulter ou ouvrir un ticket</small></div>
      {open ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
    </button>
    {open && <SaasSupportPanel userKey={userKey} />}
  </section>;
}
