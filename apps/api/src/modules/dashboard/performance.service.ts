import type { Types } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import type { PerformancePeriod } from "./periodic-report.policy.js";
import type { TenantDocument } from "../tenants/tenant.types.js";
import { resolveRoadmapActor } from "../roadmaps/roadmap.access.js";
import { TaskModel } from "../tasks/task.models.js";
import { RoadmapModel } from "../roadmaps/roadmap.model.js";
import { EvaluationModel } from "../evaluations/evaluation.model.js";
import { OrganizationUnitModel } from "../organisation/organization.model.js";
import { AgentModel } from "../agents/agent.model.js";
import { hasPermission } from "../auth/permissions.js";
import { resolveTenantSettings } from "../settings/settings.resolver.js";
import { buildDefaultTenantSettings } from "../settings/settings.defaults.js";
import { isModuleAllowed } from "../saas/saas-module-access.policy.js";
import { emptyWork, emptyEvaluations, sumWork, sumEvaluations, performanceScope, taskPerformancePipeline, roadmapPerformancePipeline,
  evaluationPerformancePipeline, performanceGroupKey, mergeDueItems, type WorkGroup, type EvaluationGroup, type GroupId, type DueItem } from "./performance.policy.js";

type WorkFacet = { groups: WorkGroup[]; overdue: DueItem[]; upcoming: DueItem[] };
const emptyFacet = (): WorkFacet => ({ groups: [], overdue: [], upcoming: [] });
const MAX_QUERY_MS = 7000;

