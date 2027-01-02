import { Types, type PipelineStage } from "mongoose";
import type { PerformancePeriod } from "./periodic-report.policy.js";
import type { RoadmapActor } from "../roadmaps/roadmap.access.js";
import { getRoadmapScopeFilter } from "../roadmaps/roadmap.access.js";
import { getTaskScopeFilter } from "../tasks/task.access.js";
import { getEvaluationScopeFilter } from "../evaluations/evaluation.access.js";

export type PerformanceScope = "company" | "department" | "service" | "personal";
export type WorkCounts = {
  total: number; completed: number; overdue: number; dueSoon: number; blocked: number;
  kpiTotal: number; kpiDone: number; kpiPending: number; kpiDiscussion: number;
};
export type EvaluationCounts = { total: number; validated: number };
export type GroupId = { directionId: Types.ObjectId | null; serviceId: Types.ObjectId | null; agentId: Types.ObjectId | null };
export type WorkGroup = WorkCounts & { _id: GroupId };
export type EvaluationGroup = EvaluationCounts & { _id: GroupId };
export type DueItem = { kind: "task" | "roadmap"; resourceId: string; itemId?: string; title: string; reference: string; dueAt: Date };

export const emptyWork = (): WorkCounts => ({ total: 0, completed: 0, overdue: 0, dueSoon: 0, blocked: 0, kpiTotal: 0, kpiDone: 0, kpiPending: 0, kpiDiscussion: 0 });
export const emptyEvaluations = (): EvaluationCounts => ({ total: 0, validated: 0 });
export function sumWork(rows: readonly WorkCounts[]): WorkCounts {
  const total = emptyWork();
  for (const row of rows) for (const key of Object.keys(total) as (keyof WorkCounts)[]) total[key] += row[key] ?? 0;
  return total;
}
export function sumEvaluations(rows: readonly EvaluationCounts[]): EvaluationCounts {
  return rows.reduce((total, row) => ({ total: total.total + row.total, validated: total.validated + row.validated }), emptyEvaluations());
}

export function performanceScope(actor: RoadmapActor) {
  const scope: PerformanceScope = actor.role === "TENANT_ADMIN" || actor.role === "RH_MANAGER" ? "company"
    : actor.role === "DIRECTION" ? "department" : actor.role === "SERVICE_MANAGER" ? "service" : "personal";
  const configured = scope === "company" || Boolean(actor.directionId && (scope !== "service" || actor.serviceId) && (scope !== "personal" || actor.agentId));
  if (!configured) return { scope, configured, tasks: null, roadmaps: null, evaluations: null };
  const current = { ...actor, isConfigured: true };
  const tasks = getTaskScopeFilter(current);
  // Personal dashboard is deliberately account-bound for personal roadmaps, even
  // when two accounts link to the same Agent. Never broaden the module's scope.
  const roadmaps = { ...getRoadmapScopeFilter(actor), ...(scope === "personal" ? { createdByUserId: actor.userId } : {}) };
  const evaluations = getEvaluationScopeFilter(current);
  return { scope, configured, tasks, roadmaps, evaluations };
}

const cond = (test: unknown) => ({ $cond: [test, 1, 0] });
const present = (value: unknown) => ({ $ne: [{ $ifNull: [value, null] }, null] });
const and = (...expressions: unknown[]) => ({ $and: expressions });
const groupId = (scope: PerformanceScope, agent: string) => ({
  directionId: { $ifNull: ["$directionId", null] }, serviceId: { $ifNull: ["$serviceId", null] },
  agentId: scope === "service" ? { $ifNull: [agent, null] } : { $literal: null },
});
const groupWork = (scope: PerformanceScope, agent: string, now: Date) => ({
  _id: groupId(scope, agent),
  total: { $sum: 1 },
  completed: { $sum: cond("$done") },
  overdue: { $sum: cond(and({ $not: ["$done"] }, present("$dueAt"), { $lt: ["$dueAt", now] })) },
  dueSoon: { $sum: cond(and({ $not: ["$done"] }, present("$dueAt"), { $gte: ["$dueAt", now] }, { $lte: ["$dueAt", new Date(+now + 48 * 3_600_000)] })) },
  blocked: { $sum: cond("$blocked") },
  kpiTotal: { $sum: "$kpiTotal" }, kpiDone: { $sum: "$kpiDone" },
  kpiPending: { $sum: "$kpiPending" }, kpiDiscussion: { $sum: "$kpiDiscussion" },
});

function workFacet(scope: PerformanceScope, agent: string, now: Date, kind: DueItem["kind"]): PipelineStage {
  const next = new Date(+now + 48 * 3_600_000);
  const list = (range: Record<string, Date>) => [
    { $match: { done: false, dueAt: { $ne: null, ...range } } },
    { $sort: { dueAt: 1 as const, _id: 1 as const, itemId: 1 as const } }, { $limit: 6 },
    { $project: { _id: 0, kind: { $literal: kind }, resourceId: { $toString: "$_id" },
      ...(kind === "roadmap" ? { itemId: { $toString: "$itemId" } } : {}),
      title: 1, reference: 1, dueAt: 1 } },
  ];
  return { $facet: { groups: [{ $group: groupWork(scope, agent, now) }], overdue: list({ $lt: now }), upcoming: list({ $gte: now, $lte: next }) } } as PipelineStage;
}

