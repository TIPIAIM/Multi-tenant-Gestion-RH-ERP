import { z } from "zod";

export const saasMonthlyPrice = z.number().int().min(1).max(1_000_000_000);
export const saasAccountCapacity = z.number().int().min(1).max(50_000);
const planFields = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300),
  monthlyPriceGnf: saasMonthlyPrice,
  maxUsers: saasAccountCapacity,
  active: z.boolean(),
}).strict();

export const createSaasPlanSchema = planFields.extend({ description: planFields.shape.description.default(""), active: z.boolean().default(true) });
// A partial edit must not reset description, availability, or another omitted field.
export const updateSaasPlanSchema = planFields.partial().refine(value => Object.keys(value).length > 0, "Aucune modification renseignée.");
export type InitialSaasPlan = z.infer<typeof createSaasPlanSchema>;

export const allowedNewSaasPaymentMethods = ["MOBILE_MONEY", "BANK_TRANSFER"] as const;
export const saasPaymentMethodSchema = z.enum(allowedNewSaasPaymentMethods);

export class SaasCatalogError extends Error {
  constructor(message: string) { super(message); this.name = "SaasCatalogError"; }
}

export function commercialPlanNameKey(name: string): string {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Strict, optional configuration. Nothing is written on malformed JSON or duplicate names. */
export function parseInitialSaasPlans(raw?: string): InitialSaasPlan[] | null {
  if (!raw?.trim()) return null;
  if (raw.length > 32_000) throw new SaasCatalogError("Configuration du catalogue initial trop volumineuse.");
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new SaasCatalogError("SAAS_INITIAL_PLANS doit être un tableau JSON valide."); }
  const result = z.array(createSaasPlanSchema).min(1).max(100).safeParse(input);
  if (!result.success) throw new SaasCatalogError("SAAS_INITIAL_PLANS contient une offre invalide (nom, tarif GNF ou capacité).");
  const names = new Set(result.data.map(plan => commercialPlanNameKey(plan.name)));
  if (names.size !== result.data.length) throw new SaasCatalogError("Le catalogue initial contient des noms d'offres en double.");
  return result.data;
}
