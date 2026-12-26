import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useAuth } from "../auth/auth.context";
import { workspaceNoticeIcons, type NoticeModule, type Notices } from "./workspace-notices";
import "./workspace-notices.css";

export function WorkspaceNoticePanel({ module, notices }: { module: NoticeModule; notices: Notices }) {
  const Icon = workspaceNoticeIcons[module];
  const client = useQueryClient();
  const { user } = useAuth();
  const markRead = useMutation({
    mutationFn: () => api.put(`/workspace-notices/${module}/read`, { through: notices.snapshot }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["workspace-notices", user?.tenantId, user?.id, user?.role], exact: true }),
  });
  return (
    <details className="workspace-notice-panel">
      <summary>
        <Icon size={15} aria-hidden="true" />
        <span>Notifications du module</span>
        {notices.unread > 0 && <strong>{notices.unread} non lue{notices.unread > 1 ? "s" : ""}</strong>}
      </summary>
      {notices.unread ? <>
        <ul>{notices.items.map(item => (
          <li key={item._id}>
            <span>{item.title}{item.actorName && <> · {item.actorName}</>}</span>
            <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</time>
          </li>
        ))}</ul>
        {notices.unread > notices.items.length && <p>{notices.items.length} dernières notifications sur {notices.unread} non lues.</p>}
        <button type="button" disabled={markRead.isPending} onClick={() => markRead.mutate()}>
          {markRead.isPending ? "Enregistrement…" : "Tout marquer comme lu"}
        </button>
        {markRead.isError && <p role="alert">Impossible de marquer les notifications comme lues. Réessayez.</p>}
      </> : <p>Aucune notification non lue.</p>}
    </details>
  );
}
