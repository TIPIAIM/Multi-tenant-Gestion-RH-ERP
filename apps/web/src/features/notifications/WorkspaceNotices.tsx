import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { Bell, ChevronDown, ChevronRight, ChevronUp, LoaderCircle, Info } from "lucide-react";
import { api } from "../../lib/api";
import { useAuth } from "../auth/auth.context";
import { workspaceNoticeIcons, workspaceNoticesKey, type NoticeModule, type Notices } from "./workspace-notices";
import { acknowledgeNoticeItems, noticeDestination, type NoticeItem, type WorkspaceNoticeData } from "./workspace-notice-state";
import "./workspace-notices.css";

const noticeDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });

export function WorkspaceNoticePanel({ module, notices }: { module: NoticeModule; notices: Notices }) {
  const Icon = workspaceNoticeIcons[module];
  const client = useQueryClient();
  const navigate = useNavigate();
  const { user } = useAuth();
  const id = useId();
  const key = workspaceNoticesKey(user);
  const [open, setOpen] = useState(false);

  const openNotice = useMutation({
    mutationFn: async (item: NoticeItem) => {
      const { data } = await api.put<{ data: { ids: string[] } }>(`/workspace-notices/${module}/read-items`, { ids: [item._id] });
      if (!data.data.ids.includes(item._id)) throw new Error("Notification indisponible.");
      return item;
    },
    onSuccess: async item => {
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData<WorkspaceNoticeData>(key, previous => {
        const current = previous?.[module];
        return current ? { ...previous, [module]: acknowledgeNoticeItems(current, [item._id]) } : previous;
      });
      void client.invalidateQueries({ queryKey: key, exact: true });
      navigate(noticeDestination(module, item).path);
    },
  });

  if (!open && notices.unread === 0) return null;
  return (
    <section className="workspace-notice-panel" aria-label="Notifications non lues du module">
      <button type="button" className="workspace-notice-toggle" aria-controls={id} aria-expanded={open} onClick={() => setOpen(value => !value)}>
        <span className="workspace-notice-heading-icon"><Bell size={15} aria-hidden="true" /></span>
        <span className="workspace-notice-heading-text">Notifications</span>
        {notices.unread > 0 && <strong aria-live="polite" title={`${notices.unread} notifications non lues`}>{notices.unread > 99 ? "99+" : notices.unread}<span className="workspace-notice-sr"> non lues</span></strong>}
        {open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
      </button>
      {open && <div id={id} className="workspace-notice-content">
        {openNotice.isError && <p className="workspace-notice-error" role="alert"><Info size={14} aria-hidden="true" /> Lecture non confirmée. Cliquez à nouveau pour réessayer.</p>}
        {notices.items.length > 0 ? <ul aria-label="Notifications à consulter">
          {notices.items.map(item => {
            const destination = noticeDestination(module, item);
            const busy = openNotice.isPending && openNotice.variables?._id === item._id;
            return <li key={item._id}>
              <button type="button" className="workspace-notice-row" title={destination.direct ? "Ouvrir le dossier concerné" : "Ouvrir le module concerné"} aria-label={`${item.title}. ${destination.direct ? "Ouvrir le dossier" : "Ouvrir le module"}`} disabled={openNotice.isPending} aria-busy={busy} onClick={() => openNotice.mutate(item)}>
                <span className="workspace-notice-item-icon"><Icon size={15} aria-hidden="true" /></span>
                <span className="workspace-notice-message">
                  <span className="workspace-notice-title">{item.title}</span>
                  <span className="workspace-notice-meta">{item.actorName && <span>{item.actorName}</span>}<time dateTime={item.createdAt}>{noticeDate.format(new Date(item.createdAt))}</time></span>
                </span>
                <span className="workspace-notice-row-end"><span className="workspace-notice-dot" aria-hidden="true" />{busy ? <LoaderCircle size={15} className="workspace-notice-spinner" aria-label="Ouverture en cours" /> : <ChevronRight size={15} aria-hidden="true" />}</span>
              </button>
            </li>;
          })}
        </ul> : <p className="workspace-notice-empty" role="status">{notices.unread > 0 ? "Actualisation des notifications…" : "Aucune notification non lue."}</p>}
        {notices.unread > notices.items.length && <div className="workspace-notice-footer">{notices.items.length} sur {notices.unread} non lues · les suivantes s’affichent après consultation.</div>}
      </div>}
    </section>
  );
}
