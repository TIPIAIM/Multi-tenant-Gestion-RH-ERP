import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, FileSpreadsheet, FileText, Pencil, Plus, RefreshCw, Save, Search, X } from "lucide-react";
import { costLabels, dateLabel, money, saasGet, saasPatch, saasPost, type CostCategory, type CostLedger, type OperatingCost, type Plan } from "../../features/saas/saas-api";

type Draft = { label: string; category: CostCategory; amount: string; spentAt: string; planId: string; reference: string };
const today = () => new Date().toISOString().slice(0, 10);
const blank = (year: number): Draft => ({ label: "", category: "HOSTING", amount: "", spentAt: year === new Date().getUTCFullYear() ? today() : "", planId: "", reference: "" });
const fromRow = (row: OperatingCost): Draft => ({ label: row.label, category: row.category, amount: String(row.amountHtGnf), spentAt: row.spentAt, planId: row.planId ?? "", reference: row.reference });
function errorText(error: unknown) { return (error as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? "Opération impossible. Veuillez réessayer."; }

export default function SaasFinanceCostsPanel({ userKey, year }: { userKey: string; year: number }) {
  const client = useQueryClient();
  const [status, setStatus] = useState("all");
  const [month, setMonth] = useState(""); const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState(""); const [q, setQ] = useState("");
  const [editor, setEditor] = useState<{ row: OperatingCost | null; draft: Draft } | null>(null);
  const [voiding, setVoiding] = useState<OperatingCost | null>(null); const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const filters: Record<string, string> = { year: String(year), status, q, ...(month ? { month } : {}), ...(category ? { category } : {}) };
  const params = new URLSearchParams({ ...filters, page: String(page) });
  const query = useQuery({ queryKey: ["saas", "finance", "costs", userKey, year, status, q, page, month, category], queryFn: ({ signal }) => saasGet<CostLedger>(`/platform/finance/costs?${params}`, signal), staleTime: 30_000, retry: false });
  const plans = useQuery({ queryKey: ["saas", "plans", userKey], queryFn: ({ signal }) => saasGet<Plan[]>("/platform/plans", signal), enabled: !!editor, staleTime: 60_000, retry: false });
  async function perform(operation: () => Promise<unknown>, message?: string) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setNotice(null);
    try { await operation(); if (message) { setNotice({ error: false, text: message }); await client.invalidateQueries({ queryKey: ["saas", "finance"] }); } return true; }
    catch (error) { setNotice({ error: true, text: errorText(error) }); if ((error as { response?: { status?: number } })?.response?.status === 409) void query.refetch(); return false; }
    finally { lock.current = false; setBusy(false); }
  }
  function field<K extends keyof Draft>(key: K, value: Draft[K]) { setEditor(current => current ? { ...current, draft: { ...current.draft, [key]: value } } : current); }
  async function save(event: FormEvent) {
    event.preventDefault(); if (!editor) return;
    const { draft, row } = editor; const amount = Number(draft.amount);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 42_480_000_000 || draft.label.trim().length < 3 || !draft.spentAt || !draft.spentAt.startsWith(String(year))) return;
    const body = { label: draft.label.trim(), category: draft.category, amountHtGnf: amount, spentAt: draft.spentAt, planId: draft.planId || null, reference: draft.reference.trim() };
    const success = await perform(() => row ? saasPatch(`/platform/finance/costs/${row.id}`, { ...body, revision: row.revision }) : saasPost("/platform/finance/costs", body), row ? "Charge mise à jour." : "Charge enregistrée.");
    if (success) { setEditor(null); setPage(1); }
  }
  async function cancelCost(event: FormEvent) {
    event.preventDefault(); if (!voiding || reason.trim().length < 3) return;
    if (await perform(() => saasPost(`/platform/finance/costs/${voiding.id}/void`, { revision: voiding.revision, reason: reason.trim() }), "Charge annulée. Son historique est conservé.")) { setVoiding(null); setReason(""); }
  }
  function exportRows(kind: "xlsx" | "pdf") {
    if (!query.data?.total || query.data.total > 1000) return;
    void perform(async () => {
      const filter = new URLSearchParams(filters);
      const rows = await saasGet<CostLedger>(`/platform/finance/costs/export?${filter}`);
      const module = await import("../../features/saas/saas-finance-export");
      await module.downloadFinanceJournal(kind, module.costReportTables(rows.items), `RH-Plateforme-charges-${year}`, `Exercice ${year}`);
    });
  }
  const draft = editor?.draft;
  const canExport = Boolean(query.data?.total && query.data.total <= 1000 && !busy);
  return <section className="saas-card saas-stack saas-costs" aria-label="Charges d'exploitation">
    <div className="saas-section-heading"><div><h3>Charges d'exploitation</h3><small>Décaissements HT saisis manuellement · {year}</small></div><div className="saas-actions">
      <button className="saas-icon-btn" type="button" title="Actualiser" aria-label="Actualiser les charges" disabled={busy || query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={15} aria-hidden="true" /></button>
      <button className="saas-icon-btn" type="button" title="Exporter les charges filtrées en Excel" aria-label="Exporter les charges en Excel" disabled={!canExport} onClick={() => exportRows("xlsx")}><FileSpreadsheet size={15} aria-hidden="true" /></button>
      <button className="saas-icon-btn" type="button" title="Exporter les charges filtrées en PDF" aria-label="Exporter les charges en PDF" disabled={!canExport} onClick={() => exportRows("pdf")}><FileText size={15} aria-hidden="true" /></button>
      <button className="saas-primary" type="button" disabled={busy || !!editor || !!voiding} onClick={() => { setEditor({ row: null, draft: blank(year) }); setNotice(null); }}><Plus size={15} aria-hidden="true" /> Charge</button>
    </div></div>
    {notice && <div role={notice.error ? "alert" : "status"} className={`saas-alert ${notice.error ? "" : "saas-finance-success"}`}>{notice.error ? <CircleAlert size={16} aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />}<p>{notice.text}</p><button type="button" className="saas-icon-btn" aria-label="Fermer le message" onClick={() => setNotice(null)}><X size={14} /></button></div>}
    {editor && draft && <form className="saas-cost-form saas-stack" onSubmit={save}><div className="saas-section-heading"><h3>{editor.row ? "Modifier la charge" : "Nouvelle charge"}</h3><button type="button" className="saas-icon-btn" disabled={busy} aria-label="Fermer le formulaire" onClick={() => setEditor(null)}><X size={15} /></button></div>
      <div className="saas-form-grid saas-finance-cost-fields"><label>Libellé<input autoFocus required minLength={3} maxLength={140} value={draft.label} placeholder="Ex. Hébergement du service" onChange={e => field("label", e.target.value)} /></label>
        <label>Catégorie<select value={draft.category} onChange={e => field("category", e.target.value as CostCategory)}>{Object.entries(costLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Montant HT (GNF)<input required type="number" inputMode="numeric" min={1} max={42480000000} step={1} value={draft.amount} onChange={e => field("amount", e.target.value)} /></label>
        <label>Date du décaissement<input required type="date" min={`${year}-01-01`} max={year === new Date().getUTCFullYear() ? today() : `${year}-12-31`} value={draft.spentAt} onChange={e => field("spentAt", e.target.value)} /></label>
        <label>Affectation<select value={draft.planId} disabled={plans.isLoading || plans.isError} onChange={e => field("planId", e.target.value)}><option value="">Charge commune (non répartie)</option>{editor.row?.planId && !plans.data?.some(p => p.id === editor.row?.planId) && <option value={editor.row.planId}>{editor.row.planName ?? "Offre existante"}</option>}{plans.data?.map(plan => <option key={plan.id} value={plan.id}>{plan.name}{plan.active ? "" : " (inactive)"}</option>)}</select></label>
        <label>Référence (facultative)<input maxLength={100} value={draft.reference} placeholder="Facture fournisseur" onChange={e => field("reference", e.target.value)} /></label>
      </div><small>Choisissez une offre uniquement si la charge lui est directement imputable. Aucune charge commune n'est répartie automatiquement.</small>
      {plans.isError && <small role="alert">Catalogue indisponible. <button className="saas-secondary" type="button" onClick={() => void plans.refetch()}>Réessayer</button></small>}
      <div className="saas-form-footer saas-form-footer--end"><button className="saas-secondary" type="button" disabled={busy} onClick={() => setEditor(null)}>Annuler</button><button className="saas-primary" type="submit" disabled={busy || plans.isError || plans.isLoading}><Save size={15} aria-hidden="true" /> Enregistrer</button></div>
    </form>}
    {voiding && <form className="saas-cost-form saas-stack" onSubmit={cancelCost}><div className="saas-section-heading"><h3>Annuler : {voiding.label}</h3><strong>{money(voiding.amountHtGnf)}</strong></div><label>Motif de l'annulation<input autoFocus required minLength={3} maxLength={250} value={reason} onChange={e => setReason(e.target.value)} /></label><small>La charge sera exclue des indicateurs, mais restera dans le journal.</small><div className="saas-form-footer saas-form-footer--end"><button type="button" className="saas-secondary" disabled={busy} onClick={() => { setVoiding(null); setReason(""); }}>Retour</button><button className="saas-primary" type="submit" disabled={busy || reason.trim().length < 3}>Confirmer l'annulation</button></div></form>}
    <div className="saas-finance-filters"><label>Statut<select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="all">Toutes les charges</option><option value="recorded">Enregistrées</option><option value="void">Annulées</option></select></label>
      <label>Mois<select value={month} onChange={e => { setMonth(e.target.value); setPage(1); }}><option value="">Toute l'année</option>{Array.from({length:12}, (_, i) => i + 1).map(value => <option key={value} value={value}>{new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, value - 1, 1)))}</option>)}</select></label>
      <label>Catégorie<select value={category} onChange={e => { setCategory(e.target.value); setPage(1); }}><option value="">Toutes les catégories</option>{Object.entries(costLabels).map(([key, label]) => <option value={key} key={key}>{label}</option>)}</select></label>
      <form className="saas-search" role="search" onSubmit={e => { e.preventDefault(); setQ(search.trim()); setPage(1); }}><div className="saas-search-field"><Search size={15} aria-hidden="true" /><input aria-label="Rechercher une charge" maxLength={80} value={search} onChange={e => setSearch(e.target.value)} placeholder="Libellé, offre, référence" />{(search || q) && <button className="saas-icon-btn" type="button" aria-label="Effacer la recherche" title="Effacer" onClick={() => { setSearch(""); setQ(""); setPage(1); }}><X size={14} /></button>}</div><button type="submit" className="saas-icon-btn" aria-label="Rechercher" title="Rechercher"><Search size={15}/></button></form></div>
    {query.data && query.data.total > 1000 && <small>Plus de 1 000 lignes : affinez la recherche pour exporter sans omission.</small>}
    {query.isLoading ? <p role="status">Chargement des charges.</p> : query.isError ? <p role="alert">Impossible de charger les charges. <button type="button" className="saas-secondary" onClick={() => void query.refetch()}>Réessayer</button></p> : !query.data?.items.length ? <p className="saas-muted">Aucune charge pour ces critères.</p> : <div className="saas-finance-table-wrap" tabIndex={0} aria-label="Journal des charges défilant"><table className="saas-finance-table saas-finance-ledger saas-cost-table"><thead><tr><th>Charge</th><th>Date</th><th>Affectation</th><th>Statut</th><th>HT</th><th><span className="ui-sr-only">Actions</span></th></tr></thead><tbody>{query.data.items.map(row => <tr key={row.id}><th scope="row"><strong>{row.label}</strong><small>{costLabels[row.category]}{row.reference ? ` · ${row.reference}` : ""}</small></th><td>{dateLabel(row.spentAt)}</td><td>{row.planName ?? "Commune"}</td><td><span className={`saas-badge saas-badge--${row.status === "RECORDED" ? "paid" : "cancelled"}`}>{row.status === "RECORDED" ? "Enregistrée" : "Annulée"}</span>{row.voidReason && <small>{row.voidReason}</small>}</td><td className="saas-finance-number"><strong>{money(row.amountHtGnf)}</strong></td><td><div className="saas-actions saas-cost-actions">{row.status === "RECORDED" && <><button className="saas-icon-btn" type="button" title="Modifier" aria-label={`Modifier ${row.label}`} disabled={busy || !!editor || !!voiding} onClick={() => { setEditor({ row, draft: fromRow(row) }); setNotice(null); }}><Pencil size={14}/></button><button className="saas-icon-btn" type="button" title="Annuler la charge" aria-label={`Annuler ${row.label}`} disabled={busy || !!editor || !!voiding} onClick={() => { setVoiding(row); setReason(""); setNotice(null); }}><X size={14}/></button></>}</div></td></tr>)}</tbody></table></div>}
    {query.data && query.data.total > query.data.limit && <div className="saas-pagination"><small>{query.data.total} charges · Page {page} / {Math.ceil(query.data.total / query.data.limit)}</small><div className="saas-actions"><button type="button" className="saas-icon-btn" title="Page précédente" aria-label="Page précédente" disabled={page <= 1} onClick={() => setPage(n => n - 1)}><ChevronLeft size={15}/></button><button type="button" className="saas-icon-btn" title="Page suivante" aria-label="Page suivante" disabled={page * query.data.limit >= query.data.total || page >= 10000} onClick={() => setPage(n => n + 1)}><ChevronRight size={15}/></button></div></div>}
  </section>;
}
