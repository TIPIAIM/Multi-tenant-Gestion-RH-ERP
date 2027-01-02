import type { PerformanceScope } from "./performance";

export const trackingStates = ["MISSING", "PENDING_REVIEW", "NEEDS_DISCUSSION", "VALIDATED", "SUBMITTED", "OPTIONAL_MISSING", "NO_KPI"] as const;
export type TrackingState = typeof trackingStates[number];
export type TrackingFilter = TrackingState | "ALL" | "ACTION";
export type TrackingSource = "ALL" | "TASK" | "ROADMAP";
export type DeadlineFilter = "ALL" | "OVERDUE" | "SOON" | "NONE";
export type DueState = "OVERDUE" | "SOON" | "UPCOMING" | "NONE" | "DONE";
export type TrackingRow = {
  kind: "task" | "roadmap"; resourceId: string; itemId: string | null; title: string; reference: string;
  kpiLabel: string | null; proofKind: "TEXT" | "NUMBER" | "FILE" | "TEXT_OR_FILE" | null;
  required: boolean; state: TrackingState; workStatus: string; done: boolean; dueAt: string | null;
  dueState: DueState; submittedAt: string | null; ownerName: string | null;
};
export type TrackingSnapshot = {
  scope: PerformanceScope; configured: boolean; enabled: { tasks: boolean; roadmaps: boolean };
  generatedAt: string; page: number; limit: number; total: number; counts: Record<TrackingState, number>; items: TrackingRow[];
};
export const stateLabels: Record<TrackingFilter, string> = {
  ALL: "Tous les états", ACTION: "À suivre", MISSING: "Preuve manquante",
  PENDING_REVIEW: "À vérifier", NEEDS_DISCUSSION: "À corriger", VALIDATED: "Validé",
  SUBMITTED: "Renseigné", OPTIONAL_MISSING: "Facultatif, non renseigné", NO_KPI: "Sans KPI",
};
export const dueLabels: Record<DueState, string> = { OVERDUE: "En retard", SOON: "Dans les 48 h", UPCOMING: "À venir", NONE: "Sans échéance", DONE: "Travail terminé" };
export const proofLabels = { TEXT: "Texte", NUMBER: "Nombre", FILE: "Fichier", TEXT_OR_FILE: "Texte ou fichier" };
export function trackingLink(row: Pick<TrackingRow, "kind" | "resourceId" | "itemId">) {
  const resourceId = encodeURIComponent(row.resourceId);
  const item = row.itemId ? encodeURIComponent(row.itemId) : "";
  return row.kind === "task" ? "/tasks?task=" + resourceId + (item ? "&kpi=" + item : "") : "/roadmaps?roadmap=" + resourceId + "&item=" + item;
}
export function trackingCount(counts: TrackingSnapshot["counts"], filter: TrackingFilter) {
  if (filter === "ALL") return trackingStates.reduce((total, state) => total + (counts[state] ?? 0), 0);
  if (filter === "ACTION") return counts.MISSING + counts.PENDING_REVIEW + counts.NEEDS_DISCUSSION;
  return counts[filter] ?? 0;
}