export async function getDashboardPerformance(tenant: TenantDocument, userId: string, now = new Date(), period?: PerformancePeriod) {
  const [actor, savedSettings] = await Promise.all([
    resolveRoadmapActor(tenant, userId), resolveTenantSettings({ tenantId: tenant._id }),
  ]);
  const settings = savedSettings ?? buildDefaultTenantSettings();
  if (period && (!settings.featureFlags.reports || !isModuleAllowed("reports", tenant.saasModuleAccess) || !hasPermission(actor.role, "REPORT_VIEW"))) {
    throw new AppError("Vous n’avez pas accès aux rapports de performances.", 403, "PERFORMANCE_REPORT_FORBIDDEN");
  }
  const access = performanceScope(actor);
  const enabled = {
    tasks: settings.featureFlags.tasks && isModuleAllowed("tasks", tenant.saasModuleAccess) && hasPermission(actor.role, "TASK_VIEW"),
    roadmaps: settings.featureFlags.roadmaps && isModuleAllowed("roadmaps", tenant.saasModuleAccess) && hasPermission(actor.role, "ROADMAP_VIEW"),
    evaluations: settings.featureFlags.evaluations && isModuleAllowed("evaluations", tenant.saasModuleAccess) && hasPermission(actor.role, "EVALUATION_VIEW"),
  };
  const scope = access.scope;
  const errors: (keyof typeof enabled)[] = [];
  const [taskResult, roadmapResult, evaluationResult] = await Promise.allSettled([
    enabled.tasks && access.tasks ? TaskModel.aggregate<WorkFacet>(taskPerformancePipeline(tenant._id, access.tasks, scope, now, period)).option({ maxTimeMS: MAX_QUERY_MS }).exec() : Promise.resolve(null),
    enabled.roadmaps && access.roadmaps ? RoadmapModel.aggregate<WorkFacet>(roadmapPerformancePipeline(tenant._id, access.roadmaps, scope, now, period)).option({ maxTimeMS: MAX_QUERY_MS }).exec() : Promise.resolve(null),
    enabled.evaluations && access.evaluations ? EvaluationModel.aggregate<EvaluationGroup>(evaluationPerformancePipeline(tenant._id, access.evaluations, scope, period)).option({ maxTimeMS: MAX_QUERY_MS }).exec() : Promise.resolve(null),
  ]);
  // Independent source failures must not turn into false zero scores.
  if (taskResult.status === "rejected") errors.push("tasks");
  if (roadmapResult.status === "rejected") errors.push("roadmaps");
  if (evaluationResult.status === "rejected") errors.push("evaluations");
  const tasks = taskResult.status === "fulfilled" && taskResult.value ? taskResult.value[0] ?? emptyFacet() : null;
  const roadmaps = roadmapResult.status === "fulfilled" && roadmapResult.value ? roadmapResult.value[0] ?? emptyFacet() : null;
  const evaluations = evaluationResult.status === "fulfilled" ? evaluationResult.value : null;
  const ids = new Map<string, GroupId>();
  if (scope !== "personal") {
    for (const row of [...(tasks?.groups ?? []), ...(roadmaps?.groups ?? []), ...(evaluations ?? [])]) ids.set(performanceGroupKey(row._id), row._id);
  }
  const taskGroups = new Map(tasks?.groups.map(row => [performanceGroupKey(row._id), row]));
  const roadmapGroups = new Map(roadmaps?.groups.map(row => [performanceGroupKey(row._id), row]));
  const evaluationGroups = new Map(evaluations?.map(row => [performanceGroupKey(row._id), row]));
  // Resolve names only from IDs already returned by tenant-bound, role-filtered aggregates.
  // Personal view contains no organisational or other-person breakdown.
  const unitIds = new Map<string, Types.ObjectId>(), agentIds = new Map<string, Types.ObjectId>();
  for (const id of ids.values()) {
    if (scope !== "service") {
      if (id.directionId) unitIds.set(String(id.directionId), id.directionId);
      if (id.serviceId) unitIds.set(String(id.serviceId), id.serviceId);
    } else if (id.agentId) agentIds.set(String(id.agentId), id.agentId);
  }
  const [units, agents] = await Promise.all([
    unitIds.size ? OrganizationUnitModel.find({ tenantId: tenant._id, _id: { $in: [...unitIds.values()] } }).select("_id name").lean().exec() : [],
    agentIds.size ? AgentModel.find({ tenantId: tenant._id, directionId: actor.directionId, serviceId: actor.serviceId, _id: { $in: [...agentIds.values()] } }).select("_id firstName lastName").lean().exec() : [],
  ]);
  const unitNames = new Map(units.map(unit => [String(unit._id), unit.name]));
  const agentNames = new Map(agents.map(agent => [String(agent._id), [agent.firstName, agent.lastName].filter(Boolean).join(" ")]));
  const rows = [...ids].map(([key, id]) => {
    const direction = unitNames.get(String(id.directionId)) ?? "Département non renseigné";
    const service = id.serviceId ? unitNames.get(String(id.serviceId)) ?? "Service non renseigné" : "Sans service";
    const task = taskGroups.get(key), roadmap = roadmapGroups.get(key), evaluation = evaluationGroups.get(key);
    return {
      id: key,
      label: scope === "service" ? (id.agentId ? agentNames.get(String(id.agentId)) ?? "Agent hors rattachement actuel" : "Sans agent rattaché")
        : scope === "department" ? service : id.serviceId ? service : direction,
      detail: scope === "company" && id.serviceId ? direction : undefined,
      tasks: tasks ? task ? sumWork([task]) : emptyWork() : null,
      roadmaps: roadmaps ? roadmap ? sumWork([roadmap]) : emptyWork() : null,
      evaluations: evaluations ? evaluation ? sumEvaluations([evaluation]) : emptyEvaluations() : null,
    };
  }).sort((a, b) => a.label.localeCompare(b.label, "fr") || (a.detail ?? "").localeCompare(b.detail ?? "", "fr") || a.id.localeCompare(b.id));

  return {
    generatedAt: now.toISOString(), scope, configured: access.configured, enabled, errors,
    tasks: tasks ? sumWork(tasks.groups) : null,
    roadmaps: roadmaps ? sumWork(roadmaps.groups) : null,
    evaluations: evaluations ? sumEvaluations(evaluations) : null,
    rows, overdue: mergeDueItems(tasks?.overdue ?? [], roadmaps?.overdue ?? []),
    upcoming: mergeDueItems(tasks?.upcoming ?? [], roadmaps?.upcoming ?? []),
  };
}

