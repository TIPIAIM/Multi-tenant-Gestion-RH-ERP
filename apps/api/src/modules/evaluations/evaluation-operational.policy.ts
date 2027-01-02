import type { PipelineStage, Types } from "mongoose";
import { taskKpiEvidenceExpression } from "../dashboard/performance.policy.js";

export type EvaluationWindow = { start: Date; end: Date };
export type EvaluationUnitScope = { directionId: Types.ObjectId; serviceId: Types.ObjectId | null };
export type TaskEvaluationCounts = {
  total: number; completed: number; inProgress: number; blocked: number; overdue: number;
  averageProgress: number; required: number; submitted: number;
};
export type RoadmapEvaluationCounts = { total: number; completed: number; validated: number; pending: number; discussion: number };
export type EvaluationOperationalEvidence = {
  version: 1;
  tasksEnabled: boolean;
  roadmapsEnabled: boolean;
  calculatedThrough: string;
  taskKpiRequired: number;
  taskKpiSubmitted: number;
  roadmapKpiRequired: number;
  roadmapKpiValidated: number;
  roadmapKpiPending: number;
  roadmapKpiDiscussion: number;
};
export const emptyTaskEvaluation = (): TaskEvaluationCounts => ({ total:0, completed:0, inProgress:0, blocked:0, overdue:0, averageProgress:0, required:0, submitted:0 });
export const emptyRoadmapEvaluation = (): RoadmapEvaluationCounts => ({ total:0, completed:0, validated:0, pending:0, discussion:0 });

const present = (field: unknown) => ({ $ne: [{ $ifNull:[field,null] },null] });
const inRange = (field: unknown, window: EvaluationWindow) => ({ $and: [present(field), { $gte:[field,window.start] }, { $lte:[field,window.end] }] });
const observedBy = (field: unknown, end: Date) => ({ $and:[present(field),{$lte:[field,end]}] });
const knownBy = (field: string, fallback: string, end: Date) => observedBy({ $ifNull:[field,fallback] },end);
const countWhen = (test: unknown) => ({ $sum:{ $cond:[test,1,0] } });

/** Exact identifiers only. A legacy assigned roadmap belongs to the recipient,
 * not the creator. An ambiguous or conflicting Agent association is excluded. */
export function evaluationRoadmapOwnership(agentId: Types.ObjectId, userIds: readonly Types.ObjectId[]) {
  const own: Record<string,unknown>[] = [{ agentId, assignedToUserId:null }];
  if (userIds.length) own.push(
    { assignedToUserId:{ $in:userIds }, agentId:{ $in:[agentId,null] } },
    { agentId:null, assignedToUserId:null, createdByUserId:{ $in:userIds } },
  );
  return { $or: own };
}

export function evaluationTaskPipeline(tenantId: Types.ObjectId, agentId: Types.ObjectId, window: EvaluationWindow, scope: EvaluationUnitScope): PipelineStage[] {
  const range = { $gte:window.start, $lte:window.end };
  const done = { $and:[{ $eq:["$status","COMPLETED"] }, knownBy("$completedAt","$updatedAt",window.end)] };
  const required = { $filter:{ input:{ $ifNull:["$kpis",[]] }, as:"kpi", cond:{ $eq:["$$kpi.required",true] } } };
  const proof = { $filter:{ input:required, as:"kpi", cond:{ $and:[
    taskKpiEvidenceExpression("$$kpi"), knownBy("$$kpi.submittedAt","$updatedAt",window.end),
  ] } } };
  return [
    { $match:{ tenantId, ...scope, assignedToAgentId:agentId, status:{ $in:["TODO","IN_PROGRESS","BLOCKED","COMPLETED"] },
      createdAt:{ $lte:window.end },
      $or:[{ dueDate:range }, { completedAt:range }, { dueDate:null, createdAt:range }] } },
    { $project:{ _id:0, done, dueAt:{ $ifNull:["$dueDate",null] },
      inProgress:{ $and:[{ $eq:["$status","IN_PROGRESS"] }, observedBy("$updatedAt",window.end)] },
      blocked:{ $and:[{ $eq:["$status","BLOCKED"] }, observedBy("$updatedAt",window.end)] },
      // A later edit cannot prove the historical progress of a task.
      progress:{ $cond:[done,100,{ $cond:[observedBy("$updatedAt",window.end),{ $min:[100,{ $max:[0,{ $ifNull:["$progressPercentage",0] }] }] },null] }] },
      required:{ $size:required }, submitted:{ $size:proof } } },
    { $group:{ _id:null, total:{ $sum:1 }, completed:countWhen("$done"), inProgress:countWhen("$inProgress"), blocked:countWhen("$blocked"),
      overdue:countWhen({ $and:[{ $not:["$done"] },present("$dueAt"),{ $lt:["$dueAt",window.end] }] }),
      averageProgress:{ $avg:"$progress" }, required:{ $sum:"$required" }, submitted:{ $sum:"$submitted" } } },
    { $project:{ _id:0 } },
  ];
}

