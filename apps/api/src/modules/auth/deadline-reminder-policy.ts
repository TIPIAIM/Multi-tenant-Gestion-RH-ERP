import type { RoadmapActor } from "../roadmaps/roadmap.access.js";

export const HOUR_MS = 3_600_000;
export type DeadlineStage = 24 | 48;
export type DeadlineCandidate = {
  kind: "task" | "roadmap";
  resourceId: string;
  itemId?: string;
  title: string;
  reference: string;
  dueDate: Date | string;
};
export type DeadlineReminder = Omit<DeadlineCandidate, "dueDate"> & {
  key: string;
  dueAt: string;
  stage: DeadlineStage;
};

export function deadlineStage(dueDate: Date | string, now: number): DeadlineStage | null {
  const due = new Date(dueDate);
  if (typeof dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) &&
      (!Number.isFinite(+due) || due.toISOString().slice(0, 10) !== dueDate)) return null;
  const remaining = +due - now;
  if (!Number.isFinite(remaining) || remaining <= 0 || remaining > 48 * HOUR_MS) return null;
  return remaining <= 24 * HOUR_MS ? 24 : 48;
}

export function selectDeadlineReminders(candidates: DeadlineCandidate[], now: number, dismissed: ReadonlySet<string> = new Set()): DeadlineReminder[] {
  return candidates.flatMap(({ dueDate, ...candidate }) => {
    const stage = deadlineStage(dueDate, now);
    if (!stage) return [];
    const dueAt = new Date(dueDate).toISOString();
    const key = [candidate.kind, candidate.resourceId, candidate.itemId ?? "-", dueAt, stage].join("|");
    return dismissed.has(key) ? [] : [{ ...candidate, key, dueAt, stage }];
  }).sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.key.localeCompare(b.key));
}

// Never use a supervisor's wider read scope as the recipient of a reminder.
export function personalTaskDeadlineFilter(actor: RoadmapActor): Record<string, unknown> | null {
  if (!actor.agentId || (actor.role === "AGENT" && !actor.directionId)) return null;
  const scope: Record<string, unknown> = { assignedToAgentId: actor.agentId };
  if (actor.role === "DIRECTION" || actor.role === "SERVICE_MANAGER") {
    if (!actor.directionId || (actor.role === "SERVICE_MANAGER" && !actor.serviceId)) return null;
    scope.directionId = actor.directionId;
    if (actor.role === "SERVICE_MANAGER") scope.serviceId = actor.serviceId;
  }
  return scope;
}

export function personalRoadmapDeadlineFilter(actor: RoadmapActor): Record<string, unknown> | null {
  const own = { createdByUserId: actor.userId, assignedToUserId: null };
  if (actor.role === "AGENT") {
    return actor.agentId && actor.directionId ? { ...own, agentId: actor.agentId } : null;
  }
  if (actor.role === "DIRECTION") {
    return actor.directionId ? { ...own, directionId: actor.directionId } : null;
  }
  if (actor.role === "SERVICE_MANAGER") {
    if (!actor.directionId || !actor.serviceId) return null;
    return { directionId: actor.directionId, serviceId: actor.serviceId, $or: [own, { assignedToUserId: actor.userId }] };
  }
  return own;
}

export const isDeadlineKey = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 180 &&
  /^(task|roadmap)\|[a-f\d]{24}\|(-|[a-f\d]{24})\|\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\|(24|48)$/i.test(value);


