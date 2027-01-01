import { z } from "zod";

export const contractId = z.string().regex(/^[a-f\d]{24}$/i);
export const contractKinds = ["SUBSCRIPTION", "VIP", "AMENDMENT"] as const;
export type ContractKind = typeof contractKinds[number];
export type ContractStatus = "DRAFT" | "PUBLISHED" | "WITHDRAWN";
export const CONTRACT_PAGE_SIZE = 15;
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && value >= "1900-01-01" && value <= "2200-12-31";
}, "Date contractuelle invalide.");
const plainText = (max: number) => z.string().trim().max(max).refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), "Caractères non autorisés.");
const content = {
  title: plainText(120).refine(v => v.length >= 3, "Intitulé requis."), startsOn: date, endsOn: date.nullable(),
  clauses: plainText(12000), issuerRepresentative: plainText(120), clientRepresentative: plainText(120),
};
export type ContractContent = z.infer<ReturnType<typeof contentSchema>>;
function contentSchema() { return z.object(content); }
export function validContractDates(kind: ContractKind, startsOn: string, endsOn: string | null) {
  return (kind !== "SUBSCRIPTION" || endsOn !== null) && (endsOn === null || endsOn > startsOn);
}
export const createContractSchema = z.object({ ...content, kind: z.enum(contractKinds), invoiceId: contractId.optional(), parentId: contractId.optional() }).strict().superRefine((v, ctx) => {
  if ((v.kind === "SUBSCRIPTION") !== Boolean(v.invoiceId) || (v.kind === "AMENDMENT") !== Boolean(v.parentId)) ctx.addIssue({ code: "custom", message: "Source contractuelle invalide." });
  if (!validContractDates(v.kind, v.startsOn, v.endsOn)) ctx.addIssue({ code: "custom", path: ["endsOn"], message: "La date de fin doit suivre le début ; elle est obligatoire pour un abonnement." });
});
export const editContractSchema = z.object({ ...content, revision: z.number().int().min(0) }).strict();
export const contractTransitionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("publish"), revision: z.number().int().min(0), confirmReview: z.literal(true) }).strict(),
  z.object({ action: z.literal("withdraw"), revision: z.number().int().min(0), reason: plainText(250).refine(v => v.length >= 3, "Motif requis.") }).strict(),
]);
export const contractListSchema = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1), q: z.string().trim().max(80).default(""), status: z.enum(["ALL", "DRAFT", "PUBLISHED", "WITHDRAWN", "DUE", "EXPIRED"]).default("ALL") }).strict();
export const customerContractListSchema = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) }).strict();

export const dayKey = (value: Date | string) => new Date(value).toISOString().slice(0, 10);
export const literalSearch = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const customerContractScope = (tenantId: string) => ({ tenantId, publishedAt: { $type: "date" as const }, status: { $in: ["PUBLISHED", "WITHDRAWN"] as ContractStatus[] } });
export function contractExpiry(row: { status: ContractStatus; startsOn: string; endsOn: string | null }, now = new Date()) {
  if (row.status !== "PUBLISHED") return null;
  const today = dayKey(now), horizon = dayKey(new Date(now.getTime() + 30 * 86400000));
  if (row.endsOn && row.endsOn < today) return "EXPIRED";
  if (row.startsOn > today) return "UPCOMING";
  if (!row.endsOn) return "NO_END";
  return row.endsOn <= horizon ? "DUE" : "CURRENT";
}
export function ownerContractFilter(status: z.infer<typeof contractListSchema>["status"], now = new Date()): { status?: ContractStatus; startsOn?: { $lte: string }; endsOn?: { $type?: "string"; $gte?: string; $lte?: string; $lt?: string } } {
  const today = dayKey(now), horizon = dayKey(new Date(now.getTime() + 30 * 86400000));
  if (status === "DUE") return { status: "PUBLISHED", startsOn: { $lte: today }, endsOn: { $gte: today, $lte: horizon } };
  if (status === "EXPIRED") return { status: "PUBLISHED", endsOn: { $type: "string", $lt: today } };
  return status === "ALL" ? {} : { status };
}
export function mayPublishContract(status: ContractStatus, clauses: string) { return status === "DRAFT" && clauses.trim().length >= 20; }