export function evaluationRoadmapPipeline(tenantId: Types.ObjectId, agentId: Types.ObjectId, userIds: readonly Types.ObjectId[], window: EvaluationWindow, scope: EvaluationUnitScope): PipelineStage[] {
  const due = { $dateFromString:{ dateString:"$items.dueDate", format:"%Y-%m-%d", timezone:"UTC", onError:null, onNull:null } };
  const submitted = { $and:[
    { $in:["$items.reviewStatus",["PENDING_REVIEW","VALIDATED","NEEDS_DISCUSSION"]] },
    knownBy("$items.kpiSubmittedAt","$updatedAt",window.end),
  ] };
  const reviewed = knownBy("$items.review.reviewedAt","$updatedAt",window.end);
  const state = { $cond:[submitted,{$cond:[
    { $and:[reviewed,{ $in:["$items.reviewStatus",["VALIDATED","NEEDS_DISCUSSION"]] }] },
    "$items.reviewStatus","PENDING_REVIEW",
  ]},"MISSING"] };
  return [
    { $match:{ tenantId, ...scope, ...evaluationRoadmapOwnership(agentId,userIds), status:{ $in:["APPROVED","CLOSED"] },
      createdAt:{ $lte:window.end }, $and:[{ $or:[{approvedAt:{ $lte:window.end }},{approvedAt:null}] }] } },
    { $unwind:"$items" },
    { $match:{ "items.status":{ $in:["TODO","DONE"] } } },
    { $project:{ _id:0, dueAt:due, completedAt:"$items.completedAt", submittedAt:"$items.kpiSubmittedAt",
      done:{ $and:[{ $eq:["$items.status","DONE"] },knownBy("$items.completedAt","$updatedAt",window.end)] }, state } },
    { $match:{ $expr:{ $or:[inRange("$dueAt",window),inRange("$completedAt",window),
      { $and:[{ $eq:[{ $ifNull:["$dueAt",null] },null] },inRange("$submittedAt",window)] }] } } },
    { $group:{ _id:null, total:{ $sum:1 }, completed:countWhen("$done"), validated:countWhen({$eq:["$state","VALIDATED"]}),
      pending:countWhen({$eq:["$state","PENDING_REVIEW"]}), discussion:countWhen({$eq:["$state","NEEDS_DISCUSSION"]}) } },
    { $project:{ _id:0 } },
  ];
}

export const percentage = (done: number,total: number) => total > 0 ? Math.round(Math.min(1,Math.max(0,done/total))*100) : undefined;
export function kpiCoverage(evidence: EvaluationOperationalEvidence) {
  const required = evidence.taskKpiRequired+evidence.roadmapKpiRequired;
  const submitted = evidence.taskKpiSubmitted+evidence.roadmapKpiValidated+evidence.roadmapKpiPending+evidence.roadmapKpiDiscussion;
  return { required, submitted, missing:Math.max(0,required-submitted), rate:percentage(submitted,required) };
}

export function objectiveSuggestion(tasksTotal: number, tasksCompleted: number, roadmapTotal: number, roadmapCompleted: number, evidence?: EvaluationOperationalEvidence) {
  const taskRate = percentage(tasksCompleted,tasksTotal);
  const roadmapRate = percentage(roadmapCompleted,roadmapTotal);
  const core = [{ label:"Tâches", rate:taskRate, weight:60 },{ label:"Objectifs", rate:roadmapRate, weight:40 }].filter((item): item is {label:string;rate:number;weight:number}=>item.rate!==undefined);
  const kpiRate = evidence ? kpiCoverage(evidence).rate : undefined;
  const coreWeight = core.reduce((sum,item)=>sum+item.weight,0);
  if (!coreWeight) return { percent:undefined, basis:"Aucune donnée opérationnelle exploitable sur la période : appréciation humaine requise." };
  const components = core.map(item=>({...item,weight:item.weight/coreWeight*(kpiRate===undefined?100:80)}));
  if(kpiRate!==undefined)components.push({label:"KPI documentés",rate:kpiRate,weight:20});
  const percent=Math.round(components.reduce((sum,item)=>sum+item.rate*item.weight/100,0));
  return { percent, basis:components.map(item=>item.label+" "+item.rate+" % × "+Math.round(item.weight)+" %").join(" + ")+" = "+percent+" %. La preuve documentée ne vaut pas validation de sa qualité." };
}