import mongoose, { Schema } from "mongoose";
import type { AuditRecord } from "./audit.policy.js";
const schema = new Schema<AuditRecord>({
  tenantId: {type:String, required:true}, actorId: {type:String, required:true},
  actorRole: {type:String, required:true}, module: {type:String, required:true},
  method: {type:String, required:true}, route: {type:String, required:true},
  resourceIds: {type:[String], default:[]}, status: {type:Number, required:true},
  outcome: {type:String, required:true}, requestId: String,
  occurredAt: {type:Date, required:true},
}, {bufferCommands:false, versionKey:false});
schema.index({tenantId:1, occurredAt:-1, _id:-1});
schema.index({tenantId:1, module:1, occurredAt:-1, _id:-1});
schema.index({tenantId:1, actorId:1, occurredAt:-1, _id:-1});
schema.index({occurredAt:-1, _id:-1});
// Opt-in retention: no automatic deletion until the operator chooses a period.
const retention = Number(process.env.AUDIT_RETENTION_DAYS ?? 0);
if (Number.isInteger(retention) && retention >= 30 && retention <= 3650)
  schema.index({occurredAt:1}, {expireAfterSeconds:retention * 86400});
export const SecurityAuditModel = mongoose.model<AuditRecord>("SecurityAuditEvent", schema);
