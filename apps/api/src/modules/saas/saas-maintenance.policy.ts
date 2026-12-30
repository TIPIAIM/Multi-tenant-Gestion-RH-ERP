import { z } from "zod";
export const maintenanceKinds = ["ANNOUNCEMENT","MAINTENANCE","INCIDENT","RELEASE"] as const;
export const maintenanceStates = ["DRAFT","PUBLISHED","IN_PROGRESS","RESOLVED","CANCELLED"] as const;
export const maintenancePriorities = ["INFO","NOTICE","URGENT"] as const;
export const maintenanceActions = ["PUBLISH","START","RESOLVE","CANCEL"] as const;
export type MaintenanceKind = typeof maintenanceKinds[number];
export type MaintenanceState = typeof maintenanceStates[number];
export type MaintenanceAction = typeof maintenanceActions[number];
const id = z.string().regex(/^[a-f0-9]{24}$/i);
const date = z.string().datetime({offset:true}).transform(v=>new Date(v)).nullable();
const fields = z.object({
  kind:z.enum(maintenanceKinds), priority:z.enum(maintenancePriorities), title:z.string().trim().min(3).max(140),
  message:z.string().trim().min(5).max(3000), audience:z.enum(["ALL","TENANT"]), tenantId:id.nullable(),
  startsAt:date, endsAt:date, version:z.string().trim().max(40).nullable(),
}).strict();
function validFields(v:z.infer<typeof fields>, ctx:z.RefinementCtx) {
  const issue = (message:string,path:string) => ctx.addIssue({code:"custom",message,path:[path]});
  if ((v.audience==="TENANT") !== Boolean(v.tenantId)) issue("Sélectionnez exactement une entreprise pour un envoi ciblé.","tenantId");
  if (v.kind==="MAINTENANCE" && (!v.startsAt || !v.endsAt)) issue("Renseignez le début et la fin de l’intervention.","startsAt");
  if (v.startsAt && v.endsAt && v.endsAt<=v.startsAt) issue("La fin doit être postérieure au début.","endsAt");
  if (v.kind==="RELEASE" && !v.version) issue("La version est obligatoire pour une mise à jour.","version");
  if (v.kind!=="RELEASE" && v.version) issue("La version est réservée aux mises à jour.","version");
  if (v.kind!=="MAINTENANCE" && (v.startsAt || v.endsAt)) issue("Les horaires sont réservés aux interventions planifiées.","startsAt");
}
export const maintenanceCreate = fields.superRefine(validFields);
export const maintenanceEdit = fields.extend({revision:z.number().int().min(0)}).superRefine(validFields);
export const maintenanceTransition = z.object({revision:z.number().int().min(0),action:z.enum(maintenanceActions),note:z.string().trim().max(500).default("")}).strict();
const page = z.coerce.number().int().min(1).max(10000).default(1);
export const maintenanceQuery = z.object({page,q:z.string().trim().max(80).default(""),kind:z.enum(["ALL",...maintenanceKinds]).default("ALL"),status:z.enum(["ALL",...maintenanceStates]).default("ALL")}).strict();
export const bulletinQuery = z.object({page}).strict();
export const targetsQuery = z.object({q:z.string().trim().max(80).default("")}).strict();
export const technicalTicketsQuery = z.object({page,status:z.enum(["ALL","OPEN","IN_PROGRESS","WAITING_CUSTOMER","RESOLVED"]).default("ALL"),priority:z.enum(["ALL","NORMAL","HIGH"]).default("ALL")}).strict();
export function nextMaintenanceState(kind:MaintenanceKind,state:MaintenanceState,action:MaintenanceAction):MaintenanceState|null {
  if (state==="RESOLVED" || state==="CANCELLED") return null;
  if (action==="CANCEL") return "CANCELLED";
  if (state==="DRAFT") return action==="PUBLISH"?"PUBLISHED":null;
  const operational=kind==="MAINTENANCE" || kind==="INCIDENT";
  if (!operational) return null;
  if (state==="PUBLISHED" && action==="START") return "IN_PROGRESS";
  if ((state==="PUBLISHED" || state==="IN_PROGRESS") && action==="RESOLVE") return "RESOLVED";
  return null;
}
export function mayEditMaintenance(state:MaintenanceState){return !["RESOLVED","CANCELLED"].includes(state);}
export function sameMaintenanceAudience(before:{kind:string;audience:string;tenantId?:unknown},after:{kind:string;audience:string;tenantId?:unknown}){
  return before.kind===after.kind && before.audience===after.audience && String(before.tenantId??"")===String(after.tenantId??"");
}

/** The tenant is supplied by authenticated server context, never a customer query parameter. */
export function customerMaintenanceFilter<T>(tenantId:T) {
  return { publishedAt: { $type: "date" as const }, $or: [{ audience: "ALL" as const, tenantId: null }, { audience: "TENANT" as const, tenantId }] };
}
