import { api } from "../../lib/api";
import type { AgentStats } from "../agents/agent.types";
import type { TaskStats } from "../tasks/task.types";
import type { AttendanceStats } from "../attendance/attendance.types";
import type { LeaveDashboard } from "../leaves/leave.types";
import type { TrainingDashboard } from "../trainings/training.types";
import type { Dashboard as RecruitmentDashboard } from "../recruitment/recruitment.types";
import type { EvaluationStats } from "../evaluations/evaluation.types";
import type { ManagementReportStats } from "../reports/report.types";
import type { RoadmapStats } from "../roadmaps/roadmap.types";
import type { ManagedUserStats } from "../users/user-management.types";
import type { PieceTransferStats } from "../piece-transfers/piece-transfer.types";
import type { OrganizationTreeDirection } from "../organisation/organisation.types";
async function read<T>(path: string, signal: AbortSignal, params?: Record<string, unknown>): Promise<T> {
  return (await api.get<{ success: true; data: T }>(path, { signal, params })).data.data;
}
async function stats<T>(path: string, signal: AbortSignal, params?: Record<string, unknown>) {
  return (await read<{ stats: T }>(path, signal, params)).stats;
}
export const dashboardApi = {
  agents: (signal: AbortSignal) => stats<AgentStats>("/agents/stats", signal),
  tasks: (signal: AbortSignal) => stats<TaskStats>("/tasks/stats", signal),
  attendance: (signal: AbortSignal, dateFrom: string, dateTo: string) => stats<AttendanceStats>("/attendance/stats", signal, {dateFrom,dateTo}),
  leaves: async (signal: AbortSignal, calendarYear: number) => (await read<{dashboard:LeaveDashboard}>("/leaves/dashboard",signal,{calendarYear})).dashboard,
  training: (signal: AbortSignal) => read<TrainingDashboard>("/trainings/dashboard",signal),
  recruitment: (signal: AbortSignal) => read<RecruitmentDashboard>("/recruitment/dashboard",signal),
  evaluations: (signal: AbortSignal) => stats<EvaluationStats>("/evaluations/stats",signal),
  reports: (signal: AbortSignal) => stats<ManagementReportStats>("/reports/stats",signal),
  roadmaps: (signal: AbortSignal) => stats<RoadmapStats>("/roadmaps/stats",signal),
  users: (signal: AbortSignal) => stats<ManagedUserStats>("/admin-users/stats",signal),
  organization: async (signal: AbortSignal) => {
    const { tree } = await read<{ tree: OrganizationTreeDirection[] }>("/organisation/tree",signal);
    // Retain counts only in the dashboard cache.
    return { directions: tree.length, services: tree.reduce((total,direction)=>total+direction.services.length,0),
      activeDirections: tree.filter(d=>d.status==="ACTIVE").length,
      activeServices: tree.reduce((total,direction)=>total+direction.services.filter(s=>s.status==="ACTIVE").length,0) };
  },
  communication: (signal: AbortSignal) => stats<PieceTransferStats>("/piece-transfers/stats",signal),
  adminCommunication: (signal: AbortSignal) => read<{communications:number;messages:number;dateFrom:string;dateTo:string}>("/piece-transfers/admin/dashboard-stats",signal),
  payroll: (signal: AbortSignal, period: string) => read<{period:string;counts:{_id:string;count:number}[]}>("/payroll/dashboard-stats",signal,{period}),
};
export type AttendanceSeries={dateFrom:string;dateTo:string;days:{date:string;present:number;absent:number;records:number}[];durations:{label:string;count:number}[];excludedDurations:number};
export const getAttendanceSeries=(signal:AbortSignal,dateFrom:string,dateTo:string)=>read<AttendanceSeries>("/attendance/dashboard-series",signal,{dateFrom,dateTo});
