import { api } from "../../lib/api";
import type { AgentStats } from "../agents/agent.types";
import type {
  TaskListResult,
  TaskStats,
  TaskStatus,
} from "../tasks/task.types";
import type { AttendanceStats } from "../attendance/attendance.types";
import type { LeaveDashboard } from "../leaves/leave.types";
import type { TrainingDashboard } from "../trainings/training.types";
import type { Dashboard as RecruitmentDashboard } from "../recruitment/recruitment.types";
async function read<T>(
  path: string,
  signal: AbortSignal,
  params?: Record<string, unknown>,
): Promise<T> {
  const response = await api.get<{ success: true; data: T }>(path, {
    signal,
    params,
  });
  return response.data.data;
}
export const dashboardApi = {
  agents: async (signal: AbortSignal) =>
    (await read<{ stats: AgentStats }>("/agents/stats", signal)).stats,
  tasks: async (signal: AbortSignal) =>
    (await read<{ stats: TaskStats }>("/tasks/stats", signal)).stats,
  attendance: async (signal: AbortSignal, dateFrom: string, dateTo: string) =>
    (
      await read<{ stats: AttendanceStats }>("/attendance/stats", signal, {
        dateFrom,
        dateTo,
      })
    ).stats,
  leaves: async (signal: AbortSignal, calendarYear: number) =>
    (
      await read<{ dashboard: LeaveDashboard }>("/leaves/dashboard", signal, {
        calendarYear,
      })
    ).dashboard,
  training: (signal: AbortSignal) =>
    read<TrainingDashboard>("/trainings/dashboard", signal),
  recruitment: (signal: AbortSignal) =>
    read<RecruitmentDashboard>("/recruitment/dashboard", signal),
  taskList: (signal: AbortSignal, filter: string) =>
    read<TaskListResult>("/tasks", signal, {
      page: 1,
      limit: 5,
      sort: "DUE_DATE_ASC",
      ...(filter === "OVERDUE"
        ? { due: "OVERDUE" }
        : filter === "NEXT_7_DAYS"
          ? { due: "NEXT_7_DAYS" }
          : filter === "ALL"
            ? {}
            : { status: filter as TaskStatus }),
    }),
};

export type AttendanceSeries={dateFrom:string;dateTo:string;days:{date:string;present:number;absent:number;records:number}[];durations:{label:string;count:number}[];excludedDurations:number};
export const getAttendanceSeries=(signal:AbortSignal,dateFrom:string,dateTo:string)=>read<AttendanceSeries>('/attendance/dashboard-series',signal,{dateFrom,dateTo});
