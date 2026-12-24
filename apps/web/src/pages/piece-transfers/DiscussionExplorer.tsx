import { useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, FileText, Image, Link2, LoaderCircle, MessageCircle, Mic, Search, UserPlus, UsersRound, X } from "lucide-react";
import { useAuth } from "../../features/auth/auth.context";
import { getApiErrorMessage } from "../../features/auth/auth.api";
import { addDiscussionParticipants, getPieceTransferMessages, getPieceTransferRecipients } from "../../features/piece-transfers/piece-transfer.api";
import type { PieceTransferDetail, PieceTransferMessage, PieceTransferRecipientOption } from "../../features/piece-transfers/piece-transfer.types";
import CommunicationAvatar from "./CommunicationAvatar";
import CommunicationAttachmentCard from "./CommunicationAttachmentCard";
import type { CommunicationFileSource } from "./communication-document-utils";
import { extractDiscussionLinks } from "./discussion-link-utils";
import { LinkifiedText } from "./discussion-links";
import { galleryFileMatches, groupGalleryByDate, matchesDiscussionText, type GalleryKind } from "./discussion-gallery-utils";
import "./discussion-explorer.css";

export type DiscussionExplorerMode = "SEARCH" | "GALLERY" | "MEMBERS" | "MENTIONS";

