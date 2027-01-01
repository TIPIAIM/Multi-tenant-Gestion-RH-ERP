import { z } from "zod";
import { Types } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import type { SupportTicket } from "./saas-crm.models.js";
import { crmId } from "./saas-crm.policy.js";

export const MAX_SUPPORT_FILE_SIZE = 1024 * 1024;
export const MAX_SUPPORT_FILES_PER_MESSAGE = 2;
export const MAX_SUPPORT_FILES_PER_TICKET = 10;
export const supportReadSchema = z.object({ messageId: crmId }).strict();
export const assignmentSchema = z.object({ revision: z.number().int().min(0), assigneeKey: z.string().regex(/^[a-f\d]{24}:[a-f\d]{24}$/i).transform(s => s.toLowerCase()).nullable() }).strict();
export function messageFields(owner: boolean) { return owner ? { incoming: "lastCustomerMessageId", read: "supportReadMessageId" } as const : { incoming: "lastSupportMessageId", read: "customerReadMessageId" } as const; }
export function ticketUnread(ticket: SupportTicket, owner: boolean) { const keys = messageFields(owner); return Boolean(ticket[keys.incoming] && String(ticket[keys.incoming]) !== String(ticket[keys.read] ?? "")); }
export function unreadExpression(owner: boolean) { const { incoming, read } = messageFields(owner); return { $and: [{ $ne: [{ $ifNull: [`$${incoming}`, null] }, null] }, { $ne: [{ $ifNull: [`$${incoming}`, null] }, { $ifNull: [`$${read}`, null] }] }] }; }
export function incomingFields(owner: boolean, messageId: Types.ObjectId, ticket: SupportTicket, now: Date) { return owner ? { lastSupportMessageId: messageId, ...(ticket.lastCustomerMessageId ? { supportReadMessageId: ticket.lastCustomerMessageId } : {}), ...(ticket.trackingFromCreation && !ticket.firstReplyAt ? { firstReplyAt: now } : {}) } : { lastCustomerMessageId: messageId, ...(ticket.lastSupportMessageId ? { customerReadMessageId: ticket.lastSupportMessageId } : {}) }; }
export function assignmentAllowed(current: string | null | undefined, next: string | null, self: string, isOwner: boolean) { return isOwner || (next === self && (!current || current === self)) || (next === null && current === self); }
export function detectSupportMime(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (bytes.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return null;
}
export function safeSupportFileName(original: string, mime: string) {
  const suffix = mime === "image/png" ? ".png" : mime === "image/jpeg" ? ".jpg" : mime === "image/webp" ? ".webp" : ".pdf";
  const base = (original.split(/[\\/]/).pop() ?? "document").replace(/\.[^.]*$/, "").normalize("NFKC").replace(/[^\p{L}\p{N} ._-]/gu, "_").replace(/^\.+/, "").trim().slice(0, 100);
  return (base || "document") + suffix;
}
export function validateSupportFiles(files: { buffer: Buffer; originalname: string; size: number }[]) {
  if (files.length > MAX_SUPPORT_FILES_PER_MESSAGE) throw new AppError("Deux pièces jointes maximum par message.", 400, "SAAS_SUPPORT_FILE_LIMIT");
  return files.map(file => {
    const mime = detectSupportMime(file.buffer);
    if (!mime || file.size !== file.buffer.length || file.size > MAX_SUPPORT_FILE_SIZE) throw new AppError("Seuls les fichiers PNG, JPEG, WebP et PDF de 1 Mo maximum sont autorisés.", 400, "SAAS_SUPPORT_FILE_INVALID");
    return { id: new Types.ObjectId(), name: safeSupportFileName(file.originalname, mime), mime, size: file.size, content: file.buffer };
  });
}
