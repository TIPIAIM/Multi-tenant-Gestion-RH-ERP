export type PerformanceScope = "company" | "department" | "service" | "personal";
export type WorkCounts = { total: number; completed: number; overdue: number; dueSoon: number; blocked: number; kpiTotal: number; kpiDone: number; kpiPending: number; kpiDiscussion: number };
export type EvaluationCounts = { total: number; validated: number };
export type PerformanceRow = {
  id: string; label: string; detail?: string;
  tasks: WorkCounts | null; roadmaps: WorkCounts | null; evaluations: EvaluationCounts | null;
};
export type DueItem = { kind: "task" | "roadmap"; resourceId: string; itemId?: string; title: string; reference: string; dueAt: string };
export type PerformanceSnapshot = {
  generatedAt: string; scope: PerformanceScope; configured: boolean;
  enabled: Record<"tasks" | "roadmaps" | "evaluations", boolean>;
  errors: ("tasks" | "roadmaps" | "evaluations")[];
  tasks: WorkCounts | null; roadmaps: WorkCounts | null; evaluations: EvaluationCounts | null;
  rows: PerformanceRow[]; overdue: DueItem[]; upcoming: DueItem[];
};
export const completionRate = (done: number, total: number): number | null => total > 0 ? Math.max(0, Math.min(100, Math.round(done * 100 / total))) : null;
export function dueItemLink(item: DueItem) {
  return item.kind === "task" ? "/tasks?task=" + encodeURIComponent(item.resourceId)
    : "/roadmaps?roadmap=" + encodeURIComponent(item.resourceId) + "&item=" + encodeURIComponent(item.itemId ?? "");
}
export const scopeLabels: Record<PerformanceScope, string> = {
  company: "Toute l’entreprise", department: "Votre département", service: "Votre service", personal: "Votre activité personnelle",
};
export const sumOverdue = (data: Pick<PerformanceSnapshot, "tasks" | "roadmaps">) => (data.tasks?.overdue ?? 0) + (data.roadmaps?.overdue ?? 0);
export const sumUpcoming = (data: Pick<PerformanceSnapshot, "tasks" | "roadmaps">) => (data.tasks?.dueSoon ?? 0) + (data.roadmaps?.dueSoon ?? 0);

