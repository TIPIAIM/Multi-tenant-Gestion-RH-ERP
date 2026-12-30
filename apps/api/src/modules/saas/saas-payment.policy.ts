import { z } from "zod";
import { saasPaymentMethodSchema } from "./saas-catalog-policy.js";
import { MAX_TOTAL_GNF } from "./saas-pricing.js";

export const ORANGE_MONEY_PROVIDER = "Orange Money";
export function normalizeGuineanMobile(value: string): string | null {
  const compact = value.trim().replace(/[\s-]/g, "");
  const national = compact.replace(/^(?:\+224|00224)/, "");
  return /^6\d{8}$/.test(national) ? national : null;
}

export function orangeMoneyInstructions() {
  const recipient = normalizeGuineanMobile(process.env.SAAS_ORANGE_MONEY_RECIPIENT ?? "");
  return recipient ? { recipient, shortcutEnabled: process.env.SAAS_ORANGE_MONEY_USSD_SHORTCUT_ENABLED === "true" } : null;
}

export const paymentDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(value + "T00:00:00.000Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && date.getTime() <= Date.now();
}, "Date de paiement invalide.").transform(value => new Date(value + "T00:00:00.000Z"));

const revision = z.number().int().min(0);
const amountGnf = z.number().int().min(1).max(MAX_TOTAL_GNF);
const reference = z.string().trim().min(3).max(120);
const payerPhone = z.string().trim().max(30)
  .refine(value => normalizeGuineanMobile(value) !== null, "Saisissez un numéro mobile guinéen valide (9 chiffres).")
  .transform(value => normalizeGuineanMobile(value)!);

export const paymentDeclarationSchema = z.union([
  z.object({ revision, method: z.literal("MOBILE_MONEY"), payerPhone, amountGnf }).strict(),
  // Preserve reference-based declarations and bank transfers from existing clients.
  z.object({ revision, method: saasPaymentMethodSchema, provider: z.string().trim().min(2).max(80),
    reference, amountGnf, paymentDate: paymentDateSchema }).strict(),
]);

export const paymentConfirmationSchema = z.object({
  revision, reference: reference.optional(), paymentDate: paymentDateSchema.optional(),
}).strict();