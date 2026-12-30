import { useId, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCircle2, ClipboardCheck, ChevronDown, ChevronUp, ChevronRight, ChevronLeft, Info, LoaderCircle } from "lucide-react";
import { useAuth } from "../../features/auth/auth.context";
import { getApiErrorMessage } from "../../features/auth/auth.api";
import { useTaskNotificationEvents } from "../../features/tasks/use-task-notification-events";
import { useTaskNoticePopups } from "../../features/tasks/task-popup-query";
import { useChangedInputs } from "../../lib/use-changed-inputs";
import { api } from "../../lib/api";
import "../../features/notifications/workspace-notices.css";

type TaskNotification = {
  id: string; taskId: string; kind: "ASSIGNED" | "COMPLETED"; title: string; message: string;
  readAt: string | null; createdAt: string;
};
type TaskNotificationsResponse = { items: TaskNotification[]; total: number; unreadCount: number; openTasks: number; asOf: string; page: number; limit: number };
const dateFormatter = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });

export default function TaskNotificationsPanel() {
  const { user } = useAuth();
  useTaskNotificationEvents(Boolean(user));
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(1);
  if (useChangedInputs([location.key, location.search]) && new URLSearchParams(location.search).get("notifications") === "1") setExpanded(true);
  const baseKey = ["tasks", "notifications", user?.tenantId, user?.id];
  const listKey = [...baseKey, "list", page, true];
  const popupQuery = useTaskNoticePopups(user?.tenantId, user?.id, Boolean(user));
  const unreadCount = popupQuery.data?.unreadCount ?? 0;
  const query = useQuery({
    queryKey: listKey,
    queryFn: async ({ signal }) => (await api.get<{ data: TaskNotificationsResponse }>("/tasks/notifications", { params: { page, unread: "1" }, signal })).data.data,
    enabled: Boolean(user && expanded),
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchOnWindowFocus: "always",
  });
  const read = useMutation({
    mutationFn: async (notification: TaskNotification) => {
      await api.patch(`/tasks/notifications/${notification.id}/read`);
      return notification;
    },
    onSuccess: async notification => {
      await client.cancelQueries({ queryKey: baseKey });
      client.setQueryData<TaskNotificationsResponse>(listKey, previous => previous ? {
        ...previous, items: previous.items.filter(item => item.id !== notification.id),
        total: Math.max(0, previous.total - Number(previous.items.some(item => item.id === notification.id))),
      } : previous);
      void client.invalidateQueries({ queryKey: baseKey });
      navigate(`/tasks?task=${encodeURIComponent(notification.taskId)}`);
    },
  });
  const unreadItems = query.data?.items.filter(item => !item.readAt) ?? [];
  const lastPage = Math.max(1, Math.ceil((query.data?.total ?? 0) / (query.data?.limit ?? 20)));
  if (useChangedInputs([query.data?.total, page]) && query.data && page > lastPage) setPage(lastPage);
  const error = read.error || query.error;
  return <section className="workspace-notice-panel" aria-label="Avis personnels de tâches">
    <button type="button" className="workspace-notice-toggle" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(value => !value)}>
      <span className="workspace-notice-heading-icon"><Bell size={15} aria-hidden="true" /></span>
      <span className="workspace-notice-heading-text">Avis personnels de tâches</span>
      {unreadCount > 0 && <strong title={`${unreadCount} tâches avec avis non lus`} aria-live="polite">{unreadCount > 99 ? "99+" : unreadCount}</strong>}
      {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
    </button>
    {expanded && <div className="workspace-notice-content" id={listId}>
      {error && <p className="workspace-notice-error" role="alert"><Info size={14}/>{getApiErrorMessage(error)}</p>}
      {!unreadItems.length ? <p className="workspace-notice-empty" role="status">{query.isFetching ? "Chargement…" : "Aucun avis non lu."}</p> : <ul aria-label="Avis personnels non lus">
        {unreadItems.map(notification => {
          const busy = read.isPending && read.variables?.id === notification.id;
          const Icon = notification.kind === "COMPLETED" ? CheckCircle2 : ClipboardCheck;
          return <li key={notification.id}><button type="button" className="workspace-notice-row" title="Ouvrir la tâche concernée" disabled={read.isPending} aria-busy={busy} onClick={() => read.mutate(notification)}>
            <span className="workspace-notice-item-icon"><Icon size={15} /></span>
            <span className="workspace-notice-message"><span className="workspace-notice-title">{notification.title || (notification.kind === "COMPLETED" ? "Tâche terminée" : "Nouvelle attribution")}</span><span className="workspace-notice-meta"><span>{notification.message}</span><time dateTime={notification.createdAt}>{dateFormatter.format(new Date(notification.createdAt))}</time></span></span>
            <span className="workspace-notice-row-end"><span className="workspace-notice-dot" />{busy ? <LoaderCircle className="workspace-notice-spinner" size={15} /> : <ChevronRight size={15} />}</span>
          </button></li>;
        })}
      </ul>}
      {lastPage > 1 && <nav className="workspace-notice-pagination" aria-label="Pages des avis"><button type="button" title="Précédent" aria-label="Page précédente" disabled={page === 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={15}/></button><span>{page} / {lastPage}</span><button type="button" title="Suivant" aria-label="Page suivante" disabled={page === lastPage} onClick={() => setPage(p => p + 1)}><ChevronRight size={15}/></button></nav>}
    </div>}
  </section>;
}