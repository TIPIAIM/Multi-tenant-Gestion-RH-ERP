import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { isTaskPopup, unreadTaskCount, type TaskPopup } from "./task-popup-state";
import { notificationPollingInterval } from "../notifications/polling-interval";

export type TaskPopupSnapshot = { items: TaskPopup[]; unreadCount: number };
type PopupPage = TaskPopupSnapshot & { page: number; total: number; limit: number; asOf: string };

// Fetch a bounded preview, not every page of historical popups.
// The server counts all distinct unread tasks; the full paginated list remains available.
async function getPopups(signal: AbortSignal): Promise<TaskPopupSnapshot> {
  const response = await api.get<{ data: PopupPage }>("/tasks/notifications/popups", {
    params: { page: 1 }, signal,
  });
  const result = response.data.data;
  const items = result.items.filter(isTaskPopup);
  return { items, unreadCount: Math.max(0, Number.isFinite(result.unreadCount) ? result.unreadCount : unreadTaskCount(items)) };
}

export function useTaskNoticePopups(tenantId?: string | null, userId?: string, enabled = true) {
  return useQuery({
    queryKey: ["tasks", "notifications", tenantId, userId, "popups"],
    enabled: Boolean(enabled && tenantId && userId),
    queryFn: ({ signal }) => getPopups(signal),
    retry: false,
    staleTime: 1000,
    refetchInterval: current => notificationPollingInterval(current.state, 10_000),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
}
