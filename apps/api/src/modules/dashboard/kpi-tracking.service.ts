import type { PipelineStage, Types } from "mongoose";
import type { TenantDocument } from "../tenants/tenant.types.js";
import { resolveRoadmapActor } from "../roadmaps/roadmap.access.js";
import { TaskModel } from "../tasks/task.models.js";
import { RoadmapModel } from "../roadmaps/roadmap.model.js";
import { AgentModel } from "../agents/agent.model.js";
import { hasPermission } from "../auth/permissions.js";
import { resolveTenantSettings } from "../settings/settings.resolver.js";
import { buildDefaultTenantSettings } from "../settings/settings.defaults.js";
import { isModuleAllowed } from "../saas/saas-module-access.policy.js";
import { performanceScope } from "./performance.policy.js";
import { emptyTrackingCounts, roadmapTrackingPipeline, taskTrackingPipeline, trackingResultPipeline, type TrackingQuery, type TrackingState } from "./kpi-tracking.policy.js";

type TrackingRow = {
  kind: "task" | "roadmap"; resourceId: string; itemId: string | null; title: string; reference: string;
  kpiLabel: string | null; proofKind: string | null; required: boolean; state: TrackingState;
  workStatus: string; done: boolean; dueAt: Date | null; dueState: string; submittedAt: Date | null;
  ownerAgentId: Types.ObjectId | null; ownerName: string | null;
};
type TrackingFacet = { counts: { _id: TrackingState; count: number }[]; total: { count: number }[]; items: TrackingRow[] };

export async function getKpiTracking(tenant: TenantDocument, userId: string, query: TrackingQuery, now = new Date()) {
  const [actor, savedSettings] = await Promise.all([resolveRoadmapActor(tenant, userId), resolveTenantSettings({ tenantId: tenant._id })]);
  const settings = savedSettings ?? buildDefaultTenantSettings();
  const access = performanceScope(actor);
  const enabled = {
    tasks: settings.featureFlags.tasks && isModuleAllowed("tasks", tenant.saasModuleAccess) && hasPermission(actor.role, "TASK_VIEW"),
    roadmaps: settings.featureFlags.roadmaps && isModuleAllowed("roadmaps", tenant.saasModuleAccess) && hasPermission(actor.role, "ROADMAP_VIEW"),
  };
  const counts = emptyTrackingCounts();
  const base = { scope: access.scope, configured: access.configured, enabled, generatedAt: now.toISOString(), page: query.page, limit: query.limit, counts };
  const tasks = enabled.tasks && query.source !== "ROADMAP" && access.tasks ? taskTrackingPipeline(tenant._id, access.tasks) : null;
  const roadmaps = enabled.roadmaps && query.source !== "TASK" && access.roadmaps ? roadmapTrackingPipeline(tenant._id, access.roadmaps) : null;
  if (!tasks && !roadmaps) return { ...base, total: 0, items: [] };
  const pipeline: PipelineStage[] = tasks ?? roadmaps!;
  if (tasks && roadmaps) pipeline.push({ $unionWith: { coll: RoadmapModel.collection.name, pipeline: roadmaps } });
  pipeline.push(...trackingResultPipeline(query, now));
  const result = (await (tasks ? TaskModel.aggregate<TrackingFacet>(pipeline) : RoadmapModel.aggregate<TrackingFacet>(pipeline)).option({ maxTimeMS: 8000 }).exec())[0];
  for (const row of result?.counts ?? []) if (Object.hasOwn(counts, row._id)) counts[row._id] = row.count;
  const rows = result?.items ?? [];
  const ids = [...new Map(rows.filter(row => row.ownerAgentId && !row.ownerName).map(row => [String(row.ownerAgentId), row.ownerAgentId])).values()];
  const agents = ids.length ? await AgentModel.find({
    tenantId: tenant._id, _id: { $in: ids },
    ...(access.scope === "department" || access.scope === "service" ? { directionId: actor.directionId } : {}),
    ...(access.scope === "service" ? { serviceId: actor.serviceId } : {}),
  }).select("_id firstName lastName").lean().maxTimeMS(3000).exec() : [];
  const names = new Map(agents.map(agent => [String(agent._id), [agent.firstName, agent.lastName].filter(Boolean).join(" ")]));
  const items = rows.map(({ ownerAgentId, ownerName, ...row }) => ({ ...row, ownerName: ownerName || names.get(String(ownerAgentId)) || null }));
  return { ...base, total: result?.total[0]?.count ?? 0, items };
}
