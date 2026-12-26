import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { isTaskPopup, type TaskPopup } from "./task-popup-state";

type PopupPage = { items: TaskPopup[]; page: number; total: number; limit: number; asOf: string };

async function getPopups(signal: AbortSignal): Promise<TaskPopup[]> {
  const items: TaskPopup[] = [];
  let page = 1;
  let asOf: string | undefined;
  for (;;) {
    const response = await api.get<{ data: PopupPage }>("/tasks/notifications/popups", {
      params: { page, asOf }, signal,
    });
    const result = response.data.data;
    items.push(...result.items.filter(isTaskPopup));
    asOf = result.asOf;
    if (page * result.limit >= result.total || result.items.length === 0) return items;
    page += 1;
  }
}

export function useTaskNoticePopups(tenantId?: string | null, userId?: string, enabled = true) {
  return useQuery({
    queryKey: ["tasks", "notifications", tenantId, userId, "popups"],
    enabled: Boolean(enabled && tenantId && userId),
    queryFn: ({ signal }) => getPopups(signal),
    retry: false,
    staleTime: 1000,
    refetchInterval: (current) => {
      const status = (current.state.error as { response?: { status?: number } } | null)?.response?.status;
      return status === 401 || status === 403 ? false : 5000;
    },
    refetchOnWindowFocus: "always",
  });
}
