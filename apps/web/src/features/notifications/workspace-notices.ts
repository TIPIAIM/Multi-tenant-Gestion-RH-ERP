import { useQuery } from "@tanstack/react-query";
import { Award, CalendarDays, ClipboardCheck, Clock3, GraduationCap, MapPinned, FileBarChart2, Users, UsersRound, Building2, Wallet, BriefcaseBusiness, FileCheck2, FileBadge, Settings2, Files, DatabaseBackup } from "lucide-react";
import { api } from "../../lib/api";
import type { NoticeModule } from "./workspace-notice-state";
export { noticeModule, type NoticeModule } from "./workspace-notice-state";

export type Notices = { unread: number; snapshot: string; items: { _id: string; actorName?: string; title: string; createdAt: string }[] };
export const workspaceNoticeIcons = {
  tasks: ClipboardCheck, attendance: Clock3, leaves: CalendarDays,
  evaluations: Award, trainings: GraduationCap, roadmaps: MapPinned,
  reports: FileBarChart2, agents: Users, users: UsersRound, organisation: Building2,
  payroll: Wallet, recruitment: BriefcaseBusiness, attestations: FileCheck2, certificats: FileBadge,
  settings: Settings2, files: Files, backups: DatabaseBackup,
};

export function useWorkspaceNotices(user?: { id: string; tenantId?: string | null; role: string } | null, enabled = true) {
  return useQuery({
    queryKey: ["workspace-notices", user?.tenantId, user?.id, user?.role],
    enabled: Boolean(user && enabled),
    queryFn: async ({ signal }) => (await api.get<{ data: Partial<Record<NoticeModule, Notices>> }>("/workspace-notices", { signal })).data.data,
    retry: false,
    refetchInterval: current => {
      const status = (current.state.error as { response?: { status?: number } } | null)?.response?.status;
      return status === 401 || status === 403 ? false : 10_000;
    },
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
}
