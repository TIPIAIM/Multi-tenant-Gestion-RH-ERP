import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Award, CalendarDays, ClipboardCheck, Clock3, GraduationCap, MapPinned } from "lucide-react";
import { api } from "../../lib/api";
import "./workspace-notices.css";

type Module = "tasks" | "attendance" | "leaves" | "evaluations" | "trainings" | "roadmaps";
export const workspaceNoticeIcons = {
  tasks: ClipboardCheck, attendance: Clock3, leaves: CalendarDays,
  evaluations: Award, trainings: GraduationCap, roadmaps: MapPinned,
};
type Notices = { unread: number; snapshot: string; items: { _id: string; actorName?: string; title: string; createdAt: string }[] };
const modulePaths: Record<string, Module> = {
  "/tasks": "tasks", "/attendance": "attendance", "/leaves": "leaves",
  "/evaluations": "evaluations", "/trainings": "trainings",
  "/roadmaps": "roadmaps",
};
export const noticeModule = (path: string) => modulePaths[path];

export function useWorkspaceNotices(user?: { id: string; tenantId?: string | null; role: string } | null) {
  return useQuery({
    queryKey: ["workspace-notices", user?.tenantId, user?.id],
    enabled: Boolean(user && ["RH_MANAGER", "TENANT_ADMIN", "DIRECTION", "SERVICE_MANAGER"].includes(user.role)),
    queryFn: async ({ signal }) => (await api.get<{ data: Partial<Record<Module, Notices>> }>("/workspace-notices", { signal })).data.data,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  });
}

export function WorkspaceNoticePanel({ module, notices }: { module: Module; notices: Notices }) {
  const Icon = workspaceNoticeIcons[module];
  const client = useQueryClient();
  const markRead = useMutation({
    mutationFn: () => api.put(`/workspace-notices/${module}/read`, { through: notices.snapshot }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["workspace-notices"] }),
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
        <button type="button" disabled={markRead.isPending} onClick={() => markRead.mutate()}>
          {markRead.isPending ? "Enregistrement…" : "Tout marquer comme lu"}
        </button>
        {markRead.isError && <p role="alert">Impossible de marquer les notifications comme lues. Réessayez.</p>}
      </> : <p>Aucune notification non lue.</p>}
    </details>
  );
}
