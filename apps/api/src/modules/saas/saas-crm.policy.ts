import { z } from "zod";
import { prospectSources, prospectStages, relationshipStates, ticketCategories, ticketPriorities, ticketStatuses, type Relationship, type SupportTicket } from "./saas-crm.models.js";

export const crmId = z.string().regex(/^[a-f\d]{24}$/i);
const text = (max: number) => z.string().trim().max(max);
const followUpDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}).transform(value => new Date(value + "T00:00:00.000Z"));
export const followUpInput = followUpDate.nullable();
const contactFields = {
  companyName: text(180).min(2), contactName: text(120).default(""),
  email: text(180).refine(value => !value || z.email().safeParse(value).success, "Adresse e-mail invalide.").default(""),
  phone: text(40).default(""), source: z.enum(prospectSources), nextFollowUpAt: followUpInput.default(null),
};
const revision = z.number().int().min(0);
export const createRelationshipSchema = z.object({ ...contactFields, tenantId: crmId.optional() }).strict();
export const updateRelationshipSchema = z.object({ ...contactFields, stage: z.enum(prospectStages), relation: z.enum(relationshipStates), relationReason: text(500).default(""), lostReason: text(500).default(""), revision }).strict();
export const linkRelationshipSchema = z.object({ revision, tenantId: crmId }).strict();
export const createActivitySchema = z.object({ revision, kind: z.enum(["CALL", "DEMO", "EMAIL", "MEETING", "NOTE", "RENEWAL"]), description: text(1500).min(3) }).strict();
export const pageSchema = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).strict();
export const relationshipsQuerySchema = pageSchema.extend({ q: text(80).default(""), stage: z.enum(["ALL", ...prospectStages]).default("ALL"), followup: z.enum(["ALL", "DUE", "UPCOMING"]).default("ALL") }).strict();
export const ticketsQuerySchema = pageSchema.extend({ q: text(80).default(""), status: z.enum(["ALL", ...ticketStatuses]).default("ALL"), priority: z.enum(["ALL", ...ticketPriorities]).default("ALL"), unread: z.enum(["0", "1"]).default("0"), assignment: z.enum(["ALL", "MINE", "UNASSIGNED"]).default("ALL") }).strict();
export const createTicketSchema = z.object({ subject: text(160).min(5), category: z.enum(ticketCategories), priority: z.enum(ticketPriorities), body: text(3000).min(10) }).strict();
export const replyTicketSchema = z.object({ revision, body: text(3000).min(2) }).strict();
export const updateTicketSchema = z.object({ revision, status: z.enum(ticketStatuses), priority: z.enum(ticketPriorities) }).strict();
export const rateTicketSchema = z.object({ revision, rating: z.number().int().min(1).max(5), feedback: text(600).default("") }).strict();

export function relationshipTransition(current: Pick<Relationship, "stage" | "tenantId">, input: z.infer<typeof updateRelationshipSchema>) {
  const linked = Boolean(current.tenantId);
  if (linked !== (input.stage === "LINKED")) return "L'association à une entreprise passe uniquement par l'action dédiée et reste conservée.";
  if (!linked && input.relation !== "NORMAL") return "Le suivi de fidélisation est réservé aux entreprises associées.";
  if (input.stage === "LOST" && input.lostReason.length < 3) return "Précisez le motif de perte du prospect.";
  if (input.relation !== "NORMAL" && input.relationReason.length < 3) return "Précisez le motif du risque ou du non-renouvellement.";
  return null;
}

export function ticketReplyStatus(ticket: Pick<SupportTicket, "status">, owner: boolean): SupportTicket["status"] | null {
  if (ticket.status === "RESOLVED") return null;
  if (!owner && ticket.status === "WAITING_CUSTOMER") return "OPEN";
  if (owner && ticket.status === "OPEN") return "IN_PROGRESS";
  return ticket.status;
}
export function ticketStatusAllowed(ticket: Pick<SupportTicket, "status" | "rating">, next: SupportTicket["status"]) {
  return !(ticket.status === "RESOLVED" && ticket.rating != null && next !== "RESOLVED");
}
export function canRateTicket(ticket: Pick<SupportTicket, "status" | "rating">) {
  return ticket.status === "RESOLVED" && ticket.rating == null;
}
export function literalSearch(value: string) { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
export function followUpFilter(value: "ALL" | "DUE" | "UPCOMING", now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const tomorrow = new Date(start.getTime() + 86_400_000);
  if (value === "DUE") return { nextFollowUpAt: { $lt: tomorrow, $type: "date" as const }, stage: { $ne: "LOST" as const } };
  if (value === "UPCOMING") return { nextFollowUpAt: { $gte: tomorrow, $lt: new Date(start.getTime() + 8 * 86_400_000) }, stage: { $ne: "LOST" as const } };
  return {};
}