export function taskKpiEvidenceExpression(prefix: string) {
  return { $switch: { branches: [
    { case: { $eq: [prefix + ".kind", "FILE"] }, then: present(prefix + ".file") },
    { case: { $eq: [prefix + ".kind", "NUMBER"] }, then: { $isNumber: prefix + ".resultNumber" } },
    { case: { $eq: [prefix + ".kind", "TEXT"] }, then: { $gt: [{ $strLenCP: { $trim: { input: { $ifNull: [prefix + ".resultText", ""] } } } }, 0] } },
  ], default: false } };
}
export function taskPerformancePipeline(tenantId: Types.ObjectId, filter: Record<string, unknown>, scope: PerformanceScope, now: Date, period?: PerformancePeriod): PipelineStage[] {
  const required = { $filter: { input: { $ifNull: ["$kpis", []] }, as: "kpi", cond: { $eq: ["$$kpi.required", true] } } };
  const submitted = { $filter: { input: required, as: "kpi", cond: taskKpiEvidenceExpression("$$kpi") } };
  return [
    { $match: { tenantId, ...filter, status: { $in: ["TODO", "IN_PROGRESS", "BLOCKED", "COMPLETED"] }, ...(period ? { dueDate: { $gte: period.start, $lt: period.endExclusive } } : {}) } },
    { $project: { directionId: 1, serviceId: 1, assignedToAgentId: 1, title: 1, reference: 1,
      dueAt: { $ifNull: ["$dueDate", null] }, done: { $eq: ["$status", "COMPLETED"] }, blocked: { $eq: ["$status", "BLOCKED"] },
      kpiTotal: { $size: required }, kpiDone: { $size: submitted }, kpiPending: { $literal: 0 }, kpiDiscussion: { $literal: 0 } } },
    workFacet(scope, "$assignedToAgentId", now, "task"),
  ];
}

export function roadmapPerformancePipeline(tenantId: Types.ObjectId, filter: Record<string, unknown>, scope: PerformanceScope, now: Date, period?: PerformancePeriod): PipelineStage[] {
  return [
    { $match: { tenantId, ...filter, status: { $in: ["APPROVED", "CLOSED"] }, ...(period ? { items: { $elemMatch: { dueDate: { $gte: period.start.toISOString().slice(0, 10), $lt: period.endExclusive.toISOString().slice(0, 10) } } } } : {}) } },
    { $unwind: "$items" },
    { $match: { "items.status": { $in: ["TODO", "DONE"] } } },
    { $project: { directionId: 1, serviceId: 1, agentId: 1, reference: 1, itemId: "$items._id", title: "$items.title",
      dueAt: { $dateFromString: { dateString: "$items.dueDate", format: "%Y-%m-%d", timezone: "UTC", onError: null, onNull: null } },
      done: { $eq: ["$items.status", "DONE"] }, blocked: { $literal: false }, kpiTotal: { $literal: 1 },
      kpiDone: cond({ $eq: ["$items.reviewStatus", "VALIDATED"] }),
      kpiPending: cond({ $eq: ["$items.reviewStatus", "PENDING_REVIEW"] }),
      kpiDiscussion: cond({ $eq: ["$items.reviewStatus", "NEEDS_DISCUSSION"] }) } },
    ...(period ? [{ $match: { dueAt: { $gte: period.start, $lt: period.endExclusive } } } as PipelineStage] : []),
    workFacet(scope, "$agentId", now, "roadmap"),
  ];
}

export function evaluationPerformancePipeline(tenantId: Types.ObjectId, filter: Record<string, unknown>, scope: PerformanceScope, period?: PerformancePeriod): PipelineStage[] {
  return [
    { $match: { tenantId, ...filter, status: { $in: ["DRAFT", "SELF_REVIEWED", "MANAGER_REVIEWED", "HR_VALIDATED"] }, ...(period ? { periodEndDate: { $gte: period.start, $lt: period.endExclusive } } : {}) } },
    { $group: { _id: groupId(scope, "$agentId"), total: { $sum: 1 }, validated: { $sum: cond({ $eq: ["$status", "HR_VALIDATED"] }) } } } as PipelineStage,
  ];
}

export function performanceGroupKey(id: GroupId) {
  return [id.directionId, id.serviceId, id.agentId].map(value => value ? String(value) : "-").join(":");
}
export function mergeDueItems(...lists: DueItem[][]): DueItem[] {
  return lists.flat().sort((a, b) => +a.dueAt - +b.dueAt || a.resourceId.localeCompare(b.resourceId) || (a.itemId ?? "").localeCompare(b.itemId ?? "")).slice(0, 6);
}

