import type {PipelineStage} from 'mongoose';
import {AppError} from '../../core/errors/app-error.js';
import {AttendanceModel} from './attendance.models.js';
import {getAttendanceScopeFilter,type AttendanceActor} from './attendance.access.js';
import type {TenantDocument} from '../tenants/tenant.types.js';
const DAY=86400000;
export function validateDashboardRange(dateFrom:string,dateTo:string){
 const first=Date.parse(`${dateFrom}T00:00:00Z`),last=Date.parse(`${dateTo}T00:00:00Z`);
 if(!Number.isFinite(first)||!Number.isFinite(last)||new Date(first).toISOString().slice(0,10)!==dateFrom||new Date(last).toISOString().slice(0,10)!==dateTo||last<first||last-first>30*DAY)throw new AppError('Choisissez une période valide de 31 jours maximum.',400,'DASHBOARD_RANGE_INVALID');
 return {first,last};
}
export function attendanceDashboardPipeline(tenant:TenantDocument,actor:AttendanceActor,dateFrom:string,dateTo:string):PipelineStage[]{
 return [{$match:{$and:[{tenantId:tenant._id},getAttendanceScopeFilter(actor),{attendanceDate:{$gte:dateFrom,$lte:dateTo}}]}},{$facet:{
  daily:[{$group:{_id:'$attendanceDate',present:{$sum:{$cond:[{$in:['$status',['PRESENT','LATE']]},1,0]}},absent:{$sum:{$cond:[{$eq:['$status','ABSENT']},1,0]}},records:{$sum:1}}},{$sort:{_id:1}}],
  durations:[{$match:{checkInAt:{$type:'date'},checkOutAt:{$type:'date'},workedMinutes:{$gte:0,$lt:1440}}},{$group:{_id:{$floor:{$divide:['$workedMinutes',120]}},count:{$sum:1}}}],
  excluded:[{$match:{checkInAt:{$type:'date'},checkOutAt:{$type:'date'},workedMinutes:{$gte:1440}}},{$count:'count'}]
 }}];
}
type Result={daily:{_id:string;present:number;absent:number;records:number}[];durations:{_id:number;count:number}[];excluded:{count:number}[]};
export function attendanceDashboardResult(dateFrom:string,dateTo:string,result:Result){
 const {first,last}=validateDashboardRange(dateFrom,dateTo),byDate=new Map(result.daily.map(row=>[row._id,row])),byBucket=new Map(result.durations.map(row=>[row._id,row.count]));
 const days=[];for(let day=first;day<=last;day+=DAY){const date=new Date(day).toISOString().slice(0,10),row=byDate.get(date);days.push({date,present:row?.present??0,absent:row?.absent??0,records:row?.records??0});}
 return {dateFrom,dateTo,days,durations:Array.from({length:12},(_,index)=>({label:`${index*2}–${index*2+2} h`,count:byBucket.get(index)??0})),excludedDurations:result.excluded[0]?.count??0};
}
export async function getAttendanceDashboard(tenant:TenantDocument,actor:AttendanceActor,dateFrom:string,dateTo:string){
 validateDashboardRange(dateFrom,dateTo);
 const [result]=await AttendanceModel.aggregate<Result>(attendanceDashboardPipeline(tenant,actor,dateFrom,dateTo)).option({maxTimeMS:8000});
 return attendanceDashboardResult(dateFrom,dateTo,result??{daily:[],durations:[],excluded:[]});
}
