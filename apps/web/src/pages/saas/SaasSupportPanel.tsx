import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, LifeBuoy, Plus, Send, RefreshCw, Save, Star, X } from "lucide-react";
import { saasGet, dateLabel } from "../../features/saas/saas-api";
import { categories, priorities, ticketStatuses, crmRoot, supportRoot, crmCreate, crmPatch, crmPost, useCrmAction, type Ticket, type TicketMessage, type Category, type Priority, type TicketStatus, type Page } from "../../features/saas/crm-api";
import { CrmBadge, CrmIcon, CrmLoad, CrmNotice, CrmPageNav, CrmSearch } from "./SaasCrmUi";
import "./saas-crm.css";

function TicketCreate({ root, busy, onCreate, onClose }: { root: string; busy: boolean; onCreate: (action: () => Promise<string>) => Promise<boolean>; onClose: () => void }) {
  const [subject, setSubject] = useState(""); const [category, setCategory] = useState<Category>("TECHNICAL");
  const [priority, setPriority] = useState<Priority>("NORMAL"); const [body, setBody] = useState("");
  return <form className="saas-card saas-stack crm-form" onSubmit={async event => { event.preventDefault(); if (await onCreate(() => crmCreate(root, { subject, category, priority, body }))) onClose(); }}>
    <div className="saas-section-heading"><h3>Nouveau ticket</h3><CrmIcon icon={X} label="Fermer" onClick={onClose} /></div>
    <label>Sujet<input autoFocus required minLength={5} maxLength={160} value={subject} onChange={e => setSubject(e.target.value)} /></label>
    <div className="saas-form-grid"><label>Catégorie<select value={category} onChange={e => setCategory(e.target.value as Category)}>{Object.entries(categories).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
      <label>Priorité<select value={priority} onChange={e => setPriority(e.target.value as Priority)}>{Object.entries(priorities).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label></div>
    <label>Description<textarea required minLength={10} maxLength={3000} rows={4} value={body} onChange={e => setBody(e.target.value)} placeholder="Décrivez le problème et les étapes pour le reproduire." /></label>
    <small>Ne transmettez pas de mot de passe, de données bancaires ou de documents RH confidentiels.</small>
    <div className="saas-actions crm-end"><button className="saas-primary" disabled={busy} type="submit"><Send size={15} aria-hidden="true" /> Envoyer le ticket</button></div>
  </form>;
}
function TicketDetail({ ticket, owner, root, userKey, action }: { ticket: Ticket; owner: boolean; root: string; userKey: string; action: ReturnType<typeof useCrmAction> }) {
  const [page, setPage] = useState(1);
  const messages = useQuery({ queryKey: ["saas", "crm", userKey, owner, "messages", ticket.id, page], queryFn: ({ signal }) => saasGet<Page<TicketMessage>>(root + "/" + ticket.id + "/messages?page=" + page, signal), retry: false, refetchInterval: 30_000, refetchIntervalInBackground: false });
  const [draft, setDraft] = useState(""); const [rating, setRating] = useState(5); const [feedback, setFeedback] = useState("");
  const handleReply = async (e: FormEvent) => { e.preventDefault(); if (await action.run(() => crmPost(root + "/" + ticket.id + "/messages", { revision: ticket.revision, body: draft }), "Réponse envoyée.")) { setDraft(""); setPage(1); } };
  return <div className="saas-stack">
    <div className="crm-detail-title"><div><h3>{ticket.subject}</h3><small>{owner && ticket.companyName + " · "}{ticket.reference}</small></div><CrmBadge label={ticketStatuses[ticket.status]} tone={ticket.status === "RESOLVED" ? "success" : "warning"} /></div>
    <div className="crm-meta"><span>{categories[ticket.category]} · Priorité {priorities[ticket.priority].toLowerCase()}</span><span>Ouvert le {dateLabel(ticket.createdAt)}</span></div>
    {owner && <TicketStatusForm key={ticket.revision} ticket={ticket} root={root} action={action} />}
    <CrmLoad loading={messages.isLoading} failed={messages.isError} retry={() => void messages.refetch()}>
      <div className="crm-message-list" role="log" aria-label="Historique du ticket">{[...(messages.data?.items ?? [])].reverse().map(message => <article className={"crm-message " + ((owner ? message.author === "SUPPORT" : message.author === "CUSTOMER") ? "crm-message--mine" : "")} key={message.id}><div><strong>{message.author === "SUPPORT" ? "Assistance RH Plateforme" : "Entreprise cliente"}</strong><small>{dateLabel(message.createdAt)}</small></div><p>{message.body}</p></article>)}</div>
      {messages.data && <CrmPageNav page={page} total={messages.data.total} limit={messages.data.limit} change={setPage} />}
    </CrmLoad>
    {ticket.status !== "RESOLVED" ? <form className="crm-reply" onSubmit={handleReply}><textarea aria-label="Réponse au ticket" required minLength={2} maxLength={3000} rows={3} placeholder="Écrire une réponse…" value={draft} onChange={e => setDraft(e.target.value)} /><button type="submit" className="saas-primary" disabled={action.busy || !draft.trim()} title="Envoyer"><Send size={16} aria-hidden="true" /> <span>Envoyer</span></button></form> : <div className="saas-card saas-stack"><h4>Ticket résolu</h4>{ticket.rating !== null ? <><CrmBadge tone="success" label={ticket.rating + " / 5"} />{ticket.feedback && <p className="crm-prewrap">{ticket.feedback}</p>}</> : owner ? <small>En attente d'une évaluation du client.</small> : <form className="saas-stack crm-form" onSubmit={async e => { e.preventDefault(); await action.run(() => crmPost(root + "/" + ticket.id + "/rating", { revision: ticket.revision, rating, feedback }), "Merci pour votre évaluation."); }}><label>Votre satisfaction<select value={rating} onChange={e => setRating(Number(e.target.value))}>{[1,2,3,4,5].map(n => <option key={n} value={n}>{n} / 5</option>)}</select></label><label>Commentaire facultatif<textarea maxLength={600} rows={2} value={feedback} onChange={e => setFeedback(e.target.value)} /></label><button type="submit" className="saas-primary" disabled={action.busy}><Star size={15} aria-hidden="true" /> Évaluer</button></form>}</div>}
  </div>;
}
function TicketStatusForm({ ticket, root, action }: { ticket: Ticket; root: string; action: ReturnType<typeof useCrmAction> }) {
  const [status, setStatus] = useState(ticket.status); const [priority, setPriority] = useState(ticket.priority);
  return <form className="crm-status-form" onSubmit={async e => { e.preventDefault(); await action.run(() => crmPatch(root + "/" + ticket.id, { revision: ticket.revision, status, priority }), "Ticket mis à jour."); }}>
    <label>Statut<select value={status} disabled={ticket.rating !== null} onChange={e => setStatus(e.target.value as TicketStatus)}>{Object.entries(ticketStatuses).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
    <label>Priorité<select value={priority} onChange={e => setPriority(e.target.value as Priority)}>{Object.entries(priorities).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></label>
    <CrmIcon icon={Save} type="submit" label="Enregistrer le statut" disabled={action.busy || (status === ticket.status && priority === ticket.priority)} />
  </form>;
}
export default function SaasSupportPanel({ userKey, owner = false, initialSelected }: { userKey: string; owner?: boolean; initialSelected?: string }) {
  const root = owner ? crmRoot + "/tickets" : supportRoot;
  const [status, setStatus] = useState<"ALL" | TicketStatus>("ALL"); const [q, setQ] = useState(""); const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(initialSelected ?? null); const [creating, setCreating] = useState(false); const action = useCrmAction();
  const list = useQuery({ queryKey: ["saas", "crm", userKey, owner, "tickets", status, q, page], queryFn: ({ signal }) => saasGet<Page<Ticket>>(root + "?status=" + status + "&page=" + page + "&q=" + encodeURIComponent(q), signal), retry: false, refetchInterval: 60_000, refetchIntervalInBackground: false });
  const detail = useQuery({ queryKey: ["saas", "crm", userKey, owner, "ticket", selected], queryFn: ({ signal }) => saasGet<Ticket>(root + "/" + selected, signal), enabled: !!selected, retry: false, refetchInterval: 30_000, refetchIntervalInBackground: false });
  return <section className="saas-stack crm-module" aria-label="Assistance SaaS">
    <div className="saas-card saas-section-heading"><div className="crm-inline"><LifeBuoy size={17} aria-hidden="true" /><h2>{owner ? "Tickets d'assistance" : "Assistance RH Plateforme"}</h2></div><div className="saas-actions"><CrmIcon icon={RefreshCw} label="Actualiser" onClick={() => { void list.refetch(); if (selected) void detail.refetch(); }} />{!owner && <button type="button" className="saas-primary" onClick={() => { setCreating(true); setSelected(null); }}><Plus size={15} aria-hidden="true" /> Ticket</button>}</div></div>
    <CrmNotice notice={action.notice} clear={() => action.setNotice(null)} />
    {creating && !owner && <TicketCreate root={root} busy={action.busy} onClose={() => setCreating(false)} onCreate={create => action.run(async () => { const id = await create(); setSelected(id); setPage(1); setStatus("ALL"); setQ(""); }, "Ticket créé.")} />}
    <div className={"crm-split" + (selected ? " has-selection" : "")}><section className="saas-card crm-index saas-stack">
      <div className="saas-section-heading"><h3>Tickets</h3><small>{list.data?.total ?? 0}</small></div>
      <CrmSearch label={owner ? "Entreprise, sujet ou référence" : "Sujet ou référence"} query={q} onSearch={value => { setQ(value); setPage(1); setSelected(null); }} />
      <label className="crm-form">Statut<select aria-label="Filtrer les tickets par statut" value={status} onChange={e => { setStatus(e.target.value as typeof status); setPage(1); setSelected(null); }}><option value="ALL">Tous</option>{Object.entries(ticketStatuses).map(([k,label]) => <option key={k} value={k}>{label}</option>)}</select></label>
      <CrmLoad loading={list.isLoading} failed={list.isError} retry={() => void list.refetch()}>{list.data?.items.length ? <div className="crm-list">{list.data.items.map(ticket => <button key={ticket.id} type="button" className={"crm-row " + (ticket.id === selected ? "is-selected" : "")} aria-pressed={ticket.id === selected} onClick={() => { setSelected(ticket.id); setCreating(false); }}><div><strong>{ticket.subject}</strong>{owner && <small>{ticket.companyName}</small>}<div className="crm-row-meta"><CrmBadge label={ticketStatuses[ticket.status]} tone={ticket.status === "RESOLVED" ? "success" : "warning"} />{ticket.priority === "HIGH" && <CrmBadge label="Priorité haute" tone="danger" />}</div><small>{ticket.reference} · {dateLabel(ticket.lastMessageAt)}</small></div><ChevronRight size={15} aria-hidden="true" /></button>)}</div> : <p className="saas-muted">Aucun ticket.</p>}
      {list.data && <CrmPageNav page={page} total={list.data.total} limit={list.data.limit} change={setPage} />}</CrmLoad>
    </section><section className="saas-card crm-detail saas-stack">{selected ? <><div className="saas-section-heading"><CrmIcon icon={ArrowLeft} label="Retour aux tickets" onClick={() => setSelected(null)} /><small>Conversation</small></div><CrmLoad loading={detail.isLoading} failed={detail.isError} retry={() => void detail.refetch()}>{detail.data && <TicketDetail key={detail.data.id} ticket={detail.data} owner={owner} root={root} userKey={userKey} action={action} />}</CrmLoad></> : <p className="saas-muted">Sélectionnez un ticket pour consulter ses échanges.</p>}</section></div>
  </section>;
}
