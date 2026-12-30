
import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { canAccessModulePath } from "../../config/navigation";
import { useAuth } from "../auth/auth.context";
import { useSaasAccount } from "../saas/saas-api";
import { isModuleAllowedForPath } from "../saas/module-access";
import { featureForPath } from "../settings/module-access";
import { useTenantSettings } from "../settings/settings.context";
import { getAttendanceSeries, dashboardApi } from "./dashboard.api";
import { periodRange, type Period } from "./dashboard.utils";
export function useDashboard(period: Period, today: string) {
  const now = Date.now();
  const { user } = useAuth(), settingsState = useTenantSettings(), settings = settingsState.settings;
  const account = useSaasAccount(), moduleAccess = account.data?.modules, flags = settings?.featureFlags;
  const allowed = (path: string) => {
    const feature = featureForPath(path);
    return !!user && !!settings && !settingsState.isLoading && !settingsState.isError && account.isSuccess &&
      canAccessModulePath(user.role,path) && isModuleAllowedForPath(path,moduleAccess) && (!feature || flags?.[feature] === true);
  };
  const manager = user?.role === "TENANT_ADMIN" || user?.role === "RH_MANAGER", tenantAdmin = user?.role === "TENANT_ADMIN";
  const enabled = {
    agents:allowed("/agents"), tasks:allowed("/tasks"), attendance:allowed("/attendance"),
    leaves:allowed("/leaves"), training:allowed("/trainings"), recruitment:allowed("/recruitment"),
    reports:allowed("/reports"), evaluations:allowed("/evaluations"), roadmaps:allowed("/roadmaps"),
    users:allowed("/users"), organization:allowed("/organisation"), payroll:allowed("/payroll")&&manager,
    communication:allowed("/piece-transfers")&&!tenantAdmin, adminCommunication:allowed("/piece-transfers")&&tenantAdmin,
  };
  const base = ["dashboard-business",user?.tenantId,user?.id,user?.role];
  const defaults = {
    staleTime:60000,refetchInterval:60000,refetchIntervalInBackground:false,
    refetchOnWindowFocus:true,
    retry:(count:number,error:Error)=>count<1&&!(isAxiosError(error)&&[401,403,404].includes(error.response?.status??0)),
  };
  const secondary={...defaults,staleTime:120000,refetchInterval:120000};
  const range=periodRange(period,today),year=Number(today.slice(0,4)),month=today.slice(0,7);
  const agents=useQuery({...defaults,queryKey:[...base,"agents"],queryFn:({signal})=>dashboardApi.agents(signal),enabled:enabled.agents});
  const tasks=useQuery({...defaults,queryKey:[...base,"tasks"],queryFn:({signal})=>dashboardApi.tasks(signal),enabled:enabled.tasks});
  const attendance=useQuery({...defaults,queryKey:[...base,"attendance",range.dateFrom,range.dateTo],queryFn:({signal})=>dashboardApi.attendance(signal,range.dateFrom,range.dateTo),enabled:enabled.attendance});
  const series=useQuery({...defaults,queryKey:[...base,"attendance-series",range.dateFrom,range.dateTo],queryFn:({signal})=>getAttendanceSeries(signal,range.dateFrom,range.dateTo),enabled:enabled.attendance});
  // Stagger initial requests; do not send every module request to a cold Render instance at once.
  const coreReady=(!enabled.agents||!agents.isPending)&&(!enabled.tasks||!tasks.isPending)&&
    (!enabled.attendance||(!attendance.isPending&&!series.isPending));
  const leaves=useQuery({...secondary,queryKey:[...base,"leaves",year],queryFn:({signal})=>dashboardApi.leaves(signal,year),enabled:enabled.leaves&&coreReady});
  const evaluations=useQuery({...secondary,queryKey:[...base,"evaluations"],queryFn:({signal})=>dashboardApi.evaluations(signal),enabled:enabled.evaluations&&coreReady});
  const reports=useQuery({...secondary,queryKey:[...base,"reports"],queryFn:({signal})=>dashboardApi.reports(signal),enabled:enabled.reports&&coreReady});
  const roadmaps=useQuery({...secondary,queryKey:[...base,"roadmaps"],queryFn:({signal})=>dashboardApi.roadmaps(signal),enabled:enabled.roadmaps&&coreReady});
  const rhReady=coreReady&&(!enabled.leaves||!leaves.isPending)&&(!enabled.evaluations||!evaluations.isPending)&&
    (!enabled.reports||!reports.isPending)&&(!enabled.roadmaps||!roadmaps.isPending);
  const training=useQuery({...secondary,queryKey:[...base,"training"],queryFn:({signal})=>dashboardApi.training(signal),enabled:enabled.training&&rhReady});
  const recruitment=useQuery({...secondary,queryKey:[...base,"recruitment"],queryFn:({signal})=>dashboardApi.recruitment(signal),enabled:enabled.recruitment&&rhReady});
  const users=useQuery({...secondary,queryKey:[...base,"users"],queryFn:({signal})=>dashboardApi.users(signal),enabled:enabled.users&&rhReady});
  const organization=useQuery({...secondary,queryKey:[...base,"organization"],queryFn:({signal})=>dashboardApi.organization(signal),enabled:enabled.organization&&rhReady});
  const communication=useQuery({...secondary,queryKey:[...base,"communication"],queryFn:({signal})=>dashboardApi.communication(signal),enabled:enabled.communication&&rhReady});
  const adminCommunication=useQuery({...secondary,queryKey:[...base,"admin-communication"],queryFn:({signal})=>dashboardApi.adminCommunication(signal),enabled:enabled.adminCommunication&&rhReady});
  const payroll=useQuery({...secondary,queryKey:[...base,"payroll",month],queryFn:({signal})=>dashboardApi.payroll(signal,month),enabled:enabled.payroll&&rhReady});
  const entries = [
    {name:"Agents",enabled:enabled.agents,query:agents},
    {name:"Tâches",enabled:enabled.tasks,query:tasks},
    {name:"Pointage",enabled:enabled.attendance,query:attendance},
    {name:"Évolution du pointage",enabled:enabled.attendance,query:series},
    {name:"Congés",enabled:enabled.leaves,query:leaves},
    {name:"Formations",enabled:enabled.training,query:training},
    {name:"Recrutement",enabled:enabled.recruitment,query:recruitment},
    {name:"Évaluations",enabled:enabled.evaluations,query:evaluations},
    {name:"Rapports",enabled:enabled.reports,query:reports},
    {name:"Feuilles de route",enabled:enabled.roadmaps,query:roadmaps},
    {name:"Utilisateurs",enabled:enabled.users,query:users},
    {name:"Organisation",enabled:enabled.organization,query:organization},
    {name:"Communications personnelles",enabled:enabled.communication,query:communication},
    {name:"Communications de l’entreprise",enabled:enabled.adminCommunication,query:adminCommunication},
    {name:"Paie",enabled:enabled.payroll,query:payroll},
  ].filter(entry=>entry.enabled);
  return { user,settingsState,account,enabled,range,year,month,agents,tasks,attendance,series,leaves,training,recruitment,evaluations,reports,roadmaps,users,organization,communication,adminCommunication,payroll,
    entries,isFetching:entries.some(e=>e.query.isFetching),
    errors:entries.filter(e=>e.query.isError),
    updatedAt: Math.min(...entries.filter(e=>e.query.dataUpdatedAt>0).map(e=>e.query.dataUpdatedAt),now),
    refresh:()=>Promise.allSettled(entries.map(e=>e.query.refetch())),
  };
}
