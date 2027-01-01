import { createHash } from "node:crypto";
import { z } from "zod";
import type { PlatformSettings } from "./saas-platform-settings.policy.js";

export const requestScopes = ["ACCOUNT", "WORKSPACE"] as const;
export const requestKinds = ["ACCESS", "EXPORT", "RECTIFICATION", "ERASURE", "RESTRICTION"] as const;
export const requestStates = ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO", "COMPLETED", "DECLINED", "CANCELLED"] as const;
export type RequestScope = typeof requestScopes[number];
export type RequestKind = typeof requestKinds[number];
export type RequestState = typeof requestStates[number];
export const openStates: RequestState[] = ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO"];
export const evidenceKinds = ["TERMS_ACCEPTED", "PRIVACY_ACKNOWLEDGED", "COMMERCIAL_OPT_IN", "COMMERCIAL_OPT_OUT"] as const;
export type EvidenceKind = typeof evidenceKinds[number];
const boundedText = (max: number) => z.string().trim().max(max).refine(value => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), "Caractères de contrôle interdits.");
export const complianceId = z.string().regex(/^[a-f\d]{24}$/i);
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
export const acknowledgmentSchema = z.object({ document: z.enum(["TERMS", "PRIVACY"]), version: z.number().int().positive(), digest: z.string().regex(/^[a-f\d]{64}$/), confirm: z.literal(true) }).strict();
export const commercialPreferenceSchema = z.object({ revision, enabled: z.boolean(), confirm: z.literal(true) }).strict();
export const createPrivacyRequestSchema = z.object({ scope: z.enum(requestScopes), kind: z.enum(requestKinds), message: boundedText(600).default("") }).strict();
export const requestQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), status: z.enum(["ALL", ...requestStates]).default("ALL"), review: z.enum(["0", "1"]).default("0") }).strict();
export const requestTransitionSchema = z.object({ revision, status: z.enum(["IN_REVIEW", "NEEDS_INFO", "COMPLETED", "DECLINED"]), message: boundedText(600).default("") }).strict().superRefine((value, ctx) => { if (value.status !== "IN_REVIEW" && value.message.length < 3) ctx.addIssue({ code: "custom", path: ["message"], message: "Précisez la réponse au demandeur." }); });
export const requesterTransitionSchema = z.discriminatedUnion("action", [z.object({ revision, action: z.literal("cancel") }).strict(), z.object({ revision, action: z.literal("respond"), message: boundedText(600).refine(value => value.length >= 3) }).strict()]);
export const compliancePageSchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).strict();
export const retentionReviewSchema = z.object({ revision, confirm: z.literal(true) }).strict();
export function canManageRequest(current: RequestState, next: RequestState) {
  if (current === next || !openStates.includes(current)) return false;
  if (current === "SUBMITTED") return next === "IN_REVIEW" || next === "NEEDS_INFO";
  if (current === "IN_REVIEW") return next === "NEEDS_INFO" || next === "COMPLETED" || next === "DECLINED";
  return next === "IN_REVIEW" || next === "DECLINED" || next === "COMPLETED";
}
export function canRequesterTransition(current: RequestState, action: "cancel" | "respond") { return action === "cancel" ? openStates.includes(current) : current === "NEEDS_INFO"; }
export function documentEvidence(document: PlatformSettings["terms"], kind: "TERMS" | "PRIVACY") {
  if (!document) return null;
  const digest = createHash("sha256").update(JSON.stringify([kind, document.version, document.title, document.body, document.publishedAt])).digest("hex");
  return { ...document, digest };
}
export function evidenceMatches(document: ReturnType<typeof documentEvidence>, input: z.infer<typeof acknowledgmentSchema>) {
  return Boolean(document && document.version === input.version && document.digest === input.digest);
}
export const reviewCutoff = (days: number, now = new Date()) => new Date(now.getTime() - days * 86400000);
export const privacyAuditActions = ["PRIVACY_TERMS_ACCEPTED", "PRIVACY_POLICY_ACKNOWLEDGED", "PRIVACY_COMMERCIAL_PREFERENCE", "PRIVACY_REQUEST_CREATED", "PRIVACY_REQUEST_UPDATED", "PRIVACY_ACCOUNT_EXPORTED", "PRIVACY_RETENTION_REVIEWED", "PLATFORM_TERMS_PUBLISHED", "PLATFORM_PRIVACY_PUBLISHED", "PLATFORM_RETENTION_UPDATED"] as const;
