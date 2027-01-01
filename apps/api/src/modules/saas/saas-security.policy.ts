import { Types, type PipelineStage } from "mongoose";
import { z } from "zod";
import { activeSessionFilter } from "../auth/auth-session-policy.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { UserModel } from "../users/user.model.js";
import { accessId, escapeAccessSearch } from "./saas-access.policy.js";

export const SECURITY_PAGE_SIZE = 20;
const base = { q: z.string().trim().max(80).default(""), page: z.coerce.number().int().min(1).max(1000).default(1), tenantId: accessId.optional() };
export const sessionQuery = z.object(base).strict();
export const eventQuery = z.object({ ...base, days: z.coerce.number().int().refine(n => [1, 7, 30].includes(n)).default(7), kind: z.enum(["ALL", "SUCCESS", "FAILED", "ALERTS", "REVOKED", "MFA"]).default("ALL") }).strict();
export const revokeSessionInput = z.object({ tenantId: accessId, userId: accessId, confirm: z.literal(true), reason: z.string().trim().min(3).max(250) }).strict();
export type SecurityScope = { ownerTenantId: string; ownerUserId: string; excludedTenantIds: string[] };
export function ownAccount(scope: SecurityScope, tenantId: string, userId: string) { return tenantId.toLowerCase() === scope.ownerTenantId.toLowerCase() && userId.toLowerCase() === scope.ownerUserId.toLowerCase(); }
export function allowedSessionTarget(scope: SecurityScope, tenantId: string, userId: string) {
  return ownAccount(scope, tenantId, userId) || (tenantId.toLowerCase() !== scope.ownerTenantId.toLowerCase() && !scope.excludedTenantIds.some(id => id.toLowerCase() === tenantId.toLowerCase()));
}
function asId(id: string) { return new Types.ObjectId(id); }
function scopeMatch(scope: SecurityScope) {
  return { $or: [{ tenantId: asId(scope.ownerTenantId), userId: asId(scope.ownerUserId) }, { tenantId: { $nin: Array.from(new Set([...scope.excludedTenantIds, scope.ownerTenantId]), asId) } }] };
}
function joins(scope: SecurityScope, allowUnknown: boolean): PipelineStage[] {
  return [
    { $lookup: { from: TenantModel.collection.name, localField: "tenantId", foreignField: "_id", as: "company", pipeline: [{ $project: { name: 1, legalName: 1, saasInternal: 1, status: 1, saasAccessBlocked: 1 } }] } },
    { $unwind: { path: "$company", preserveNullAndEmptyArrays: allowUnknown } },
    { $match: { $or: [{ "company.saasInternal": { $ne: true } }, { tenantId: asId(scope.ownerTenantId), userId: asId(scope.ownerUserId) }] } },
    ...(allowUnknown ? [] : [{ $match: { "company.status": "ACTIVE", "company.saasAccessBlocked": { $ne: true } } }]),
    { $lookup: { from: UserModel.collection.name, let: { target: "$userId", tenant: "$tenantId" }, as: "account", pipeline: [{ $match: { $expr: { $and: [{ $eq: ["$_id", "$$target"] }, { $eq: ["$tenantId", "$$tenant"] }] } } }, { $project: { fullName: 1, email: 1, isActive: 1, saasAccessBlocked: 1, role: 1 } }] } },
    { $unwind: { path: "$account", preserveNullAndEmptyArrays: allowUnknown } },
    ...(allowUnknown ? [] : [{ $match: { "account.isActive": true, "account.saasAccessBlocked": { $ne: true } } }]),
    { $set: { companyName: { $ifNull: ["$company.legalName", "$company.name", null] }, fullName: { $ifNull: ["$account.fullName", null] }, email: { $ifNull: ["$account.email", null] } } },
  ] as PipelineStage[];
}
function searchMatch(q: string): PipelineStage[] { return q ? [{ $match: { $or: ["companyName", "fullName", "email"].map(key => ({ [key]: { $regex: escapeAccessSearch(q), $options: "i" } })) } }] : []; }
const publicIds = { _id: 0, id: { $toString: "$_id" }, tenantId: { $toString: "$tenantId" }, userId: { $toString: "$userId" }, companyName: 1, fullName: 1, email: 1 };
const pageStages = (page: number) => [{ $skip: (page - 1) * SECURITY_PAGE_SIZE }, { $limit: SECURITY_PAGE_SIZE }];
export function sessionPipeline(input: z.infer<typeof sessionQuery>, scope: SecurityScope, now = new Date()): PipelineStage[] {
  return [
    { $match: { ...activeSessionFilter(now), ...scopeMatch(scope), ...(input.tenantId ? { tenantId: asId(input.tenantId) } : {}), refreshTokenHash: { $ne: "pending" } } },
    { $project: { tenantId: 1, userId: 1, createdAt: 1, lastUsedAt: 1, expiresAt: 1, userAgent: 1 } },
    ...joins(scope, false), ...searchMatch(input.q),
    { $facet: {
      total: [{ $count: "count" }],
      users: [{ $group: { _id: { tenant: "$tenantId", user: "$userId" } } }, { $count: "count" }],
      companies: [{ $group: { _id: "$tenantId" } }, { $count: "count" }],
      items: [{ $sort: { lastUsedAt: -1, _id: -1 } }, ...pageStages(input.page), { $project: { ...publicIds, role: "$account.role", createdAt: 1, lastUsedAt: 1, expiresAt: 1, userAgent: 1 } }],
    } },
  ];
}
const alerts = { $or: [{ kind: "LOGIN_LIMITED" }, { unusualDevice: true }] };
export function eventKindFilter(kind: z.infer<typeof eventQuery>["kind"]): Record<string, unknown> {
  switch (kind) {
    case "SUCCESS": return { kind: "LOGIN_SUCCESS" };
    case "FAILED": return { kind: "LOGIN_FAILED" };
    case "ALERTS": return alerts;
    case "REVOKED": return { kind: "SESSION_REVOKED" };
    case "MFA": return { kind: { $in: ["MFA_ENABLED", "MFA_DISABLED"] } };
    default: return {};
  }
}
const countKind = (kind: string) => ({ $sum: { $cond: [{ $eq: ["$kind", kind] }, 1, 0] } });
export function eventPipeline(input: z.infer<typeof eventQuery>, scope: SecurityScope, now = new Date()): PipelineStage[] {
  return [
    { $match: { ...scopeMatch(scope), at: { $gte: new Date(now.getTime() - input.days * 86400_000), $lte: now }, ...(input.tenantId ? { tenantId: asId(input.tenantId) } : {}) } },
    ...joins(scope, true), ...searchMatch(input.q),
    { $facet: {
      counts: [{ $group: { _id: null, success: countKind("LOGIN_SUCCESS"), failed: countKind("LOGIN_FAILED"), limited: countKind("LOGIN_LIMITED"), revoked: countKind("SESSION_REVOKED"), unusual: { $sum: { $cond: ["$unusualDevice", 1, 0] } } } }],
      bursts: [{ $match: { kind: "LOGIN_FAILED", at: { $gte: new Date(now.getTime() - 15 * 60_000) } } }, { $group: { _id: { tenantId: "$tenantId", userId: "$userId" }, count: { $sum: 1 } } }, { $match: { count: { $gte: 5 } } }, { $count: "count" }],
      total: [{ $match: eventKindFilter(input.kind) }, { $count: "count" }],
      items: [{ $match: eventKindFilter(input.kind) }, { $sort: { at: -1, _id: -1 } }, ...pageStages(input.page), { $project: { ...publicIds, at: 1, kind: 1, device: 1, unusualDevice: 1, reason: 1 } }],
    } },
  ];
}