type Attachment = PieceTransferMessage["attachments"][number];
type Props = {
  transfer: PieceTransferDetail;
  mode: DiscussionExplorerMode;
  onClose: () => void;
  onOpenFile: (source: CommunicationFileSource) => void;
  onDownloadFile: (messageId: string | undefined, index: number, name: string) => void;
};
const dateFormat = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
function dateLabel(value?: string) { return value && Number.isFinite(new Date(value).getTime()) ? dateFormat.format(new Date(value)) : ""; }
function useDebounced(value: string) {
  const [debounced, setDebounced] = useState(value.trim());
  useEffect(() => { const timer = window.setTimeout(() => setDebounced(value.trim()), 250); return () => window.clearTimeout(timer); }, [value]);
  return debounced;
}
function Loading() { return <div className="discussion-explorer-state" role="status"><LoaderCircle size={18} className="is-spinning" /> Chargement…</div>; }
function Pager({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  if (pages < 2) return null;
  return <nav className="discussion-pager" aria-label="Pagination">
    <button type="button" disabled={page <= 1} aria-label="Page précédente" onClick={() => onChange(page - 1)}><ChevronLeft size={16}/></button>
    <span>{page} / {pages}</span>
    <button type="button" disabled={page >= pages} aria-label="Page suivante" onClick={() => onChange(page + 1)}><ChevronRight size={16}/></button>
  </nav>;
}
function Members({ transfer }: { transfer: PieceTransferDetail }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const term = useDebounced(search);
  const [selected, setSelected] = useState<Map<string, PieceTransferRecipientOption>>(new Map());
  const [groupName, setGroupName] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState("");
  const current = transfer.participants ?? [];
  const currentIds = new Set(current.map(person => person.userId));
  const canAdd = transfer.permissions.canAddParticipants === true && transfer.status === "ACTIVE";
  const directory = useInfiniteQuery({
    queryKey: ["piece-transfers", "participants-directory", transfer.id, user?.id, term],
    enabled: canAdd,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => getPieceTransferRecipients({ search: term || undefined, page: pageParam, limit: 50 }),
    getNextPageParam: page => page.pagination.page < page.pagination.pages ? page.pagination.page + 1 : undefined,
    staleTime: 30_000,
  });
  const eligible = (directory.data?.pages.flatMap(page => page.items) ?? []).filter(account => account.userId !== user?.id && !currentIds.has(account.userId));
  const chosen = [...selected.values()].filter(account => !currentIds.has(account.userId));
  const mutation = useMutation({
    mutationFn: () => addDiscussionParticipants(transfer.id, chosen.map(account => account.userId), groupName.trim() || undefined),
    onSuccess: async result => {
      setNotice(result.addedCount ? `${result.addedCount} participant(s) ajouté(s).` : "Ces personnes participent déjà à la discussion.");
      setSelected(new Map()); setConfirmed(false); setGroupName("");
      await client.invalidateQueries({ queryKey: ["piece-transfers"] });
    },
  });
  function toggle(account: PieceTransferRecipientOption) {
    setConfirmed(false); setNotice("");
    setSelected(previous => {
      const next = new Map(previous);
      if (next.has(account.userId)) next.delete(account.userId);
      else if (next.size < 500) next.set(account.userId, account);
      return next;
    });
  }
  return <>
    <section className="discussion-members">
      <h3><UsersRound size={16}/> Participants <span>{current.length}</span></h3>
      {current.map(person => <div className="discussion-member-row" key={person.userId}>
        <span className="discussion-member-avatar"><CommunicationAvatar transferId={transfer.id} userId={person.userId} name={person.fullName}/></span>
        <span><strong>{person.fullName}{person.userId === user?.id ? " (vous)" : ""}</strong>
          {person.addedAt && <small>Ajouté le {dateLabel(person.addedAt)}</small>}</span>
        {person.userId === transfer.senderUserId && <small>Créateur</small>}
      </div>)}
    </section>
    {canAdd && <section className="discussion-members-add">
      <h3><UserPlus size={16}/> Ajouter des participants</h3>
      <label className="discussion-explorer-search"><Search size={16}/><input aria-label="Rechercher un agent" placeholder="Rechercher un agent" maxLength={120} value={search} onChange={event => setSearch(event.target.value)}/></label>
      {chosen.length > 0 && <div className="discussion-member-selection">{chosen.map(account => <button type="button" key={account.userId} onClick={() => toggle(account)} disabled={mutation.isPending} aria-label={`Retirer ${account.fullName}`}>{account.fullName}<X size={13}/></button>)}</div>}
      {directory.isLoading ? <Loading/> : directory.isError ? <p role="alert">{getApiErrorMessage(directory.error)}</p> : <div className="discussion-member-directory">
        {eligible.map(account => <label key={account.userId} className="discussion-member-option">
          <input type="checkbox" checked={selected.has(account.userId)} disabled={mutation.isPending || (!selected.has(account.userId) && selected.size >= 500)} onChange={() => toggle(account)}/>
          <span><strong>{account.fullName}</strong><small>{account.agent?.serviceName || account.email}</small></span>
        </label>)}
        {!eligible.length && <p>Aucun autre agent sur cette page.</p>}
        {directory.hasNextPage && <button type="button" className="discussion-inline-action" disabled={directory.isFetchingNextPage} onClick={() => void directory.fetchNextPage()}>Afficher plus</button>}
      </div>}
      {transfer.recipientCount === 1 && transfer.audienceMode === "SELECTED" && chosen.length > 0 && <label className="discussion-member-name">Nom du groupe (facultatif)<input maxLength={180} value={groupName} onChange={event => setGroupName(event.target.value)} placeholder="Nom de la discussion"/></label>}
      <label className="discussion-history-consent"><input type="checkbox" checked={confirmed} disabled={mutation.isPending || !chosen.length} onChange={event => setConfirmed(event.target.checked)}/><span>J’autorise ces personnes à consulter tout l’historique et les pièces encore disponibles de cette discussion.</span></label>
      {mutation.isError && <p role="alert" className="discussion-explorer-error">{getApiErrorMessage(mutation.error)}</p>}
      {notice && <p role="status" className="discussion-explorer-success"><Check size={16}/>{notice}</p>}
      <button type="button" className="discussion-primary-action" disabled={!chosen.length || !confirmed || mutation.isPending} onClick={() => mutation.mutate()}>
        {mutation.isPending ? <LoaderCircle size={17} className="is-spinning"/> : <UserPlus size={17}/>} Ajouter {chosen.length || ""}</button>
    </section>}
  </>;
}

const galleryTabs = [{ kind: "MEDIA", label: "Images", icon: Image }, { kind: "DOCUMENTS", label: "Documents", icon: FileText }, { kind: "LINKS", label: "Liens", icon: Link2 }, { kind: "AUDIO", label: "Vocaux", icon: Mic }] as const;
type GalleryRecord = { file: Attachment; messageId?: string; sender: string; createdAt?: string };
const timeFormat = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
function timeLabel(value?: string) { return value && Number.isFinite(new Date(value).getTime()) ? timeFormat.format(new Date(value)) : ""; }

function Records({ transfer, mode, onOpenFile, onDownloadFile }: Omit<Props, "onClose">) {
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const term = useDebounced(search);
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState<GalleryKind | "ALL">(mode === "GALLERY" ? "MEDIA" : "ALL");
  const [anchor, setAnchor] = useState<string | null>(null);
  const contextRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const mentions = mode === "MENTIONS";
  const gallery = !mentions && kind !== "ALL";
  const settling = !anchor && search.trim() !== term;
  const query = useQuery({
    queryKey: ["piece-transfers", "discussion-explorer", transfer.id, user?.id, mode, kind, term, page, anchor],
    queryFn: () => getPieceTransferMessages(transfer.id, page, anchor ? { anchorId: anchor, limit: 30 } : {
      search: term || undefined,
      kind: mentions ? "MENTIONS" : kind === "ALL" ? undefined : kind,
      limit: gallery ? 24 : 30,
    }),
    enabled: !settling && Boolean(anchor || gallery || mentions || term),
    staleTime: 5_000,
  });
  useEffect(() => {
    if (anchor && query.data) contextRef.current?.scrollIntoView({ block: "center" });
    else scrollRef.current?.scrollTo({ top: 0 });
  }, [anchor, query.data, page, kind, term]);
  const messages = query.data?.items ?? [];
  const rootAttachment: Attachment | null = transfer.originalFileName && transfer.fileStatus === "AVAILABLE" ?
    { index: 0, originalFileName: transfer.originalFileName, mimeType: transfer.mimeType ?? "", bytes: transfer.bytes ?? 0, status: transfer.fileStatus, canView: transfer.permissions.canView, canDownload: transfer.permissions.canDownload } : null;
  const lastPage = Math.max(1, query.data?.pagination.pages ?? 1);
  const rootMatches = !gallery && !mentions && !anchor && page === 1 && Boolean(term) && matchesDiscussionText(term, transfer.description, rootAttachment?.originalFileName, transfer.senderName);
  const links = useMemo(() => {
    if (!gallery || kind !== "LINKS") return [];
    const result = messages.flatMap(message => extractDiscussionLinks(message.body).map(link => ({ ...link, key: `${message.id}:${link.start}`, sender: message.senderName, at: message.createdAt })));
    if (page === lastPage && matchesDiscussionText(term, transfer.description, transfer.senderName)) result.push(...extractDiscussionLinks(transfer.description).map(link => ({ ...link, key: `root:${link.start}`, sender: transfer.senderName, at: transfer.createdAt })));
    return result;
  }, [messages, gallery, kind, page, lastPage, term, transfer.description, transfer.senderName, transfer.createdAt]);
  function attachmentCard(file: Attachment, messageId?: string, tile = false) {
    return <CommunicationAttachmentCard key={`${messageId ?? "root"}:${file.index}`} transferId={transfer.id} messageId={messageId} index={file.index} attachment={file}
      galleryTile={tile}
      onView={() => onOpenFile({ transferId: transfer.id, messageId, index: file.index, fileName: file.originalFileName, mimeType: file.mimeType, bytes: file.bytes, canDownload: file.canDownload,
        galleryItems: tile ? displayedFiles.filter(record => record.file.canView).map(record => ({ transferId: transfer.id, messageId: record.messageId, index: record.file.index, fileName: record.file.originalFileName, mimeType: record.file.mimeType, bytes: record.file.bytes, canDownload: record.file.canDownload })) : undefined })} onDownload={() => onDownloadFile(messageId, file.index, file.originalFileName)}/>;
  }
  function messageResult(message: PieceTransferMessage) {
    return <article key={message.id} ref={anchor === message.id ? contextRef : undefined} className={`discussion-result ${anchor === message.id ? "is-highlighted" : ""}`}>
      <header><strong>{message.senderName}</strong><time>{dateLabel(message.createdAt)}</time></header>
      {message.status === "DELETED" ? <p>Message supprimé.</p> : <>
        {message.body && <p><LinkifiedText text={message.body}/></p>}
        {message.attachments.filter(file => file.status !== "DELETED" && (file.canView || file.canDownload)).map(file => attachmentCard(file, message.id))}
      </>}
      {!anchor && <button type="button" className="discussion-inline-action" onClick={() => setAnchor(message.id)}>Voir le contexte <ChevronRight size={14}/></button>}
    </article>;
  }
  const displayedFiles: GalleryRecord[] = kind !== "ALL" && kind !== "LINKS" ? messages.flatMap(message => message.attachments.filter(file => galleryFileMatches(file, kind, term, message.senderName, message.body)).map(file => ({ file, messageId: message.id, sender: message.senderName, createdAt: message.createdAt }))) : [];
  if (kind !== "ALL" && kind !== "LINKS" && page === lastPage && rootAttachment && galleryFileMatches(rootAttachment, kind, term, transfer.senderName, transfer.description)) displayedFiles.push({ file: rootAttachment, sender: transfer.senderName, createdAt: transfer.createdAt });
  const fileGroups = groupGalleryByDate(displayedFiles);
  const placeholder = mentions ? "Rechercher une mention" : kind === "MEDIA" ? "Nom, légende ou expéditeur" : kind === "DOCUMENTS" ? "Nom, extension ou expéditeur" : kind === "LINKS" ? "Lien ou expéditeur" : kind === "AUDIO" ? "Nom ou expéditeur" : "Rechercher dans la discussion";
  const clearSearch = () => { setSearch(""); setPage(1); };
  return <>
    {anchor ? <button type="button" className="discussion-inline-action" onClick={() => setAnchor(null)}><ArrowLeft size={15}/> Retour aux résultats</button>
      : <div className="discussion-gallery-toolbar">
        {!mentions && <nav className="discussion-gallery-tabs" aria-label="Filtrer par type de contenu">{mode === "SEARCH" && <button key="ALL" type="button" aria-pressed={kind === "ALL"} onClick={() => { setKind("ALL"); setPage(1); }}><MessageCircle size={15}/><span>Tout</span></button>}{galleryTabs.map(tab => <button key={tab.kind} type="button" aria-pressed={kind === tab.kind} onClick={() => { setKind(tab.kind); setPage(1); }}><tab.icon size={15}/><span>{tab.label}</span></button>)}</nav>}
        <div className="discussion-explorer-search"><Search size={16} aria-hidden="true"/><input aria-label={placeholder} placeholder={placeholder} autoFocus={mode === "SEARCH"} maxLength={160} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} onKeyDown={event => { if (event.key === "Escape" && search) { event.preventDefault(); event.stopPropagation(); clearSearch(); } }}/>{settling || query.isFetching ? <LoaderCircle size={15} className="is-spinning" aria-label="Recherche en cours"/> : null}{search && <button type="button" aria-label="Effacer la recherche" title="Effacer" onClick={clearSearch}><X size={15}/></button>}</div>
      </div>}
    <div ref={scrollRef} className="discussion-results-scroll" aria-busy={settling || query.isFetching}>
      {settling || query.isLoading ? <Loading/> : query.isError ? <p role="alert" className="discussion-explorer-error">{getApiErrorMessage(query.error)} <button className="discussion-inline-action" type="button" onClick={() => void query.refetch()}>Réessayer</button></p>
        : !anchor && !gallery && !mentions && !term ? <div className="discussion-explorer-state"><Search size={22}/> Texte, expéditeur ou nom de fichier.</div>
        : anchor ? <div className="discussion-search-results">{messages.map(messageResult)}</div>
        : gallery && kind === "LINKS" ? <div className="discussion-link-list">
          {links.map(link => <article key={link.key}><Link2 size={17}/><div><a href={link.href} target="_blank" rel="noopener noreferrer">{link.text}</a><small>{link.sender} · {dateLabel(link.at)}</small></div></article>)}
          {!links.length && <div className="discussion-explorer-state"><Link2 size={24}/>{term ? "Aucun lien correspondant." : "Aucun lien partagé."}{term && <button type="button" className="discussion-inline-action" onClick={clearSearch}>Effacer la recherche</button>}</div>}
        </div>
        : gallery ? <div className="discussion-gallery-groups">
          {fileGroups.map(group => <section className="discussion-gallery-group" key={group.day}><h3>{group.day}</h3><div className={`discussion-gallery ${kind === "MEDIA" ? "is-media" : ""}`}>
            {group.records.map(({ file, messageId, sender, createdAt }) => <article className="discussion-gallery-record" key={`${messageId ?? "root"}:${file.index}`}>
              {attachmentCard(file, messageId, kind === "MEDIA")}
              <div className="discussion-gallery-meta"><span title={sender}>{sender}</span><time dateTime={createdAt}>{timeLabel(createdAt)}</time>{messageId && <button type="button" aria-label={`Voir le message de ${sender}`} title="Voir le message" onClick={() => setAnchor(messageId)}><MessageCircle size={14}/></button>}</div>
            </article>)}
          </div></section>)}
          {!displayedFiles.length && <div className="discussion-explorer-state"><FileText size={24}/>{term ? "Aucun fichier correspondant." : kind === "MEDIA" ? "Aucune image partagée." : kind === "AUDIO" ? "Aucun vocal partagé." : "Aucun document partagé."}{term && <button type="button" className="discussion-inline-action" onClick={clearSearch}>Effacer la recherche</button>}</div>}
        </div>
        : <div className="discussion-search-results">
          {rootMatches && <article className="discussion-result"><header><strong>{transfer.senderName} · Message initial</strong><time>{dateLabel(transfer.createdAt)}</time></header>{transfer.description && <p><LinkifiedText text={transfer.description}/></p>}{rootAttachment && attachmentCard(rootAttachment)}</article>}
          {messages.map(messageResult)}
          {!messages.length && !rootMatches && <div className="discussion-explorer-state">{mentions ? "Aucune mention." : "Aucun résultat."}</div>}
        </div>}
    </div>
    {!anchor && !settling && <Pager page={page} pages={query.data?.pagination.pages ?? 1} onChange={setPage}/>}
  </>;
}

export default function DiscussionExplorer(props: Props) {
  const label = props.mode === "MEMBERS" ? "Participants" : props.mode === "GALLERY" ? "Médias, documents et liens" : props.mode === "MENTIONS" ? "Mes mentions" : "Recherche";
  return <section className="discussion-explorer" aria-label={label} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); props.onClose(); } }}>
    <header className="discussion-explorer-header"><strong>{label}</strong><button type="button" autoFocus={props.mode === "MEMBERS" || props.mode === "GALLERY"} aria-label="Fermer le panneau" data-tooltip="Fermer" onClick={props.onClose}><X size={17}/></button></header>
    {props.mode === "MEMBERS" ? <div className="discussion-explorer-scroll"><Members transfer={props.transfer}/></div> : <Records {...props}/>}
  </section>;
}
