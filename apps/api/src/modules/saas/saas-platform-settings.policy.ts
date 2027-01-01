import { z } from "zod";

const text = (max: number) => z.string().trim().max(max).refine(value => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), "Caractères de contrôle interdits.");
const name = (max: number) => text(max).refine(value => value.length >= 2, "Nom requis.");
export const brandSchema = z.object({ displayName: name(100), mark: z.string().trim().regex(/^[\p{L}\p{N}]{2,4}$/u), welcomeMessage: text(300), supportContact: text(200) }).strict();
export const billingSchema = z.object({ issuer: name(180), taxId: text(80), address: text(300), paymentInstructions: text(1200) }).strict();
export const alertsSchema = z.object({ earlyRenewal: z.boolean(), upcomingFollowup: z.boolean() }).strict();
export const pilotsSchema = z.object({ supportImagePreview: z.boolean() }).strict();
export const termsInputSchema = z.object({ title: name(160), body: text(20000).refine(value => value.length >= 50, "Le texte doit contenir au moins 50 caractères.") }).strict();
export const publishedTermsSchema = termsInputSchema.extend({ version: z.number().int().positive(), publishedAt: z.string().datetime() }).strict();
export const retentionSchema = z.object({ closedRequestReviewDays: z.number().int().min(30).max(3650), reviewNote: text(1000) }).strict();
export const configOverridesSchema = z.object({ brand: brandSchema.optional(), billing: billingSchema.optional(), alerts: alertsSchema.optional(), pilots: pilotsSchema.optional(), terms: publishedTermsSchema.optional(), privacy: publishedTermsSchema.optional(), retention: retentionSchema.optional() }).strict();
export type ConfigOverrides = z.infer<typeof configOverridesSchema>;
export type AlertPreferences = z.infer<typeof alertsSchema>;
const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
export const configurationUpdateSchema = z.discriminatedUnion("section", [
  z.object({ revision, section: z.literal("brand"), values: brandSchema }).strict(),
  z.object({ revision, section: z.literal("billing"), values: billingSchema, confirmPublicPaymentInstructions: z.literal(true) }).strict(),
  z.object({ revision, section: z.literal("alerts"), values: alertsSchema }).strict(),
  z.object({ revision, section: z.literal("pilots"), values: pilotsSchema }).strict(),
  z.object({ revision, section: z.literal("terms"), values: termsInputSchema, confirmPublication: z.literal(true) }).strict(),
  z.object({ revision, section: z.literal("privacy"), values: termsInputSchema, confirmPublication: z.literal(true) }).strict(),
  z.object({ revision, section: z.literal("retention"), values: retentionSchema }).strict(),
]);
export type ConfigurationUpdate = z.infer<typeof configurationUpdateSchema>;
export const configHistoryQuery = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) }).strict();
export const configHistoryRevision = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const envText = (name: string, max: number) => (process.env[name] ?? "").trim().slice(0, max);
export function defaultPlatformSettings() {
  return {
    brand: { displayName: "RH Plateforme", mark: "RH", welcomeMessage: "", supportContact: envText("SAAS_SUPPORT_CONTACT", 200) },
    billing: { issuer: envText("SAAS_RECEIPT_ISSUER", 180) || "RH Plateforme", taxId: envText("SAAS_ISSUER_NIF", 80), address: envText("SAAS_ISSUER_ADDRESS", 300), paymentInstructions: envText("SAAS_PAYMENT_INSTRUCTIONS", 1200) },
    alerts: { earlyRenewal: true, upcomingFollowup: true }, pilots: { supportImagePreview: true }, terms: null as z.infer<typeof publishedTermsSchema> | null,
    privacy: null as z.infer<typeof publishedTermsSchema> | null, retention: { closedRequestReviewDays: 365, reviewNote: "" },
  };
}
export type PlatformSettings = ReturnType<typeof defaultPlatformSettings> & { revision: number };
export function resolvePlatformSettings(overrides: ConfigOverrides, revision = 0): PlatformSettings {
  return { ...defaultPlatformSettings(), ...configOverridesSchema.parse(overrides), revision } as PlatformSettings;
}
export function nextPlatformOverrides(overrides: ConfigOverrides, current: PlatformSettings, input: ConfigurationUpdate, now: Date): ConfigOverrides {
  if (input.section === "terms") return { ...overrides, terms: { ...input.values, version: (current.terms?.version ?? 0) + 1, publishedAt: now.toISOString() } };
  if (input.section === "privacy") return { ...overrides, privacy: { ...input.values, version: (current.privacy?.version ?? 0) + 1, publishedAt: now.toISOString() } };
  return configOverridesSchema.parse({ ...overrides, [input.section]: input.values });
}
// Do not allow configuration to silence critical renewal, payment, support, risk or contract alerts.
export function hiddenAlertVariants(preferences: AlertPreferences): string[] {
  return [...(!preferences.earlyRenewal ? ["RENEWAL_30"] : []), ...(!preferences.upcomingFollowup ? ["FOLLOWUP_UPCOMING"] : [])];
}
export function publicPlatformSettings(settings: PlatformSettings) {
  return { displayName: settings.brand.displayName, mark: settings.brand.mark, welcomeMessage: settings.brand.welcomeMessage,
    supportImagePreview: settings.pilots.supportImagePreview,
    terms: settings.terms ? { title: settings.terms.title, version: settings.terms.version, publishedAt: settings.terms.publishedAt } : null };
}
