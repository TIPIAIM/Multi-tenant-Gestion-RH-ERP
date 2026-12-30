import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, ChevronLeft, ChevronRight, RefreshCw, Save, Search, ShieldCheck, X, type LucideIcon } from "lucide-react";
import { getNavigationGroups } from "../../config/navigation";
import { saasGet, saasPatch } from "../../features/saas/saas-api";
import { managedModules, type ManagedModule, type ModuleAccess } from "../../features/saas/module-access";
import { getApiErrorMessage } from "../../features/auth/auth.api";
import "./saas-module-access.css";

type Company = { id: string; name: string; slug: string; status: string; revision: number; modules: ModuleAccess };
type CompanyPage = { items: Company[]; total: number; page: number; limit: number };
type AccessEvent = { id: string; createdAt: string; module: ManagedModule; enabled: boolean; reason: string };
type Change = { companyId: string; module: ManagedModule; enabled: boolean; revision: number; reason: string };
const descriptions: Record<ManagedModule, string> = {
  dashboard: "Indicateurs et vue globale de l'entreprise.",
  organisation: "Gestion de la structure, directions et services.",
  agents: "Dossiers et gestion administrative du personnel.",
  users: "Gestion des comptes et des accès utilisateurs.",
  files: "Consultation et gestion centralisée des fichiers.",
  "piece-transfers": "Discussions, messages et envois de pièces.",
  tasks: "Affectation et suivi des tâches.",
  roadmaps: "Planification et suivi des feuilles de route.",
  payroll: "Gestion et consultation des bulletins.",
  attendance: "Présences, pointage et corrections.",
  leaves: "Demandes et suivi des congés et absences.",
  reports: "Création et consultation des rapports.",
  evaluations: "Campagnes et fiches d'évaluation.",
  attestations: "Émission et consultation des attestations.",
  certificats: "Émission et consultation des certificats.",
  trainings: "Sessions, inscriptions et suivi des formations.",
  recruitment: "Offres, candidatures et entretiens.",
  settings: "Configuration et publication des réglages.",
  audit: "Consultation du journal de sécurité, sans interrompre la journalisation.",
  backups: "Création, import, téléchargement et restauration manuels.",
  abonnement: "Gestion de l'abonnement, des offres et des factures. La régularisation reste accessible si la licence est bloquée.",
};
const groups = getNavigationGroups("TENANT_ADMIN");
const labels = Object.fromEntries(groups.flatMap(group => group.items.map(item => {
  const module = item.to.slice(1) as ManagedModule;
  return [module, { title: item.label, icon: item.icon, description: descriptions[module], group: group.label }];
}))) as Record<ManagedModule, { title: string; icon: LucideIcon; description: string; group: string }>;
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function SaasModuleAccessPanel({ userKey }: { userKey: string }) {
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [moduleSearch, setModuleSearch] = useState("");
  const [moduleFilter, setModuleFilter] = useState<"all" | "allowed" | "denied">("all");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [change, setChange] = useState<Omit<Change, "reason"> | null>(null);
  const [reason, setReason] = useState("");
  const [saved, setSaved] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const detailRef = useRef<HTMLElement>(null);
  const key = ["saas", "module-access", userKey, q, page];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => saasGet<CompanyPage>("/platform/module-access?" + new URLSearchParams({ q, page: String(page) }), signal),
    staleTime: 20_000, retry: false, refetchOnWindowFocus: true,
  });
  const selected = query.data?.items.find(row => row.id === selectedId);
  const history = useQuery({
    queryKey: ["saas", "module-access-history", userKey, selected?.id],
    queryFn: ({ signal }) => saasGet<AccessEvent[]>("/platform/module-access/" + encodeURIComponent(selected!.id) + "/history", signal),
    enabled: Boolean(selected && historyOpen), staleTime: 20_000, retry: false,
  });
  useEffect(() => {
    if (!selectedId || !detailRef.current) return;
    const gridWidth = detailRef.current.parentElement?.clientWidth ?? 0;
    if (gridWidth < 720) {
      detailRef.current.scrollIntoView({ block: "start", behavior: "auto" });
      detailRef.current.focus({ preventScroll: true });
    }
  }, [selectedId]);
  const update = useMutation({
    mutationFn: async ({ companyId, ...input }: Change) =>
      (await saasPatch("/platform/module-access/" + encodeURIComponent(companyId), input)).data.data as { modules: ModuleAccess; revision: number },
    onSuccess: async (result, input) => {
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData<CompanyPage>(key, current => current ? { ...current, items: current.items.map(row => row.id === input.companyId ? { ...row, ...result } : row) } : current);
      setSaved(labels[input.module].title + (input.enabled ? " : accès autorisé." : " : accès retiré."));
      setChange(null); setReason("");
      await Promise.all([
        client.invalidateQueries({ queryKey: ["saas", "module-access", userKey] }),
        client.invalidateQueries({ queryKey: ["saas", "module-access-history", userKey, selectedId] }),
      ]);
    },
    onError: async error => {
      if ((error as { response?: { status?: number } }).response?.status === 409) {
        setChange(null); setReason("");
        await Promise.all([
        client.invalidateQueries({ queryKey: ["saas", "module-access", userKey] }),
        client.invalidateQueries({ queryKey: ["saas", "module-access-history", userKey, selectedId] }),
      ]);
      }
    },
  });
  function select(id: string) {
    setSelectedId(id); setModuleSearch(""); setModuleFilter("all"); setHistoryOpen(false); setChange(null); setReason(""); setSaved(""); update.reset();
  }
  function goToPage(next: number) {
    setPage(next); setSelectedId(null); setHistoryOpen(false); setChange(null); setReason(""); setSaved(""); update.reset();
  }
  const total = query.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / (query.data?.limit ?? 15)));
  const visibleModules = managedModules.filter(module => {
    const info = labels[module];
    const matchesSearch = normalize(info.title + " " + info.group + " " + info.description).includes(normalize(moduleSearch.trim()));
    return matchesSearch && (moduleFilter === "all" || Boolean(selected?.modules[module]) === (moduleFilter === "allowed"));
  });
  return <section className="saas-stack owner-module-access" aria-label="Autorisations des modules">
    <header className="saas-section-heading"><div><h2>Accès aux modules</h2><small>Pilotez tous les accès métier, entreprise par entreprise.</small></div>
      <button className="saas-icon-btn" type="button" title="Actualiser" aria-label="Actualiser" disabled={query.isFetching || update.isPending} onClick={() => void query.refetch()}><RefreshCw size={15}/></button></header>
    <div className="saas-card owner-access-note"><ShieldCheck size={17} aria-hidden="true"/><div><strong>Protection des sauvegardes</strong><small>L'accès manuel est désactivé par défaut. Les sauvegardes automatiques de sécurité et les données existantes ne sont pas supprimées.</small></div></div>
    {update.error && <div className="saas-notice is-error" role="alert">{getApiErrorMessage(update.error)}</div>}
    {saved && <div className="saas-notice" role="status"><ShieldCheck size={15}/>{saved}</div>}
    <div className="owner-access-grid">
      <section className="saas-card owner-company-list" aria-label="Entreprises clientes">
        <div className="saas-section-heading"><h3>Entreprises</h3><small>{query.isSuccess ? total : "—"}</small></div>
        <form className="owner-access-search" onSubmit={event => { event.preventDefault(); setQ(search.trim()); goToPage(1); }}>
          <input aria-label="Rechercher une entreprise" placeholder="Nom ou identifiant" value={search} onChange={event => setSearch(event.target.value)} maxLength={100} disabled={update.isPending}/>
          <button type="submit" className="saas-icon-btn" title="Rechercher" aria-label="Rechercher" disabled={update.isPending}><Search size={15}/></button>
        </form>
        {query.isPending && <p className="saas-muted" role="status">Chargement…</p>}
        {query.isError && <p role="alert">Liste indisponible. Actualisez pour réessayer.</p>}
        {query.isSuccess && query.data.items.length === 0 && <p className="saas-muted">Aucune entreprise trouvée.</p>}
        <ul className="owner-company-rows">
          {query.data?.items.map(row => <li key={row.id}><button className={row.id === selectedId ? "is-selected" : ""} type="button" aria-pressed={row.id === selectedId} disabled={update.isPending} onClick={() => select(row.id)}>
            <span className="owner-company-icon"><Building2 size={16}/></span><span className="owner-company-ident"><strong>{row.name}</strong><small>{row.slug}</small></span>
            <span className="owner-access-count" title="Modules autorisés">{managedModules.filter(module => row.modules[module]).length}/{managedModules.length}</span>
            <ChevronRight size={15} aria-hidden="true"/>
          </button></li>)}
        </ul>
        {pages > 1 && <nav className="saas-pagination" aria-label="Pages des entreprises"><button className="saas-icon-btn" title="Précédent" aria-label="Page précédente" disabled={page <= 1 || update.isPending} onClick={() => goToPage(page - 1)}><ChevronLeft size={15}/></button><small>{page} / {pages}</small><button className="saas-icon-btn" title="Suivant" aria-label="Page suivante" disabled={page >= pages || update.isPending} onClick={() => goToPage(page + 1)}><ChevronRight size={15}/></button></nav>}
      </section>
      <section className="saas-card owner-module-list" ref={detailRef} tabIndex={-1} aria-label="Modules de l'entreprise sélectionnée">
        {!selected ? <div className="owner-access-placeholder"><Building2 size={24} aria-hidden="true"/><p>Sélectionnez une entreprise pour gérer ses accès.</p></div> : <>
          <div className="saas-section-heading"><div><h3>{selected.name}</h3><small>{managedModules.filter(module => selected.modules[module]).length}/{managedModules.length} modules autorisés</small></div><button className="saas-icon-btn" type="button" title="Fermer la fiche" aria-label="Fermer la fiche" disabled={update.isPending} onClick={() => { setSelectedId(null); setChange(null); }}><X size={15}/></button></div>
          <p className="saas-muted">Une autorisation SaaS ne remplace pas les droits utilisateurs et les réglages internes de l'entreprise.</p>
          <div className="owner-module-filter">
            <label className="owner-module-search"><Search size={15} aria-hidden="true"/><input aria-label="Rechercher un module" placeholder="Rechercher un module…" value={moduleSearch} disabled={update.isPending} onChange={event => { setModuleSearch(event.target.value); setChange(null); }}/></label>
            <select aria-label="Filtrer les autorisations" value={moduleFilter} disabled={update.isPending} onChange={event => { setModuleFilter(event.target.value as typeof moduleFilter); setChange(null); }}><option value="all">Tous</option><option value="allowed">Autorisés</option><option value="denied">Masqués</option></select>
          </div>
          {visibleModules.length === 0 && <p className="saas-muted">Aucun module correspondant.</p>}
          <ul className="owner-module-rows">{visibleModules.map((module, index) => {
            const info = labels[module], Icon = info.icon, enabled = selected.modules[module], editing = change?.module === module && change.companyId === selected.id;
            const startsGroup = index === 0 || labels[visibleModules[index - 1]!].group !== info.group;
            return <li key={module}>
              {startsGroup && <h4 className="owner-module-group">{info.group}</h4>}
              <div className="owner-module-row"><span className="owner-company-icon"><Icon size={16}/></span><div className="owner-company-ident"><strong>{info.title}</strong><small>{info.description}</small></div>
                <button className={enabled ? "owner-module-toggle on" : "owner-module-toggle off"} type="button" role="switch" aria-checked={enabled} aria-label={(enabled ? "Retirer l'accès à " : "Autoriser ") + info.title} title={enabled ? "Autorisé — retirer l'accès" : "Masqué — autoriser l'accès"} disabled={update.isPending || query.isError} onClick={() => { update.reset(); setSaved(""); setChange({ companyId: selected.id, module, enabled: !enabled, revision: selected.revision }); setReason(""); }}><span className="owner-toggle-track" aria-hidden="true"><i/></span><span>{enabled ? "Autorisé" : "Masqué"}</span></button>
              </div>
              {editing && <form className="owner-access-confirm" onSubmit={event => { event.preventDefault(); if (change && reason.trim().length >= 3) update.mutate({ ...change, reason: reason.trim() }); }}>
                <strong>{change.enabled ? "Autoriser" : "Retirer"} : {info.title}</strong>
                <label>Motif de la modification<textarea value={reason} onChange={event => setReason(event.target.value)} rows={2} minLength={3} maxLength={250} required disabled={update.isPending} placeholder="Ex. restriction de sécurité, accord contractuel"/></label>
                <div className="saas-actions"><button type="button" className="saas-secondary" disabled={update.isPending} onClick={() => setChange(null)}>Annuler</button><button className="saas-primary" type="submit" disabled={update.isPending || reason.trim().length < 3 || query.isError}><Save size={15}/>{update.isPending ? "Enregistrement…" : "Confirmer"}</button></div>
              </form>}
            </li>;
          })}</ul>
          <details className="saas-disclosure owner-access-history" open={historyOpen} onToggle={event => setHistoryOpen(event.currentTarget.open)}>
            <summary>Historique des autorisations</summary>
            {historyOpen && <div className="owner-history-rows">
              {history.isPending && <p className="saas-muted" role="status">Chargement…</p>}
              {history.isError && <div className="saas-notice is-error" role="alert">Historique indisponible. <button className="saas-secondary" onClick={() => void history.refetch()}>Réessayer</button></div>}
              {history.isSuccess && !history.data.length && <p className="saas-muted">Aucune modification enregistrée.</p>}
              {history.data?.map(event => <div className="saas-history-row" key={event.id}><div><strong>{labels[event.module]?.title ?? event.module} · {event.enabled ? "Autorisé" : "Masqué"}</strong><small>{event.reason}</small></div><time dateTime={event.createdAt}>{new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" }).format(new Date(event.createdAt))}</time></div>)}
            </div>}
          </details>
        </>}
      </section>
    </div>
  </section>;
}
