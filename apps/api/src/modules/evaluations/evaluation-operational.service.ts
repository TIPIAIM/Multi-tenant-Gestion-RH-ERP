import { Types } from "mongoose";
import { TaskModel } from "../tasks/task.models.js";
import { RoadmapModel } from "../roadmaps/roadmap.model.js";
import { AgentModel } from "../agents/agent.model.js";
import { UserModel } from "../users/user.model.js";
import type { TenantDocument } from "../tenants/tenant.types.js";
import { isModuleAllowed } from "../saas/saas-module-access.policy.js";
import type { FeatureFlagSettings } from "../settings/settings.types.js";
import { emptyRoadmapEvaluation, emptyTaskEvaluation, evaluationRoadmapPipeline, evaluationTaskPipeline, type EvaluationOperationalEvidence, type EvaluationWindow, type EvaluationUnitScope, type RoadmapEvaluationCounts, type TaskEvaluationCounts } from "./evaluation-operational.policy.js";

const MAX_QUERY_MS = 6000;

export async function loadEvaluationOperations(tenant: TenantDocument, agentId: Types.ObjectId, window: EvaluationWindow, flags: FeatureFlagSettings, scope: EvaluationUnitScope) {
  const tenantId=tenant._id;
  const tasksEnabled=flags.tasks && isModuleAllowed("tasks",tenant.saasModuleAccess);
  const roadmapsEnabled=flags.roadmaps && isModuleAllowed("roadmaps",tenant.saasModuleAccess);
  const hasPeriod=+window.start<=+window.end;
  async function roadmaps() {
    // Match only a direct Agent link (including the explicit legacy userId).
    // Never match by email, name, matricule, or the roadmap author's service.
    const agent=await AgentModel.findOne({_id:agentId,tenantId}).select("userId").lean().maxTimeMS(MAX_QUERY_MS).exec();
    const clauses:Record<string,unknown>[]=[{agentId}];
    if(agent?.userId)clauses.push({_id:agent.userId,agentId:null});
    const users=await UserModel.find({tenantId,$or:clauses}).select("_id").lean().maxTimeMS(MAX_QUERY_MS).exec();
    const userIds=users.map(user=>user._id);
    const rows=await RoadmapModel.aggregate<RoadmapEvaluationCounts>(evaluationRoadmapPipeline(tenantId,agentId,userIds,window,scope)).option({maxTimeMS:MAX_QUERY_MS}).exec();
    return rows[0]??emptyRoadmapEvaluation();
  }
  const [task, roadmap]=await Promise.all([
    tasksEnabled&&hasPeriod ? TaskModel.aggregate<TaskEvaluationCounts>(evaluationTaskPipeline(tenantId,agentId,window,scope)).option({maxTimeMS:MAX_QUERY_MS}).exec().then(rows=>rows[0]??emptyTaskEvaluation()) : emptyTaskEvaluation(),
    roadmapsEnabled&&hasPeriod ? roadmaps() : emptyRoadmapEvaluation(),
  ]);
  const evidence:EvaluationOperationalEvidence={
    version:1,tasksEnabled,roadmapsEnabled,calculatedThrough:window.end.toISOString(),
    taskKpiRequired:task.required,taskKpiSubmitted:task.submitted,
    roadmapKpiRequired:roadmap.total,roadmapKpiValidated:roadmap.validated,roadmapKpiPending:roadmap.pending,roadmapKpiDiscussion:roadmap.discussion,
  };
  return {task,roadmap,evidence};
}