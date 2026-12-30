import { useCurrentTime } from "../../lib/use-current-time";
import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useAuth } from "../auth/auth.context";
import { useSaasAccount } from "../saas/saas-api";
import { isModuleAllowedForPath } from "../saas/module-access";
import { useTenantSettings } from "../settings/settings.context";
import { getAttendanceSeries,dashboardApi } from "./dashboard.api";
import { periodRange, type Period } from "./dashboard.utils";
export function useDashboard(
  period: Period,
  today: string,
  taskFilter: string,
) {
  const now = useCurrentTime();
  const { user } = useAuth(),
    settingsState = useTenantSettings(),
    settings = settingsState.settings;
  const account = useSaasAccount();
  const moduleAccess = account.data?.modules;
  const flags = settings?.featureFlags,
    ready =
      !!user &&
      !!settings &&
      !settingsState.isLoading &&
      !settingsState.isError;
  const enabled = {
    agents: ready && !!flags?.agents && isModuleAllowedForPath("/agents", moduleAccess) && user?.role !== "AGENT",
    tasks: ready && !!flags?.tasks && isModuleAllowedForPath("/tasks", moduleAccess),
    attendance: ready && !!flags?.attendance && isModuleAllowedForPath("/attendance", moduleAccess),
    leaves: ready && !!flags?.leave && isModuleAllowedForPath("/leaves", moduleAccess),
    training: ready && !!flags?.training && isModuleAllowedForPath("/trainings", moduleAccess),
    recruitment:
      ready &&
      !!flags?.recruitment && isModuleAllowedForPath("/recruitment", moduleAccess) &&
      ["TENANT_ADMIN", "RH_MANAGER"].includes(user?.role ?? ""),
  };
  const base = ["dashboard-business", user?.tenantId, user?.id, user?.role];
  const defaults = {
    staleTime: 60000,
    refetchInterval: 60000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: (count: number, error: Error) =>
      count < 1 &&
      !(
        isAxiosError(error) &&
        [401, 403, 404].includes(error.response?.status ?? 0)
      ),
  };
  const range = periodRange(period, today),
    year = Number(today.slice(0, 4));
  const agents = useQuery({
    ...defaults,
    queryKey: [...base, "agents"],
    queryFn: ({ signal }) => dashboardApi.agents(signal),
    enabled: enabled.agents,
  });
  const tasks = useQuery({
    ...defaults,
    queryKey: [...base, "tasks"],
    queryFn: ({ signal }) => dashboardApi.tasks(signal),
    enabled: enabled.tasks,
  });
  const attendance = useQuery({
    ...defaults,
    queryKey: [...base, "attendance", range.dateFrom, range.dateTo],
    queryFn: ({ signal }) =>
      dashboardApi.attendance(signal, range.dateFrom, range.dateTo),
    enabled: enabled.attendance,
  });
  const series=useQuery({...defaults,queryKey:[...base,'attendance-series',range.dateFrom,range.dateTo],queryFn:({signal})=>getAttendanceSeries(signal,range.dateFrom,range.dateTo),enabled:enabled.attendance});
  const leaves = useQuery({
    ...defaults,
    queryKey: [...base, "leaves", year],
    queryFn: ({ signal }) => dashboardApi.leaves(signal, year),
    enabled: enabled.leaves,
  });
  const training = useQuery({
    ...defaults,
    queryKey: [...base, "training"],
    queryFn: ({ signal }) => dashboardApi.training(signal),
    enabled: enabled.training,
  });
  const recruitment = useQuery({
    ...defaults,
    queryKey: [...base, "recruitment"],
    queryFn: ({ signal }) => dashboardApi.recruitment(signal),
    enabled: enabled.recruitment,
  });
  const taskList = useQuery({
    ...defaults,
    queryKey: [...base, "task-list", taskFilter],
    queryFn: ({ signal }) => dashboardApi.taskList(signal, taskFilter),
    enabled: enabled.tasks,
  });
  const entries = [
    {name:"Évolution et durées du pointage",enabled:enabled.attendance,query:series},
    { name: "Agents", enabled: enabled.agents, query: agents },
    { name: "Tâches", enabled: enabled.tasks, query: tasks },
    { name: "Pointage", enabled: enabled.attendance, query: attendance },
    { name: "Congés", enabled: enabled.leaves, query: leaves },
    { name: "Formations", enabled: enabled.training, query: training },
    { name: "Recrutement", enabled: enabled.recruitment, query: recruitment },
    { name: "Liste des tâches", enabled: enabled.tasks, query: taskList },
  ];
  const active = entries.filter((x) => x.enabled);
  return {
    user,
    settingsState,
    moduleAccess,
    enabled,
    range,
    year,
    agents,
    tasks,
    attendance,
    series,
    leaves,
    training,
    recruitment,
    taskList,
    entries: active,
    isFetching: active.some((x) => x.query.isFetching),
    errors: active.filter((x) => x.query.isError),
    updatedAt: Math.min(
      ...active
        .filter((x) => x.query.dataUpdatedAt > 0)
        .map((x) => x.query.dataUpdatedAt),
      now,
    ),
    refresh: () => Promise.allSettled(active.map((x) => x.query.refetch())),
  };
}
