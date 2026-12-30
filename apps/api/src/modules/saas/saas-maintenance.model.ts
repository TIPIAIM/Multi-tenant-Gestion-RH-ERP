import mongoose,{Schema,type Types} from "mongoose";
import { maintenanceKinds, maintenancePriorities, maintenanceStates } from "./saas-maintenance.policy.js";
import type { MaintenanceKind, MaintenanceState } from "./saas-maintenance.policy.js";
export type MaintenancePriority = typeof maintenancePriorities[number];
export interface ServiceEntry {
  kind:MaintenanceKind; priority:MaintenancePriority; status:MaintenanceState; title:string; message:string;
  audience:"ALL"|"TENANT"; tenantId:Types.ObjectId|null; companyName:string|null; startsAt:Date|null; endsAt:Date|null; version:string|null;
  revision:number; publishedAt:Date|null; createdBy:Types.ObjectId; updatedBy:Types.ObjectId; createdAt:Date; updatedAt:Date;
  history:{action:string;at:Date;status:MaintenanceState;note:string}[];
}
const historySchema=new Schema({action:{type:String,enum:["CREATED","EDITED","PUBLISH","START","RESOLVE","CANCEL"],required:true},at:{type:Date,required:true},status:{type:String,enum:maintenanceStates,required:true},note:{type:String,maxlength:500,default:""}},{_id:false});
const schema=new Schema<ServiceEntry>({
  kind:{type:String,enum:maintenanceKinds,required:true}, priority:{type:String,enum:maintenancePriorities,required:true},
  status:{type:String,enum:maintenanceStates,default:"DRAFT",required:true},title:{type:String,required:true,maxlength:140},message:{type:String,required:true,maxlength:3000},
  audience:{type:String,enum:["ALL","TENANT"],required:true},tenantId:{type:Schema.Types.ObjectId,default:null},companyName:{type:String,maxlength:180,default:null},
  startsAt:{type:Date,default:null},endsAt:{type:Date,default:null},version:{type:String,maxlength:40,default:null},
  revision:{type:Number,default:0,min:0},publishedAt:{type:Date,default:null},createdBy:{type:Schema.Types.ObjectId,required:true},updatedBy:{type:Schema.Types.ObjectId,required:true},
  history:{type:[historySchema],default:[]},
},{timestamps:true,versionKey:false});
schema.index({updatedAt:-1,_id:-1});
schema.index({kind:1,status:1,updatedAt:-1,_id:-1});
schema.index({audience:1,tenantId:1,publishedAt:-1,_id:-1});
export const SaasServiceEntryModel=mongoose.model<ServiceEntry>("SaasServiceEntry",schema);
export async function ensureSaasMaintenanceIndexes(){await SaasServiceEntryModel.createIndexes();}
