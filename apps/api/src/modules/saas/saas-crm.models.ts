import mongoose, { Schema, Types, type Model } from "mongoose";

export const prospectStages = ["NEW", "CONTACTED", "DEMO", "PROPOSAL", "NEGOTIATION", "LINKED", "LOST"] as const;
export const prospectSources = ["REFERRAL", "DIRECT", "WEB", "EVENT", "OTHER"] as const;
export const relationshipStates = ["NORMAL", "AT_RISK", "NON_RENEWAL"] as const;
export const activityKinds = ["CALL", "DEMO", "EMAIL", "MEETING", "NOTE", "RENEWAL", "CREATED", "UPDATED", "LINKED"] as const;
export const ticketStatuses = ["OPEN", "IN_PROGRESS", "WAITING_CUSTOMER", "RESOLVED"] as const;
export const ticketPriorities = ["NORMAL", "HIGH"] as const;
export const ticketCategories = ["SUBSCRIPTION", "PAYMENT", "TECHNICAL", "TRAINING", "OTHER"] as const;

export interface Relationship {
  companyName: string; contactName?: string; email?: string; phone?: string;
  source: typeof prospectSources[number]; stage: typeof prospectStages[number];
  tenantId?: Types.ObjectId; relation: typeof relationshipStates[number]; relationReason?: string; relationChangedAt?: Date; lostReason?: string;
  nextFollowUpAt?: Date | null; lastActivityAt: Date; revision: number; createdBy?: Types.ObjectId; publicSubmission?: boolean; createdAt: Date; updatedAt: Date;
}
const relationshipSchema = new Schema<Relationship>({
  companyName: { type: String, required: true, maxlength: 180, trim: true },
  contactName: { type: String, maxlength: 120 }, email: { type: String, maxlength: 180 }, phone: { type: String, maxlength: 40 },
  source: { type: String, enum: [...prospectSources], required: true }, stage: { type: String, enum: [...prospectStages], required: true },
  tenantId: { type: Schema.Types.ObjectId }, relation: { type: String, enum: [...relationshipStates], default: "NORMAL", required: true },
  relationReason: { type: String, maxlength: 500 }, relationChangedAt: Date, lostReason: { type: String, maxlength: 500 },
  nextFollowUpAt: Date, lastActivityAt: { type: Date, required: true }, revision: { type: Number, required: true, default: 0, min: 0 },
  publicSubmission: { type: Boolean, default: false },
  createdBy: { type: Schema.Types.ObjectId, required: function (this: Relationship) { return !this.publicSubmission; } },
}, { timestamps: true, versionKey: false });
relationshipSchema.index({ tenantId: 1 }, { unique: true, partialFilterExpression: { tenantId: { $type: "objectId" } } });
relationshipSchema.index({ stage: 1, updatedAt: -1, _id: -1 });
relationshipSchema.index({ nextFollowUpAt: 1, stage: 1 });
relationshipSchema.index({ stage: 1, relation: 1 });
relationshipSchema.index({ updatedAt: -1, _id: -1 });
export const SaasRelationshipModel = (mongoose.models.SaasRelationship as Model<Relationship> | undefined) ?? mongoose.model<Relationship>("SaasRelationship", relationshipSchema);

export interface RelationshipActivity { relationshipId: Types.ObjectId; kind: typeof activityKinds[number]; description: string; actorId?: Types.ObjectId; publicSubmission?: boolean; createdAt: Date }
const activitySchema = new Schema<RelationshipActivity>({ relationshipId: { type: Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: [...activityKinds], required: true }, description: { type: String, required: true, maxlength: 1500 }, publicSubmission: { type: Boolean, default: false }, actorId: { type: Schema.Types.ObjectId, required: function (this: RelationshipActivity) { return !this.publicSubmission; } },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });
activitySchema.index({ relationshipId: 1, createdAt: -1, _id: -1 });
export const SaasRelationshipActivityModel = (mongoose.models.SaasRelationshipActivity as Model<RelationshipActivity> | undefined) ?? mongoose.model<RelationshipActivity>("SaasRelationshipActivity", activitySchema);

export interface SupportTicket { tenantId: Types.ObjectId; companyName: string; reference: string; subject: string;
  category: typeof ticketCategories[number]; priority: typeof ticketPriorities[number]; status: typeof ticketStatuses[number];
  createdBy: Types.ObjectId; revision: number; lastMessageAt: Date; resolvedAt?: Date | null; rating?: number; feedback?: string; ratedAt?: Date; createdAt: Date; updatedAt: Date;
  lastCustomerMessageId?: Types.ObjectId; lastSupportMessageId?: Types.ObjectId; supportReadMessageId?: Types.ObjectId; customerReadMessageId?: Types.ObjectId;
  assigneeKey?: string | null; assigneeName?: string; assignedAt?: Date | null; firstReplyAt?: Date; trackingFromCreation?: boolean; attachmentCount?: number; attachmentBytes?: number }
