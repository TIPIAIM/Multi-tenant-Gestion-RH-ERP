import { ChevronLeft, ChevronRight, CircleAlert, CheckCircle2, RefreshCw, Search, X, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

export function CrmIcon({ icon: Icon, label, onClick, disabled, type = "button" }: { icon: LucideIcon; label: string; onClick?: () => void; disabled?: boolean; type?: "button" | "submit" }) {
  return <button className="saas-icon-btn" type={type} data-ui-action="compact" data-tooltip={label} aria-label={label} title={label} disabled={disabled} onClick={onClick}><Icon size={16} aria-hidden="true" /></button>;
}
export function CrmNotice({ notice, clear }: { notice: { error: boolean; text: string } | null; clear: () => void }) {
  return notice ? <div className={notice.error ? "saas-alert" : "saas-notice"} role={notice.error ? "alert" : "status"}>{notice.error ? <CircleAlert size={16} aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />}<span>{notice.text}</span><CrmIcon icon={X} label="Fermer le message" onClick={clear} /></div> : null;
}
export function CrmSearch({ label, onSearch, query }: { label: string; onSearch: (q: string) => void; query: string }) {
  // Keep the draft in sync when a parent resets the applied search, without remounting the input.
  const [search, setSearch] = useState({ query, draft: query });
  const draft = search.query === query ? search.draft : query;
  return <form className="saas-search" role="search" aria-label={label} onSubmit={event => { event.preventDefault(); const value = draft.trim(); setSearch({ query: value, draft: value }); onSearch(value); }}><div className="saas-search-field"><Search size={15} aria-hidden="true" /><input aria-label={label} placeholder={label} value={draft} maxLength={80} onChange={event => setSearch({ query, draft: event.target.value })} />{draft && <CrmIcon icon={X} label="Effacer la recherche" onClick={() => { setSearch({ query: "", draft: "" }); onSearch(""); }} />}</div><CrmIcon type="submit" icon={Search} label="Rechercher" /></form>;
}
export function CrmPageNav({ page, total, limit, change }: { page: number; total: number; limit: number; change: (page: number) => void }) {
  if (total <= limit && page === 1) return null;
  return <div className="saas-pagination"><small>Page {page} / {Math.max(1, Math.ceil(total / limit))}</small><div className="saas-actions"><CrmIcon icon={ChevronLeft} label="Page précédente" disabled={page <= 1} onClick={() => change(page - 1)} /><CrmIcon icon={ChevronRight} label="Page suivante" disabled={page * limit >= total || page >= 10000} onClick={() => change(page + 1)} /></div></div>;
}
export function CrmLoad({ loading, failed, retry, children }: { loading: boolean; failed: boolean; retry: () => void; children: ReactNode }) {
  if (loading) return <p className="saas-muted" role="status">Chargement…</p>;
  if (failed) return <div className="saas-alert" role="alert"><span>Impossible de charger les informations.</span><CrmIcon icon={RefreshCw} label="Réessayer" onClick={retry} /></div>;
  return <>{children}</>;
}
export function CrmBadge({ label, tone = "neutral" }: { label: string; tone?: "neutral" | "success" | "warning" | "danger" }) { return <span className={"crm-badge crm-badge--" + tone}>{label}</span>; }
