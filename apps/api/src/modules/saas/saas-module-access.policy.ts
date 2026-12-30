import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";

// Only explicit access opens the sensitive manual backup interface.
// Existing business modules remain available unless the owner revokes them.
export const managedModules = ["backups", "payroll", "trainings", "recruitment", "evaluations", "reports"] as const;
export type ManagedModule = typeof managedModules[number];
export type ModuleAccess = Record<ManagedModule, boolean>;
export type ModuleAccessOverrides = Partial<ModuleAccess>;
export const moduleAccessDefaults: Readonly<ModuleAccess> = Object.freeze({
  backups: false, payroll: true, trainings: true, recruitment: true, evaluations: true, reports: true,
});
export function effectiveModuleAccess(overrides?: ModuleAccessOverrides | null): ModuleAccess {
  return Object.fromEntries(managedModules.map(module => [module, typeof overrides?.[module] === "boolean" ? overrides[module] : moduleAccessDefaults[module]])) as ModuleAccess;
}
export function isManagedModule(value: string): value is ManagedModule {
  return (managedModules as readonly string[]).includes(value);
}
export function isModuleAllowed(module: string, overrides?: ModuleAccessOverrides | null) {
  if (!isManagedModule(module)) return true;
  const value = overrides?.[module];
  return typeof value === "boolean" ? value : moduleAccessDefaults[module];
}
export function assertManagedModuleAccess(module: string, overrides?: ModuleAccessOverrides | null) {
  if (!isModuleAllowed(module, overrides)) throw new AppError("Ce module n'est pas autorisé pour votre entreprise. Contactez le propriétaire de la plateforme.", 403, "SAAS_MODULE_DISABLED");
}
export function managedModuleForApiPath(path: string): ManagedModule | undefined {
  const segment = /^\/api\/v1\/([^/?]+)/i.exec(path)?.[1]?.toLowerCase();
  return segment && isManagedModule(segment) ? segment : undefined;
}
export const moduleAccessQuery = z.object({ q: z.string().trim().max(100).default(""), page: z.coerce.number().int().min(1).max(10000).default(1) }).strict();
export const moduleAccessId = z.string().regex(/^[a-f\d]{24}$/i);
export const moduleAccessChange = z.object({
  module: z.enum(managedModules), enabled: z.boolean(), revision: z.number().int().min(0),
  reason: z.string().trim().min(3).max(250),
}).strict();