const ticketSchema = new Schema<SupportTicket>({
  tenantId: { type: Schema.Types.ObjectId, required: true }, companyName: { type: String, required: true, maxlength: 180 }, reference: { type: String, required: true, unique: true },
  subject: { type: String, required: true, maxlength: 160 }, category: { type: String, enum: [...ticketCategories], required: true },
  priority: { type: String, enum: [...ticketPriorities], default: "NORMAL", required: true }, status: { type: String, enum: [...ticketStatuses], default: "OPEN", required: true },
  createdBy: { type: Schema.Types.ObjectId, required: true }, revision: { type: Number, default: 0, required: true }, lastMessageAt: { type: Date, required: true },
  resolvedAt: Date, rating: { type: Number, min: 1, max: 5 }, feedback: { type: String, maxlength: 600 }, ratedAt: Date,
  lastCustomerMessageId: Schema.Types.ObjectId, lastSupportMessageId: Schema.Types.ObjectId, supportReadMessageId: Schema.Types.ObjectId, customerReadMessageId: Schema.Types.ObjectId,
  assigneeKey: { type: String, maxlength: 49 }, assigneeName: { type: String, maxlength: 160 }, assignedAt: Date, firstReplyAt: Date, trackingFromCreation: Boolean,
  attachmentCount: { type: Number, min: 0, default: 0 }, attachmentBytes: { type: Number, min: 0, default: 0 },
}, { timestamps: true, versionKey: false });
ticketSchema.index({ tenantId: 1, lastMessageAt: -1, _id: -1 });
ticketSchema.index({ tenantId: 1, status: 1, lastMessageAt: -1, _id: -1 });
ticketSchema.index({ status: 1, lastMessageAt: -1, _id: -1 });
ticketSchema.index({ lastMessageAt: -1, _id: -1 });
ticketSchema.index({ category: 1, priority: 1, lastMessageAt: -1, _id: -1 });
ticketSchema.index({ assigneeKey: 1, status: 1, lastMessageAt: -1 });
export const SaasSupportTicketModel = (mongoose.models.SaasSupportTicket as Model<SupportTicket> | undefined) ?? mongoose.model<SupportTicket>("SaasSupportTicket", ticketSchema);

export interface SupportAttachmentMeta { id: Types.ObjectId; name: string; mime: string; size: number }
export interface SupportMessage { ticketId: Types.ObjectId; tenantId: Types.ObjectId; author: "CUSTOMER" | "SUPPORT"; actorId: Types.ObjectId; body: string; createdAt: Date; attachments?: SupportAttachmentMeta[] }
const messageSchema = new Schema<SupportMessage>({ ticketId: { type: Schema.Types.ObjectId, required: true }, tenantId: { type: Schema.Types.ObjectId, required: true },
  author: { type: String, enum: ["CUSTOMER", "SUPPORT"], required: true }, actorId: { type: Schema.Types.ObjectId, required: true }, body: { type: String, required: true, maxlength: 3000 },
  attachments: { type: [new Schema<SupportAttachmentMeta>({ id: { type: Schema.Types.ObjectId, required: true }, name: { type: String, required: true, maxlength: 120 }, mime: { type: String, required: true, maxlength: 50 }, size: { type: Number, required: true, min: 1 } }, { _id: false })], default: undefined },
}, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });
messageSchema.index({ tenantId: 1, ticketId: 1, createdAt: -1, _id: -1 });
export const SaasSupportMessageModel = (mongoose.models.SaasSupportMessage as Model<SupportMessage> | undefined) ?? mongoose.model<SupportMessage>("SaasSupportMessage", messageSchema);

type SupportAttachment = { tenantId: Types.ObjectId; ticketId: Types.ObjectId; messageId: Types.ObjectId; name: string; mime: string; size: number; content: Buffer; createdAt: Date };
const attachmentSchema = new Schema<SupportAttachment>({ tenantId: { type: Schema.Types.ObjectId, required: true }, ticketId: { type: Schema.Types.ObjectId, required: true }, messageId: { type: Schema.Types.ObjectId, required: true }, name: { type: String, required: true, maxlength: 120 }, mime: { type: String, required: true, maxlength: 50 }, size: { type: Number, required: true, min: 1, max: 1024 * 1024 }, content: { type: Buffer, required: true, select: false } }, { timestamps: { createdAt: true, updatedAt: false }, versionKey: false });
attachmentSchema.index({ tenantId: 1, ticketId: 1, messageId: 1 });
export const SaasSupportAttachmentModel = (mongoose.models.SaasSupportAttachment as Model<SupportAttachment> | undefined) ?? mongoose.model<SupportAttachment>("SaasSupportAttachment", attachmentSchema);

export async function ensureSaasCrmIndexes() {
  await Promise.all([SaasRelationshipModel.createIndexes(), SaasRelationshipActivityModel.createIndexes(), SaasSupportTicketModel.createIndexes(), SaasSupportMessageModel.createIndexes(), SaasSupportAttachmentModel.createIndexes()]);
}
