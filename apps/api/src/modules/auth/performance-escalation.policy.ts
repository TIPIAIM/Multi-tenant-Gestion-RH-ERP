import { type PipelineStage, type Types } from "mongoose";
import type { RoadmapActor } from "../roadmaps/roadmap.access.js";
import type { NotificationSettings } from "../settings/settings.types.js";
import { HOUR_MS } from "./deadline-reminder-policy.js";

export const DAY_MS = 24 * HOUR_MS;
export type EscalationLevel = "service" | "department" | "company";
export type EscalationPlan = { level: EscalationLevel; cutoff: Date; hours: number; key: string; expiresAt: Date };
export type EscalationItem = { kind: "task" | "roadmap"; resourceId: string; itemId?: string; title: string; reference: string; dueAt: Date };
export type EscalationFacet = { total: { count: number }[]; items: EscalationItem[] };

const boundedHours = (value: number, fallback: number) => Number.isInteger(value) && value >= 1 && value <= 720 ? value : fallback;
export function escalationPlan(actor: RoadmapActor, settings: NotificationSettings, now: number): EscalationPlan | null {
  if (!settings.enabled || !settings.inAppEnabled || !settings.overdueEscalationEnabled) return null;
  const level: EscalationLevel | null = actor.role === "SERVICE_MANAGER" && actor.directionId && actor.serviceId ? "service"
    : actor.role === "DIRECTION" && actor.directionId ? "department"
    : actor.role === "RH_MANAGER" || actor.role === "TENANT_ADMIN" ? "company" : null;
  if (!level) return null;
  const serviceHours = boundedHours(settings.escalationServiceHours, 24);
  const departmentHours = Math.max(serviceHours, boundedHours(settings.escalationDirectionHours, 72));
  const companyHours = Math.max(departmentHours, boundedHours(settings.escalationHrHours, 168));
  const hours = level === "service" ? serviceHours : level === "department" ? departmentHours : companyHours;
  const repeatDays = Number.isInteger(settings.escalationRepeatDays) && settings.escalationRepeatDays >= 1 && settings.escalationRepeatDays <= 7 ? settings.escalationRepeatDays : 1;
  const window = repeatDays * DAY_MS;
  const start = Math.floor(now / window) * window;
  const key = ["escalation", level, level === "company" ? "-" : String(actor.directionId), level === "service" ? String(actor.serviceId) : "-", new Date(start).toISOString().slice(0, 10), repeatDays].join("|");
  return { level, cutoff: new Date(now - hours * HOUR_MS), hours, key, expiresAt: new Date(start + window + 2 * DAY_MS) };
}

export const isEscalationKey = (value: unknown): value is string => typeof value === "string" && value.length <= 180 &&
  /^escalation\|(service|department|company)\|(-|[a-f\d]{24})\|(-|[a-f\d]{24})\|\d{4}-\d{2}-\d{2}\|[1-7]$/i.test(value);

function orgScope(actor: RoadmapActor, plan: EscalationPlan) {
  // A plan is derived only by the server, but fail closed if scope is incomplete.
  if (plan.level === "service" && actor.role === "SERVICE_MANAGER" && actor.directionId && actor.serviceId)
    return { directionId: actor.directionId, serviceId: actor.serviceId };
  if (plan.level === "department" && actor.role === "DIRECTION" && actor.directionId) return { directionId: actor.directionId };
  if (plan.level === "company" && (actor.role === "RH_MANAGER" || actor.role === "TENANT_ADMIN")) return {};
  return null;
}

const facet = (): PipelineStage => ({ $facet: {
  total: [{ $count: "count" }],
  items: [{ $sort: { dueAt: 1, resourceId: 1, itemId: 1 } }, { $limit: 5 }],
} });

export function taskEscalationPipeline(tenantId: Types.ObjectId, actor: RoadmapActor, plan: EscalationPlan): PipelineStage[] | null {
  const scope = orgScope(actor, plan);
  if (!scope) return null;
  return [
    { $match: { tenantId, ...scope, status: { $in: ["TODO", "IN_PROGRESS", "BLOCKED"] },
      dueDate: { $type: "date", $lte: plan.cutoff }, ...(actor.agentId ? { assignedToAgentId: { $ne: actor.agentId } } : {}) } },
    { $project: { _id: 0, kind: { $literal: "task" }, resourceId: { $toString: "$_id" }, title: 1, reference: 1, dueAt: "$dueDate" } },
    facet(),
  ];
}

export function roadmapEscalationPipeline(tenantId: Types.ObjectId, actor: RoadmapActor, plan: EscalationPlan): PipelineStage[] | null {
  const scope = orgScope(actor, plan);
  if (!scope) return null;
  const roles = plan.level === "service" ? ["AGENT"] : plan.level === "department" ? ["AGENT", "SERVICE_MANAGER"]
    : actor.role === "TENANT_ADMIN" ? ["AGENT", "SERVICE_MANAGER", "DIRECTION", "RH_MANAGER"] : ["AGENT", "SERVICE_MANAGER", "DIRECTION"];
  return [
    { $match: { tenantId, ...scope, status: "APPROVED", ownerRole: { $in: roles },
      $nor: [{ assignedToUserId: actor.userId }, { assignedToUserId: null, createdByUserId: actor.userId }],
      items: { $elemMatch: { status: "TODO", dueDate: { $type: "string", $lte: plan.cutoff.toISOString().slice(0, 10) } } } } },
    { $unwind: "$items" },
    { $match: { "items.status": "TODO" } },
    { $project: { _id: 0, kind: { $literal: "roadmap" }, resourceId: { $toString: "$_id" }, itemId: { $toString: "$items._id" },
      title: "$items.title", reference: 1,
      dueAt: { $dateFromString: { dateString: "$items.dueDate", format: "%Y-%m-%d", timezone: "UTC", onError: null, onNull: null } } } },
    { $match: { dueAt: { $type: "date", $lte: plan.cutoff } } },
    facet(),
  ];
}
