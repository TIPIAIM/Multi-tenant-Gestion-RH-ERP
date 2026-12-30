/** Fictional operations API for the loopback-only acceptance fixture. No database or production integrations. */
import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { maintenanceCreate, maintenanceEdit, maintenanceTransition, maintenanceQuery, bulletinQuery, targetsQuery, technicalTicketsQuery, nextMaintenanceState, sameMaintenanceAudience, mayEditMaintenance, type MaintenanceKind, type MaintenanceState } from "../../api/src/modules/saas/saas-maintenance.policy.js";
import { supervisionCompanyQuery, supervisionIncidentQuery, supervisionJournalQuery } from "../../api/src/modules/saas/saas-supervision.policy.js";
type Tenant={id:string;name:string};
type Notice={id:string;kind:MaintenanceKind;priority:"INFO"|"NOTICE"|"URGENT";status:MaintenanceState;title:string;message:string;audience:"ALL"|"TENANT";tenantId:string|null;companyName:string|null;startsAt:Date|null;endsAt:Date|null;version:string|null;revision:number;publishedAt:Date|null;createdAt:Date;updatedAt:Date;history:{action:string;status:MaintenanceState;at:Date;note:string}[]};
const now=()=>new Date();
const other:Tenant={id:"e".repeat(24),name:"Entreprise B fictive"};
const notices:Notice[]=[];
let seeded=false;
function seed(tenant:Tenant){
 if(seeded)return;seeded=true;
 const add=(id:string,title:string,audience:Notice["audience"],target:Tenant|null,status:MaintenanceState,priority:Notice["priority"])=>{
  const at=now();
  notices.push({id,kind:"ANNOUNCEMENT",priority,status,title,message:"Exemple fictif pour la recette locale. Aucun envoi ni intervention réelle.",audience,tenantId:target?.id??null,companyName:target?.name??null,startsAt:null,endsAt:null,version:null,revision:0,publishedAt:status==="PUBLISHED"?at:null,createdAt:at,updatedAt:at,history:[{action:status==="PUBLISHED"?"PUBLISH":"CREATED",at,status,note:""}]});
 };
 add("91".repeat(12),"Annonce générale fictive","ALL",null,"PUBLISHED","INFO");
 add("92".repeat(12),"Intervention fictive — entreprise A","TENANT",tenant,"PUBLISHED","URGENT");
 add("93".repeat(12),"Annonce réservée à B — ne pas afficher dans A","TENANT",other,"PUBLISHED","NOTICE");
 add("94".repeat(12),"Brouillon fictif — non visible du client","ALL",null,"DRAFT","INFO");
}
const page=<T>(rows:T[],p:number)=>({items:rows.slice((p-1)*20,p*20),total:rows.length,page:p,limit:20,asOf:now()});
function publicView(n:Notice){const {id,kind,priority,status,title,message,startsAt,endsAt,version,publishedAt,updatedAt,history}=n;return {id,kind,priority,status,title,message,startsAt,endsAt,version,publishedAt,updatedAt,history:history.filter(h=>["PUBLISH","START","RESOLVE","CANCEL"].includes(h.action))};}
function visible(tenant:Tenant){return notices.filter(n=>n.publishedAt&&(n.audience==="ALL"&&n.tenantId===null||n.audience==="TENANT"&&n.tenantId===tenant.id)).sort((a,b)=>b.publishedAt!.getTime()-a.publishedAt!.getTime());}
const schedule={enabled:false,utcHour:2,maxCopies:7,mode:"worker"};
function supervision(){
 const at=Date.now(),samples=Array.from({length:12},(_,i)=>({at:new Date(at-(11-i)*60000).toISOString(),intervalSeconds:60,completed:45+i*3,failures:i===2?1:0,rejected:0,aborted:0,active:1,peakConcurrent:3+i%4,streams:2,peakStreams:3,p95Ms:110+(i%4)*35,requestsPerSecond:(45+i*3)/60,rssMb:95+i/2,heapUsedMb:45+i/4,cpuPercentOneCore:10+i%3,eventLoopP95Ms:20+i%2,memoryLimitMb:512}));
 return {asOf:now(),database:{ready:true,database:{reachable:true}},runtime:{samples,latest:samples.at(-1),active:[],pending:0,dropped:0,uptimeSeconds:5400},security:{stats:{denied:1,errors:0},capture:{pending:0,dropped:0,lastFailureAt:null}},backups:{configured:false,schedule,stats:{failed:0,running:0,stale:0}},storage:{configured:false,stats:{pending:0,retries:0,stale:0}}};
}
/** Handles only known fixture routes; real application never imports this module. */
export function handleSaasOperationsFixture(req:Request,res:Response,path:string,operator:boolean,tenant:Tenant,maxUsers:number|null):boolean{
 const maintenanceRoot="/saas/platform/maintenance",supervisionRoot="/saas/platform/supervision",customerRoot="/saas/service";
 if(!(path===maintenanceRoot||path.startsWith(maintenanceRoot+"/")||path===supervisionRoot||path.startsWith(supervisionRoot+"/")||path===customerRoot||path.startsWith(customerRoot+"/")))return false;
 const ok=(data:unknown,status=200)=>{res.status(status).json({success:true,data});return true;};
 const fail=(status:number,message:string)=>{res.status(status).json({error:{message}});return true;};
 if(path.startsWith("/saas/platform/")&&!operator)return fail(403,"Réservé au propriétaire fictif.");
 seed(tenant);
 if(path===customerRoot+"/summary"&&req.method==="GET"){
  const rows=visible(tenant),u=rows.find(n=>n.priority==="URGENT"&&["PUBLISHED","IN_PROGRESS"].includes(n.status));return ok({total:rows.length,urgent:u?{id:u.id,title:u.title}:null});
 }
 if(path===customerRoot&&req.method==="GET"){
  const parsed=bulletinQuery.safeParse(req.query);if(!parsed.success)return fail(400,"Filtre invalide.");return ok(page(visible(tenant).map(publicView),parsed.data.page));
 }
 if(path===supervisionRoot&&req.method==="GET")return ok(supervision());
 if((path===supervisionRoot+"/companies"||path===supervisionRoot+"/backups")&&req.method==="GET"){
  const parsed=supervisionCompanyQuery.safeParse(req.query);if(!parsed.success)return fail(400,"Filtre invalide.");
  const matches=tenant.name.toLowerCase().includes(parsed.data.q.toLowerCase());
  if(path.endsWith("/companies"))return ok(page(matches?[{id:tenant.id,name:tenant.name,status:"ACTIVE",maxUsers,users:4,activeUsers:3,agents:3,sessions:2,documents:5,documentBytes:321000}]:[],parsed.data.page));
  return ok({...page(matches?[{id:tenant.id,name:tenant.name,internal:false,copies:0,automaticCopies:0,bytes:0,lastSnapshot:null,lastAutomatic:null,state:"UNCONFIGURED"}]:[],parsed.data.page),configured:false,schedule});
 }
 if(path===supervisionRoot+"/incidents"&&req.method==="GET"){
  const parsed=supervisionIncidentQuery.safeParse(req.query);if(!parsed.success)return fail(400,"Filtre invalide.");
  const rows=[{id:"recette-recovery",code:"LATENCY",transition:"RECOVERED",occurredAt:new Date(Date.now()-120000),value:180},{id:"recette-open",code:"LATENCY",transition:"OPENED",occurredAt:new Date(Date.now()-300000),value:1300}];
  return ok(page(rows.filter(r=>!parsed.data.code||r.code===parsed.data.code),parsed.data.page));
 }
 if(path===supervisionRoot+"/journal"&&req.method==="GET"){
  const parsed=supervisionJournalQuery.safeParse(req.query);if(!parsed.success)return fail(400,"Filtre invalide.");
  const rows=parsed.data.source==="commercial"?[{id:"recette-saas",company:tenant.name,occurredAt:now(),action:"RECETTE_FICTIVE"}]:[{id:"recette-refus",company:tenant.name,occurredAt:now(),module:"saas",method:"GET",outcome:"DENIED",status:403}];
  return ok(page(rows.filter(r=>!("outcome" in r)||parsed.data.outcome==="ALL"||r.outcome===parsed.data.outcome),parsed.data.page));
 }
 if(path===maintenanceRoot+"/targets"&&req.method==="GET"){
  const parsed=targetsQuery.safeParse(req.query);if(!parsed.success)return fail(400,"Filtre invalide.");
  return ok([tenant,other].filter(t=>t.name.toLowerCase().includes(parsed.data.q.toLowerCase())));
 }
 if(path===maintenanceRoot+"/tickets"&&req.method==="GET"){
  const parsed=technicalTicketsQuery.safeParse(req.query);if(!parsed.success)return fail(400,"Filtre invalide.");
  // The local fixture has no complete CRM ticket workflow. Do not fabricate a clickable ticket.
  return ok({...page([],parsed.data.page),open:0,urgent:0,resolved:0});
 }
 if(path===maintenanceRoot&&req.method==="GET"){
  const parsed=maintenanceQuery.safeParse(req.query);if(!parsed.success)return fail(400,"Filtre invalide.");const f=parsed.data;
  return ok(page([...notices].filter(n=>(f.kind==="ALL"||n.kind===f.kind)&&(f.status==="ALL"||n.status===f.status)&&[n.title,n.message,n.version??""].join(" ").toLowerCase().includes(f.q.toLowerCase())).sort((a,b)=>b.updatedAt.getTime()-a.updatedAt.getTime()),f.page));
 }
 if(path===maintenanceRoot&&req.method==="POST"){
  const parsed=maintenanceCreate.safeParse(req.body);if(!parsed.success)return fail(400,"Information invalide.");
  const f=parsed.data,target=[tenant,other].find(t=>t.id===f.tenantId);
  if(f.audience==="TENANT"&&!target)return fail(400,"Entreprise de recette introuvable.");
  const at=now(),row:Notice={...f,id:randomBytes(12).toString("hex"),companyName:target?.name??null,status:"DRAFT",revision:0,publishedAt:null,createdAt:at,updatedAt:at,history:[{action:"CREATED",status:"DRAFT",at,note:""}]};
  notices.push(row);return ok(row,201);
 }
 if(path.startsWith(maintenanceRoot+"/")&&(req.method==="PATCH"||req.method==="POST")){
  const parts=path.slice(maintenanceRoot.length+1).split("/"),row=notices.find(n=>n.id===parts[0]);
  if(!row)return fail(404,"Information fictive introuvable.");
  if(req.method==="PATCH"&&parts.length===1){
   const parsed=maintenanceEdit.safeParse(req.body);if(!parsed.success)return fail(400,"Information invalide.");
   const {revision,...f}=parsed.data;
   if(row.revision!==revision||!mayEditMaintenance(row.status)||row.publishedAt&&!sameMaintenanceAudience(row,f))return fail(409,"Information modifiée ou destinataire verrouillé.");
   const target=[tenant,other].find(t=>t.id===f.tenantId);if(f.audience==="TENANT"&&!target)return fail(400,"Entreprise de recette introuvable.");
   Object.assign(row,f,{companyName:target?.name??null,revision:revision+1,updatedAt:now()});row.history=[...row.history,{action:"EDITED",status:row.status,at:now(),note:""}].slice(-100);return ok(row);
  }
  if(req.method==="POST"&&parts.length===2&&parts[1]==="transition"){
   const parsed=maintenanceTransition.safeParse(req.body);if(!parsed.success)return fail(400,"Transition invalide.");
   const {revision,action,note}=parsed.data,status=nextMaintenanceState(row.kind,row.status,action);
   if(row.revision!==revision||!status)return fail(409,"Transition non autorisée.");
   row.status=status;row.revision++;row.updatedAt=now();if(action==="PUBLISH")row.publishedAt=now();
   row.history=[...row.history,{action,status,at:now(),note}].slice(-100);return ok(row);
  }
 }
 return fail(404,"Fonction de recette non simulée.");
}
