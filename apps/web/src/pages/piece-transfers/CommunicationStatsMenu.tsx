import { useEffect, useRef, useState, type ReactNode } from "react";
import { BarChart3, ChevronRight } from "lucide-react";

export type CommunicationStat = {
  label: string;
  value?: number;
  icon?: ReactNode;
  onClick: () => void;
};

const numberFormat = new Intl.NumberFormat("fr-FR");

export default function CommunicationStatsMenu({ items, label = "Statistiques", error }: {
  items: CommunicationStat[];
  label?: string;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return <div ref={root} className="communication-stats-disclosure">
    <button ref={trigger} type="button" className="communication-tool-button"
      aria-label={label} data-tooltip={label} aria-expanded={open}
      onClick={() => setOpen(value => !value)}>
      <BarChart3 size={17} aria-hidden="true" />
    </button>
    {open && <div className="communication-stats-popover" role="group" aria-label={label}>
      {items.map(item => <button type="button" key={item.label} className="communication-stat-row"
        aria-label={`${item.label} : ${item.value === undefined ? "indisponible" : numberFormat.format(item.value)}`}
        onClick={() => { setOpen(false); item.onClick(); }}>
        <span className="communication-stat-symbol">{item.icon ?? <BarChart3 size={15} />}</span>
        <span className="communication-stat-label">{item.label}</span>
        <strong>{item.value === undefined ? "—" : numberFormat.format(item.value)}</strong>
        <ChevronRight size={13} aria-hidden="true" />
      </button>)}
      {error && <p role="alert" className="communication-stats-error">{error}</p>}
    </div>}
  </div>;
}
