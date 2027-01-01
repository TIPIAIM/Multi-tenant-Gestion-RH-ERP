import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Clock3, Download, Eye, FileText, Inbox, Paperclip, UserRound, X } from "lucide-react";
import { useAuth } from "../../features/auth/auth.context";
import { saasGet } from "../../features/saas/saas-api";
import { crmPost, type SupportAttachment, type SupportSummary, type Ticket, type TicketMessage, type useCrmAction } from "../../features/saas/crm-api";
import { api } from "../../lib/api";
import { CrmIcon } from "./SaasCrmUi";

export function useSupportSummary(root: string, userKey: string, owner: boolean) {
  return useQuery({ queryKey: ["saas", "crm", userKey, owner, "support-summary"], queryFn: ({ signal }) => saasGet<SupportSummary>(root + "/summary", signal), retry: false, staleTime: 30_000, refetchInterval: 60_000, refetchIntervalInBackground: false });
}
const formatDuration = (ms: number | null | undefined) => ms == null ? "—" : ms < 60_000 ? "< 1 min" : ms < 3600_000 ? `${Math.round(ms / 60_000)} min` : ms < 86400_000 ? `${Math.round(ms / 3600_000 * 10) / 10} h` : `${Math.round(ms / 86400_000 * 10) / 10} j`;
export type SupportFilter = "ALL" | "OPEN" | "UNREAD" | "HIGH" | "UNASSIGNED" | "RESOLVED";
export function SupportMetrics({ data, owner, active, choose }: { data?: SupportSummary; owner: boolean; active: SupportFilter; choose: (filter: SupportFilter) => void }) {
  const items = [{ id: "UNREAD" as const, label: "Non lus", value: data?.unread, icon: Inbox }, { id: "OPEN" as const, label: "Nouveaux", value: data?.open, icon: Clock3 }, ...(owner ? [{ id: "HIGH" as const, label: "Priorité haute", value: data?.high, icon: AlertTriangle }, { id: "UNASSIGNED" as const, label: "À attribuer", value: data?.unassigned, icon: UserRound }] : [{ id: "RESOLVED" as const, label: "Résolus", value: data?.resolved, icon: CheckCircle2 }])];
  return <div className="saas-stack"><div className="support-metrics">{items.map(({ id, label, value, icon: Icon }) => <button key={id} type="button" className="support-metric" aria-pressed={active === id} onClick={() => choose(active === id ? "ALL" : id)}><Icon size={15} aria-hidden="true" /><strong>{value ?? "—"}</strong><small>{label}</small></button>)}</div>{owner && <div className="support-indicators"><span title={`Mesuré sur ${data?.firstReplySamples ?? 0} ticket(s) avec première réponse enregistrée`}>Première réponse <strong>{formatDuration(data?.firstReplyMs)}</strong></span><span>Résolution <strong>{formatDuration(data?.resolutionMs)}</strong></span><span title={`${data?.rated ?? 0} évaluation(s)`}>Satisfaction <strong>{data?.satisfaction == null ? "—" : `${data.satisfaction.toFixed(1)} / 5`}</strong></span></div>}</div>;
}
export function SupportFilePicker({ files, setFiles, disabled }: { files: File[]; setFiles: (files: File[]) => void; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null), [error, setError] = useState("");
  return <div className="support-files"><input ref={input} type="file" multiple accept="image/png,image/jpeg,image/webp,application/pdf" hidden onChange={event => { const selected = Array.from(event.target.files ?? []); event.target.value = ""; if (files.length + selected.length > 2 || selected.some(file => file.size < 1 || file.size > 1024 * 1024 || !["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(file.type))) { setError("Deux fichiers PNG, JPEG, WebP ou PDF de 1 Mo maximum."); return; } setError(""); setFiles([...files, ...selected]); }} disabled={disabled} /><div className="crm-inline"><CrmIcon icon={Paperclip} label="Ajouter une pièce jointe" disabled={disabled || files.length >= 2} onClick={() => input.current?.click()} /><small>Pièces jointes · 2 fichiers, 1 Mo chacun</small></div>{error && <small role="alert">{error}</small>}{files.map((file, index) => <div className="support-file" key={`${file.name}-${index}`}><FileText size={15} aria-hidden="true" /><span>{file.name}<small>{Math.ceil(file.size / 1024)} Ko</small></span><CrmIcon icon={X} label={`Retirer ${file.name}`} disabled={disabled} onClick={() => { setFiles(files.filter((_, i) => i !== index)); setError(""); }} /></div>)}</div>;
}
function AttachmentCard({ file, root, ticketId, allowImagePreview }: { file: SupportAttachment; root: string; ticketId: string; allowImagePreview: boolean }) {
  const [preview, setPreview] = useState<string | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const lock = useRef(false);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  async function open(download: boolean) {
    if (lock.current) return; lock.current = true; setBusy(true); setError("");
    try { const response = await api.get<Blob>(`/saas${root}/${ticketId}/attachments/${file.id}`, { responseType: "blob" }); const url = URL.createObjectURL(new Blob([response.data], { type: download ? "application/octet-stream" : file.mime })); if (download) { const link = document.createElement("a"); link.href = url; link.download = file.name; document.body.appendChild(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000); } else setPreview(url); }
    catch { setError("Pièce jointe indisponible."); } finally { lock.current = false; setBusy(false); }
  }
  return <div className="support-attachment"><div className="support-file"><FileText size={16} aria-hidden="true" /><span>{file.name}<small>{Math.ceil(file.size / 1024)} Ko</small></span>{allowImagePreview && file.mime.startsWith("image/") && <CrmIcon icon={preview ? X : Eye} label={preview ? "Fermer l’aperçu" : "Afficher l’image"} disabled={busy} onClick={() => preview ? setPreview(null) : void open(false)} />}<CrmIcon icon={Download} label={`Télécharger ${file.name}`} disabled={busy} onClick={() => void open(true)} /></div>{preview && <img className="support-image-preview" src={preview} alt={file.name} />}{error && <small role="alert">{error}</small>}</div>;
}
export function SupportAttachments({ message, root, ticketId, allowImagePreview = true }: { message: TicketMessage; root: string; ticketId: string; allowImagePreview?: boolean }) { return message.attachments?.length ? <div className="support-attachments">{message.attachments.map(file => <AttachmentCard key={file.id + String(allowImagePreview)} file={file} root={root} ticketId={ticketId} allowImagePreview={allowImagePreview} />)}</div> : null; }
export function useReadSupportMessage({ root, ticketId, seenMessageId, userKey, owner, updatedAt }: { root: string; ticketId: string; seenMessageId?: string | null; userKey: string; owner: boolean; updatedAt: number }) {
  const client = useQueryClient(), marked = useRef("");
  useEffect(() => {
    const mark = () => {
      if (!seenMessageId || marked.current === seenMessageId || document.visibilityState === "hidden") return;
      marked.current = seenMessageId;
      void crmPost(`${root}/${ticketId}/read`, { messageId: seenMessageId }).then(async () => {
        await Promise.all([client.invalidateQueries({ queryKey: ["saas", "crm", userKey, owner, "tickets"] }), client.invalidateQueries({ queryKey: ["saas", "crm", userKey, owner, "support-summary"] }), client.invalidateQueries({ queryKey: ["saas", "alerts"] })]);
      }).catch(() => { if (marked.current === seenMessageId) marked.current = ""; });
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [client, owner, root, seenMessageId, ticketId, updatedAt, userKey]);
}
export function TicketAssignment({ ticket, root, userKey, action }: { ticket: Ticket; root: string; userKey: string; action: ReturnType<typeof useCrmAction> }) {
  const { user } = useAuth(), self = `${user?.tenantId ?? ""}:${user?.id ?? ""}`, [value, setValue] = useState(ticket.assigneeKey ?? "");
  const options = useQuery({ queryKey: ["saas", "crm", userKey, "support-assignees"], queryFn: ({ signal }) => saasGet<{ items: { key: string; name: string }[]; canReassign: boolean }>(root + "/assignees", signal), retry: false, staleTime: 60_000, enabled: ticket.status !== "RESOLVED" });
  const blocked = Boolean(ticket.assigneeKey && ticket.assigneeKey !== self && !options.data?.canReassign);
  if (ticket.status === "RESOLVED") return <small>Pris en charge par : {ticket.assigneeName || "Non attribué"}</small>;
  return <form className="support-assignment" onSubmit={async event => { event.preventDefault(); await action.run(() => crmPost(`${root}/${ticket.id}/assignment`, { revision: ticket.revision, assigneeKey: value || null }), "Attribution mise à jour."); }}><label>Responsable<select value={value} onChange={event => setValue(event.target.value)} disabled={blocked || !options.data || action.busy}><option value="">Non attribué</option>{ticket.assigneeKey && !options.data?.items.some(item => item.key === ticket.assigneeKey) && <option value={ticket.assigneeKey}>{ticket.assigneeName || "Responsable actuel"}</option>}{options.data?.items.map(item => <option key={item.key} value={item.key}>{item.name}{item.key === self ? " (moi)" : ""}</option>)}</select></label><button className="saas-secondary" type="submit" disabled={blocked || !options.data || action.busy || value === (ticket.assigneeKey ?? "")} title="Enregistrer l’attribution"><UserRound size={15} aria-hidden="true" /> Attribuer</button></form>;
}
