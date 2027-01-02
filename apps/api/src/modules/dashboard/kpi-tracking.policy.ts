import { type Types, type PipelineStage } from "mongoose";
import { z } from "zod";
import { taskKpiEvidenceExpression } from "./performance.policy.js";

export const trackingStates = ["MISSING", "PENDING_REVIEW", "NEEDS_DISCUSSION", "VALIDATED", "SUBMITTED", "OPTIONAL_MISSING", "NO_KPI"] as const;
export type TrackingState = typeof trackingStates[number];
export const trackingQuerySchema = z.object({
  source: z.enum(["ALL", "TASK", "ROADMAP"]).default("ALL"),
  state: z.enum(["ALL", "ACTION", ...trackingStates]).default("ALL"),
  deadline: z.enum(["ALL", "OVERDUE", "SOON", "NONE"]).default("ALL"),
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).strict();
export type TrackingQuery = z.infer<typeof trackingQuerySchema>;
export const emptyTrackingCounts = () => Object.fromEntries(trackingStates.map(state => [state, 0])) as Record<TrackingState, number>;
const literal = (value: unknown) => ({ $literal: value });
const nullable = (value: string) => ({ $ifNull: [value, null] });
const is = (field: string, value: unknown) => ({ $eq: [field, value] });

export function taskTrackingPipeline(tenantId: Types.ObjectId, scope: Record<string, unknown>): (PipelineStage.Match | PipelineStage.Unwind | PipelineStage.Project)[] {
  return [
    { $match: { ...scope, tenantId, status: { $in: ["TODO", "IN_PROGRESS", "BLOCKED", "COMPLETED"] } } },
    { $unwind: { path: "$kpis", preserveNullAndEmptyArrays: true } },
    { $project: {
      _id: 0, kind: literal("task"), resourceId: { $toString: "$_id" }, itemId: { $toString: nullable("$kpis._id") },
      title: 1, reference: 1, kpiLabel: nullable("$kpis.label"), proofKind: nullable("$kpis.kind"),
      required: { $eq: [nullable("$kpis.required"), true] }, workStatus: "$status", done: is("$status", "COMPLETED"),
      ownerAgentId: "$assignedToAgentId", ownerName: literal(null),
      dueAt: nullable("$dueDate"), submittedAt: nullable("$kpis.submittedAt"),
      state: { $switch: { branches: [
        { case: { $eq: [nullable("$kpis._id"), null] }, then: "NO_KPI" },
        { case: taskKpiEvidenceExpression("$kpis"), then: "SUBMITTED" },
        { case: is("$kpis.required", true), then: "MISSING" },
      ], default: "OPTIONAL_MISSING" } },
    } },
  ];
}

export function roadmapTrackingPipeline(tenantId: Types.ObjectId, scope: Record<string, unknown>): (PipelineStage.Match | PipelineStage.Unwind | PipelineStage.Project)[] {
  return [
    { $match: { ...scope, tenantId, status: { $in: ["APPROVED", "CLOSED"] } } },
    { $unwind: "$items" },
    { $match: { "items.status": { $in: ["TODO", "DONE"] } } },
    { $project: {
      _id: 0, kind: literal("roadmap"), resourceId: { $toString: "$_id" }, itemId: { $toString: "$items._id" },
      title: "$items.title", reference: 1, kpiLabel: "$items.kpiLabel", proofKind: literal("TEXT_OR_FILE"),
      required: literal(true), workStatus: "$items.status", done: is("$items.status", "DONE"),
      ownerAgentId: nullable("$agentId"), ownerName: nullable("$assignedToName"),
      dueAt: { $dateFromString: { dateString: "$items.dueDate", format: "%Y-%m-%d", timezone: "UTC", onError: null, onNull: null } },
      submittedAt: nullable("$items.kpiSubmittedAt"),
      state: { $switch: { branches: ["VALIDATED", "PENDING_REVIEW", "NEEDS_DISCUSSION"].map(status => ({ case: is("$items.reviewStatus", status), then: status })), default: "MISSING" } },
    } },
  ];
}

export const escapeTrackingSearch = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function trackingResultPipeline(query: TrackingQuery, now: Date): PipelineStage[] {
  const criteria: Record<string, unknown> = {};
  if (query.deadline !== "ALL") criteria.dueState = query.deadline;
  if (query.q) criteria.$or = ["title", "reference", "kpiLabel"].map(field => ({ [field]: { $regex: escapeTrackingSearch(query.q), $options: "i" } }));
  const stateMatches = query.state === "ALL" ? [] : [{ $match: { state: query.state === "ACTION" ? { $in: ["MISSING", "PENDING_REVIEW", "NEEDS_DISCUSSION"] } : query.state } }];
  return [
    { $addFields: {
      dueState: { $switch: { branches: [
        { case: "$done", then: "DONE" },
        { case: is("$dueAt", null), then: "NONE" },
        { case: { $lt: ["$dueAt", now] }, then: "OVERDUE" },
        { case: { $lte: ["$dueAt", new Date(+now + 48 * 3600000)] }, then: "SOON" },
      ], default: "UPCOMING" } },
    } },
    { $match: criteria },
    { $facet: {
      counts: [{ $group: { _id: "$state", count: { $sum: 1 } } }],
      total: [...stateMatches, { $count: "count" }],
      items: [...stateMatches,
        { $addFields: {
          dueRank: { $indexOfArray: [["OVERDUE", "SOON", "UPCOMING", "NONE", "DONE"], "$dueState"] },
          stateRank: { $indexOfArray: [trackingStates, "$state"] },
        } },
        { $sort: { stateRank: 1, dueRank: 1, dueAt: 1, kind: 1, resourceId: 1, itemId: 1 } },
        { $skip: (query.page - 1) * query.limit }, { $limit: query.limit },
        { $project: { dueRank: 0, stateRank: 0 } },
      ],
    } },
  ];
}
