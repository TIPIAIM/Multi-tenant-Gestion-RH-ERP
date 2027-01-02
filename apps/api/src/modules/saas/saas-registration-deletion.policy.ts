import { z } from "zod";
import { isAwaitingSubscription, type SaasLicense } from "./saas-policy.js";

export const registrationDeletionSchema = z.object({
  revision: z.number().int().min(0),
  reason: z.string().trim().min(3).max(250),
  confirmNoPayment: z.literal(true),
}).strict();

export const registrationPurgeSchema = z.object({
  revision: z.number().int().min(0),
  confirmationSlug: z.string().trim().min(1).max(100),
  confirmPermanent: z.literal(true),
}).strict();

export function isPurgeableRegistration(tenant: {
  status: string; saasInternal?: boolean; saasLicense?: SaasLicense | null;
  saasRegistrationDeletedAt?: Date | null; saasAccessBlocked?: boolean;
}) {
  return tenant.status === "ARCHIVED" && !tenant.saasInternal && Boolean(tenant.saasRegistrationDeletedAt) &&
    tenant.saasAccessBlocked === true && tenant.saasLicense?.suspended === true &&
    isAwaitingSubscription(tenant.saasLicense) && !tenant.saasLicense?.trialConsumed;
}

export function isUnusedRegistration(tenant: {
  status: string; saasInternal?: boolean; saasLicense?: SaasLicense | null; saasRegistrationDeletedAt?: Date | null;
}) {
  return tenant.status === "ACTIVE" && !tenant.saasInternal && !tenant.saasRegistrationDeletedAt &&
    isAwaitingSubscription(tenant.saasLicense) && !tenant.saasLicense?.trialConsumed;
}

export function registrationDeletionBlock(input: {
  registered: boolean; onlyInitialAdministrator: boolean; protectedPayment: boolean; storageOrder: boolean;
}): string | null {
  if (!input.registered) return "Cette entreprise ne provient pas d'une inscription en libre-service.";
  if (!input.onlyInitialAdministrator) return "Cette entreprise a déjà d'autres comptes ou son administrateur initial a changé.";
  if (input.protectedPayment) return "Un paiement a été déclaré ou confirmé. Traitez-le avant toute suppression de l'inscription.";
  if (input.storageOrder) return "Une commande ou attribution de stockage existe. Cette inscription ne peut pas être supprimée ici.";
  return null;
}
