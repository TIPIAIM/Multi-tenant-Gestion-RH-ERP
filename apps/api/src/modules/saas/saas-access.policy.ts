import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { existingPasswordSchema } from "../auth/password-policy.js";

export const accessId = z.string().regex(/^[a-f\d]{24}$/i);
export const accessChangeSchema = z.object({ blocked: z.boolean(), revision: z.number().int().min(0), reason: z.string().trim().min(3).max(250), confirm: z.literal(true) }).strict();
export const clientPasswordResetSchema = z.object({
  password: existingPasswordSchema,
  code: z.string().trim().min(1).max(32).optional(),
  reason: z.string().trim().min(3).max(250),
  confirm: z.literal(true),
}).strict();
export const accessUsersSchema = z.object({ q: z.string().trim().max(80).default(""), page: z.coerce.number().int().min(1).max(1000).default(1), state: z.enum(["ALL", "BLOCKED", "ALLOWED", "INACTIVE"]).default("ALL") }).strict();
export type PlatformAccess = { saasAccessBlocked?: boolean; saasAccessRevision?: number };
export const accessState = (value: PlatformAccess) => ({ blocked: value.saasAccessBlocked === true, revision: value.saasAccessRevision ?? 0 });
export const escapeAccessSearch = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function accessRevisionFilter(revision: number) { return revision === 0 ? { $or: [{ saasAccessRevision: 0 }, { saasAccessRevision: { $exists: false } }] } : { saasAccessRevision: revision }; }
export function assertTenantPlatformAccess(tenant: PlatformAccess, expectedRevision?: number) {
  if (tenant.saasAccessBlocked === true) throw new AppError("L'accès à cette entreprise a été bloqué par le propriétaire de la plateforme. Contactez-le pour assistance.", 401, "AUTH_PLATFORM_TENANT_BLOCKED");
  if (expectedRevision !== undefined && (tenant.saasAccessRevision ?? 0) !== expectedRevision) throw new AppError("Les droits de votre entreprise ont changé. Veuillez vous reconnecter.", 401, "AUTH_SESSION_REVOKED");
}
export function assertUserPlatformAccess(user: PlatformAccess) {
  if (user.saasAccessBlocked === true) throw new AppError("Votre accès a été bloqué par le propriétaire de la plateforme. Contactez votre administrateur.", 401, "AUTH_PLATFORM_USER_BLOCKED");
}
