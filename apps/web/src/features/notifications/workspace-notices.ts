import { useQuery } from "@tanstack/react-query";
import { Award, CalendarDays, ClipboardCheck, Clock3, GraduationCap, MapPinned, FileBarChart2, Users, UsersRound, Building2, Wallet, BriefcaseBusiness, FileCheck2, FileBadge, Settings2, Files, DatabaseBackup } from "lucide-react";
import { api } from "../../lib/api";
import type { WorkspaceNoticeData } from "./workspace-notice-state";
import { notificationPollingInterval } from "./polling-interval";
export { noticeModule, type NoticeModule, type Notices } from "./workspace-notice-state";

export const workspaceNoticesKey = (user?: { id: string; tenantId?: string | null; role: string } | null) => ["workspace-notices", user?.tenantId, user?.id, user?.role] as const;
export const workspaceNoticeIcons = {
  tasks: ClipboardCheck, attendance: Clock3, leaves: CalendarDays,
  evaluations: Award, trainings: GraduationCap, roadmaps: MapPinned,
  reports: FileBarChart2, agents: Users, users: UsersRound, organisation: Building2,
  payroll: Wallet, recruitment: BriefcaseBusiness, attestations: FileCheck2, certificats: FileBadge,
  settings: Settings2, files: Files, backups: DatabaseBackup,
};

export function useWorkspaceNotices(user?: { id: string; tenantId?: string | null; role: string } | null, enabled = true) {
  return useQuery({
    queryKey: workspaceNoticesKey(user),
    enabled: Boolean(user && enabled),
    queryFn: async ({ signal }) => (await api.get<{ data: WorkspaceNoticeData }>("/workspace-notices", { signal })).data.data,
    retry: false,
    refetchInterval: current => notificationPollingInterval(current.state, 10_000),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
}
