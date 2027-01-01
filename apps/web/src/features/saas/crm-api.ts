import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { saasPost, saasPatch, type LicenseStatus } from "./saas-api";

export const stages = { NEW: "Nouveau", CONTACTED: "Contacté", DEMO: "Démonstration", PROPOSAL: "Proposition", NEGOTIATION: "Négociation", LINKED: "Entreprise associée", LOST: "Sans suite" } as const;
export const sources = { REFERRAL: "Recommandation", DIRECT: "Prospection directe", WEB: "Site / Internet", EVENT: "Événement", OTHER: "Autre" } as const;
export const relations = { NORMAL: "Suivi normal", AT_RISK: "À risque", NON_RENEWAL: "Non-renouvellement envisagé" } as const;
export const activities = { CALL: "Appel", DEMO: "Démonstration", EMAIL: "E-mail", MEETING: "Rendez-vous", NOTE: "Note", RENEWAL: "Relance", CREATED: "Création", UPDATED: "Modification", LINKED: "Association" } as const;
export const ticketStatuses = { OPEN: "Ouvert", IN_PROGRESS: "En cours", WAITING_CUSTOMER: "Attente du client", RESOLVED: "Résolu" } as const;
export const priorities = { NORMAL: "Normale", HIGH: "Haute" } as const;
export const categories = { SUBSCRIPTION: "Abonnement", PAYMENT: "Paiement", TECHNICAL: "Difficulté technique", TRAINING: "Formation", OTHER: "Autre" } as const;
export type Stage = keyof typeof stages;
export type Source = keyof typeof sources;
export type Relation = keyof typeof relations;
export type ActivityKind = keyof typeof activities;
export type TicketStatus = keyof typeof ticketStatuses;
export type Priority = keyof typeof priorities;
export type Category = keyof typeof categories;
export type ContactFields = { companyName: string; contactName: string; email: string; phone: string; source: Source; nextFollowUpAt: string | null };
export type Relationship = ContactFields & {
  id: string; stage: Stage; tenantId: string | null; relation: Relation; relationReason: string; lostReason: string;
  lastActivityAt: string; updatedAt: string; createdAt: string; revision: number;
  linkedTenant: { name: string; status: string; licenseStatus: LicenseStatus; awaitingSubscription: boolean; planName: string | null; endsAt: string | null } | null;
};
export type TenantOption = { id: string; name: string; slug: string; contactEmail: string; contactPhone: string; status: LicenseStatus; awaitingSubscription: boolean; linked: boolean };
export type CrmActivity = { id: string; kind: ActivityKind; description: string; createdAt: string };
export type Ticket = { id: string; tenantId: string; companyName: string; reference: string; subject: string; category: Category; priority: Priority; status: TicketStatus; revision: number; lastMessageAt: string; createdAt: string; resolvedAt: string | null; rating: number | null; feedback: string; ratedAt: string | null; unread?: boolean; assigned?: boolean; assigneeKey?: string | null; assigneeName?: string | null; assignedAt?: string | null; firstReplyAt?: string | null; attachmentCount?: number };
export type SupportAttachment = { id: string; name: string; mime: string; size: number };
export type TicketMessage = { id: string; author: "CUSTOMER" | "SUPPORT"; body: string; createdAt: string; attachments?: SupportAttachment[] };
export type SupportSummary = { open: number; pending: number; high: number; unread: number; unassigned: number; resolved: number; rated: number; satisfaction: number | null; firstReplyMs: number | null; resolutionMs: number | null; firstReplySamples: number };
export type CrmOverview = { stages: Partial<Record<Stage, number>>; due: number; upcoming: number; atRisk: number; linkedPaying: number; nonRenewal: number; openTickets: number; resolvedTickets: number; rated: number; satisfaction: number | null; historicalPaying: number; repeatPaying: number; renewals: number };
export type Page<T> = { items: T[]; total: number; page: number; limit: number };
export const crmRoot = "/platform/crm";
export const supportRoot = "/support/tickets";
export function supportPayload(body: unknown, files: File[]) { if (!files.length) return body; const data = new FormData(); data.append("payload", JSON.stringify(body)); for (const file of files) data.append("files", file); return data; }
export async function crmCreate(path: string, body: unknown) {
  const result = await saasPost(path, body);
  const id: unknown = result.data?.data?.id;
  if (typeof id !== "string") throw new Error("Identifiant indisponible");
  return id;
}
export const crmPost = saasPost;
export const crmPatch = saasPatch;
export function useCrmAction() {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  async function run(action: () => Promise<unknown>, message: string) {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setNotice(null);
    try { await action(); await Promise.all([client.invalidateQueries({ queryKey: ["saas", "crm"] }), client.invalidateQueries({ queryKey: ["saas", "alerts"] })]); setNotice({ error: false, text: message }); return true; }
    catch (error) {
      const response = (error as { response?: { status?: number; data?: { error?: { message?: string } } } })?.response;
      if (response?.status === 409) await client.invalidateQueries({ queryKey: ["saas", "crm"] });
      setNotice({ error: true, text: response?.data?.error?.message ?? "Opération impossible. Veuillez réessayer." }); return false;
    } finally { lock.current = false; setBusy(false); }
  }
  return { busy, notice, setNotice, run };
}
export const dateInput = (date?: string | null) => date?.slice(0, 10) ?? "";
export const isDue = (date?: string | null) => !!date && date.slice(0, 10) <= new Date().toISOString().slice(0, 10);
