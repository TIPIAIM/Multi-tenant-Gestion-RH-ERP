import { Router, type Request, type RequestHandler } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasSupportTicketModel } from "./saas-crm.models.js";
import { SaasServiceEntryModel, type ServiceEntry } from "./saas-maintenance.model.js";
import { excludedAlertTenants } from "./saas-alerts.service.js";
import { literalSearch } from "./saas-crm.policy.js";
import { maintenanceCreate, maintenanceEdit, maintenanceTransition, maintenanceQuery, bulletinQuery, targetsQuery, technicalTicketsQuery, nextMaintenanceState, mayEditMaintenance, sameMaintenanceAudience, customerMaintenanceFilter } from "./saas-maintenance.policy.js";

const limit=20, timeout=8000;
const idSchema=z.string().regex(/^[a-f0-9]{24}$/i);
const oid=(id:string)=>new Types.ObjectId(id);
const missing=()=>new AppError("Élément de maintenance introuvable.",404,"SAAS_SERVICE_NOT_FOUND");
const conflict=()=>new AppError("L’élément a changé ou cette action n’est plus autorisée. Actualisez la page.",409,"SAAS_SERVICE_CONFLICT");
const wrap=(fn:RequestHandler):RequestHandler=>async(req,res,next)=>{try{res.set("Cache-Control","private, no-store");await fn(req,res,next);}catch(e){next(e);}};
const actor=(req:Request)=>oid(req.auth!.userId);
const search=(q:string)=>q?{$or:[{title:{$regex:literalSearch(q),$options:"i"}},{message:{$regex:literalSearch(q),$options:"i"}},{version:{$regex:literalSearch(q),$options:"i"}}]}:{};
const pageResult=<T>(items:T[],total:number,page:number)=>({items,total,page,limit,asOf:new Date()});
function publicView(row:ServiceEntry & {_id:unknown}) {
  return {id:String(row._id),kind:row.kind,priority:row.priority,status:row.status,title:row.title,message:row.message,
    startsAt:row.startsAt,endsAt:row.endsAt,version:row.version,publishedAt:row.publishedAt,updatedAt:row.updatedAt,
    history:row.history.filter(h=>["PUBLISH","START","RESOLVE","CANCEL"].includes(h.action)).map(h=>({action:h.action,status:h.status,at:h.at,note:h.note}))};
}
function ownerView(row:ServiceEntry & {_id:unknown}) {
  return {...publicView(row),audience:row.audience,tenantId:row.tenantId?String(row.tenantId):null,companyName:row.companyName,
    revision:row.revision,createdAt:row.createdAt,history:row.history.map(h=>({action:h.action,status:h.status,at:h.at,note:h.note}))};
}
async function checkedTarget(input:{audience:"ALL"|"TENANT";tenantId:string|null}) {
  if(input.audience==="ALL")return {tenantId:null,companyName:null};
  const excluded=await excludedAlertTenants();
  const tenant=await TenantModel.findOne({_id:{$eq:oid(input.tenantId!),$nin:excluded},saasInternal:{$ne:true},status:"ACTIVE"})
    .select("name").lean().maxTimeMS(timeout).exec();
  if(!tenant)throw new AppError("Entreprise cliente indisponible.",400,"SAAS_SERVICE_TARGET");
  return {tenantId:tenant._id,companyName:tenant.name};
}

