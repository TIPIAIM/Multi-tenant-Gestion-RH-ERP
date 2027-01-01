import mongoose, { Schema, type Types } from "mongoose";

export const securityEventKinds = ["LOGIN_SUCCESS", "LOGIN_FAILED", "LOGIN_LIMITED", "SESSION_REVOKED", "MFA_ENABLED", "MFA_DISABLED"] as const;
export type SecurityEventKind = typeof securityEventKinds[number];
export type AuthSecurityEvent = {
  tenantId: Types.ObjectId | null;
  userId: Types.ObjectId | null;
  actorId?: Types.ObjectId;
  kind: SecurityEventKind;
  at: Date;
  device?: string;
  unusualDevice?: boolean;
  reason?: string;
};
const schema = new Schema<AuthSecurityEvent>({
  tenantId: { type: Schema.Types.ObjectId, default: null },
  userId: { type: Schema.Types.ObjectId, default: null },
  actorId: Schema.Types.ObjectId,
  kind: { type: String, enum: securityEventKinds, required: true },
  at: { type: Date, required: true },
  device: { type: String, maxlength: 80 },
  unusualDevice: { type: Boolean, default: false },
  reason: { type: String, maxlength: 250 },
}, { versionKey: false, bufferCommands: false });
// A separate, short-lived operational journal: permanent business/action audit is unchanged.
schema.index({ at: 1 }, { expireAfterSeconds: 30 * 86400 });
schema.index({ tenantId: 1, at: -1, _id: -1 });
schema.index({ tenantId: 1, userId: 1, kind: 1, at: -1 });
schema.index({ kind: 1, at: -1 });
export const AuthSecurityEventModel = mongoose.model<AuthSecurityEvent>("AuthSecurityEvent", schema);