export const maintenanceOwnerRouter=Router(), serviceCustomerRouter=Router();
maintenanceOwnerRouter.get("/",wrap(async(req,res)=>{
  const input=maintenanceQuery.parse(req.query);
  const filter={...search(input.q),...(input.kind==="ALL"?{}:{kind:input.kind}),...(input.status==="ALL"?{}:{status:input.status})};
  const [rows,total]=await Promise.all([SaasServiceEntryModel.find(filter).sort({updatedAt:-1,_id:-1}).skip((input.page-1)*limit).limit(limit).lean().maxTimeMS(timeout).exec(),SaasServiceEntryModel.countDocuments(filter).maxTimeMS(timeout).exec()]);
  res.json({success:true,data:pageResult(rows.map(ownerView),total,input.page)});
}));
maintenanceOwnerRouter.get("/targets",wrap(async(req,res)=>{
  const {q}=targetsQuery.parse(req.query),excluded=await excludedAlertTenants();
  const rows=await TenantModel.find({_id:{$nin:excluded},saasInternal:{$ne:true},status:"ACTIVE",...(q?{name:{$regex:literalSearch(q),$options:"i"}}:{})})
    .select("name").sort({name:1,_id:1}).limit(20).lean().maxTimeMS(timeout).exec();
  res.json({success:true,data:rows.map(r=>({id:String(r._id),name:r.name}))});
}));
maintenanceOwnerRouter.get("/tickets",wrap(async(req,res)=>{
  const input=technicalTicketsQuery.parse(req.query),excluded=await excludedAlertTenants();
  const scope={tenantId:{$nin:excluded},category:"TECHNICAL" as const};
  const filter={...scope,...(input.status==="ALL"?{}:{status:input.status}),...(input.priority==="ALL"?{}:{priority:input.priority})};
  const [rows,total,open,urgent,resolved]=await Promise.all([
    SaasSupportTicketModel.find(filter).select("reference companyName subject status priority lastMessageAt createdAt").sort({priority:1,lastMessageAt:-1,_id:-1}).skip((input.page-1)*limit).limit(limit).lean().maxTimeMS(timeout).exec(),
    SaasSupportTicketModel.countDocuments(filter).maxTimeMS(timeout).exec(),
    SaasSupportTicketModel.countDocuments({...scope,status:{$ne:"RESOLVED"}}).maxTimeMS(timeout).exec(),
    SaasSupportTicketModel.countDocuments({...scope,status:{$ne:"RESOLVED"},priority:"HIGH"}).maxTimeMS(timeout).exec(),
    SaasSupportTicketModel.countDocuments({...scope,status:"RESOLVED"}).maxTimeMS(timeout).exec(),
  ]);
  res.json({success:true,data:{...pageResult(rows.map(r=>({id:String(r._id),companyName:r.companyName,reference:r.reference,subject:r.subject,status:r.status,priority:r.priority,lastMessageAt:r.lastMessageAt,createdAt:r.createdAt})),total,input.page),open,urgent,resolved}});
}));
maintenanceOwnerRouter.post("/",wrap(async(req,res)=>{
  const input=maintenanceCreate.parse(req.body),target=await checkedTarget(input),now=new Date(),by=actor(req);
  const row=await SaasServiceEntryModel.create({...input,...target,createdBy:by,updatedBy:by,status:"DRAFT",revision:0,publishedAt:null,
    history:[{action:"CREATED",at:now,status:"DRAFT",note:""}]});
  res.status(201).json({success:true,data:ownerView(row)});
}));
maintenanceOwnerRouter.patch("/:id",wrap(async(req,res)=>{
  const _id=oid(idSchema.parse(req.params.id)),{revision,...input}=maintenanceEdit.parse(req.body);
  const current=await SaasServiceEntryModel.findById(_id).lean().maxTimeMS(timeout).exec();
  if(!current)throw missing();
  if(current.revision!==revision||!mayEditMaintenance(current.status))throw conflict();
  if(current.publishedAt&&!sameMaintenanceAudience(current,input))throw new AppError("Le type et le destinataire sont verrouillés après publication.",409,"SAAS_SERVICE_AUDIENCE_LOCKED");
  const target=await checkedTarget(input);
  const row=await SaasServiceEntryModel.findOneAndUpdate({_id,revision,status:current.status},{$set:{...input,...target,updatedBy:actor(req)},$inc:{revision:1},
    $push:{history:{$each:[{action:"EDITED",at:new Date(),status:current.status,note:""}],$slice:-100}}},{returnDocument:"after",runValidators:true}).exec();
  if(!row)throw conflict();
  res.json({success:true,data:ownerView(row)});
}));
maintenanceOwnerRouter.post("/:id/transition",wrap(async(req,res)=>{
  const _id=oid(idSchema.parse(req.params.id)),{revision,action,note}=maintenanceTransition.parse(req.body);
  const current=await SaasServiceEntryModel.findById(_id).lean().maxTimeMS(timeout).exec();
  if(!current)throw missing();
  const status=nextMaintenanceState(current.kind,current.status,action);
  if(current.revision!==revision||!status)throw conflict();
  if(action==="PUBLISH")await checkedTarget({audience:current.audience,tenantId:current.tenantId?String(current.tenantId):null});
  const now=new Date();
  const row=await SaasServiceEntryModel.findOneAndUpdate({_id,revision,status:current.status},{$set:{status,updatedBy:actor(req),...(action==="PUBLISH"?{publishedAt:now}:{})},$inc:{revision:1},
    $push:{history:{$each:[{action,at:now,status,note}],$slice:-100}}},{returnDocument:"after",runValidators:true}).exec();
  if(!row)throw conflict();
  res.json({success:true,data:ownerView(row)});
}));
serviceCustomerRouter.get("/summary",wrap(async(req,res)=>{
  const scope=customerMaintenanceFilter(oid(req.auth!.tenantId));
  const [total,urgent]=await Promise.all([
    SaasServiceEntryModel.countDocuments(scope).maxTimeMS(timeout).exec(),
    SaasServiceEntryModel.findOne({...scope,priority:"URGENT",status:{$in:["PUBLISHED","IN_PROGRESS"]}})
      .select("title").sort({publishedAt:-1,_id:-1}).lean().maxTimeMS(timeout).exec(),
  ]);
  res.json({success:true,data:{total,urgent:urgent?{id:String(urgent._id),title:urgent.title}:null}});
}));
serviceCustomerRouter.get("/",wrap(async(req,res)=>{
  const input=bulletinQuery.parse(req.query),tenantId=oid(req.auth!.tenantId);
  // Tenant comes only from verified auth. Drafts and cancellations before publication never leave the owner space.
  const filter=customerMaintenanceFilter(tenantId);
  const [rows,total]=await Promise.all([
    SaasServiceEntryModel.find(filter).select("-createdBy -updatedBy -companyName -tenantId -revision").sort({publishedAt:-1,_id:-1}).skip((input.page-1)*limit).limit(limit).lean().maxTimeMS(timeout).exec(),
    SaasServiceEntryModel.countDocuments(filter).maxTimeMS(timeout).exec(),
  ]);
  res.json({success:true,data:pageResult(rows.map(publicView),total,input.page)});
}));
