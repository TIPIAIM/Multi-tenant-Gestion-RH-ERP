import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";

// Only explicit access opens the sensitive manual backup interface.
// Existing business modules remain available unless the owner revokes them.
export const managedModules = ["dashboard", "organisation", "agents", "users", "files", "piece-transfers", "tasks", "roadmaps", "payroll", "attendance", "leaves", "reports", "evaluations", "attestations", "certificats", "trainings", "recruitment", "settings", "audit", "backups", "abonnement"] as const;
export type ManagedModule = typeof managedModules[number];
export type ModuleAccess = Record<ManagedModule, boolean>;
export type ModuleAccessOverrides = Partial<ModuleAccess>;
export const moduleAccessDefaults: Readonly<ModuleAccess> = Object.freeze({
  dashboard: true, organisation: true, agents: true, users: true, files: true, "piece-transfers": true, tasks: true, roadmaps: true,
  payroll: true, attendance: true, leaves: true, reports: true, evaluations: true, attestations: true, certificats: true, trainings: true,
  recruitment: true, settings: true, audit: true, backups: false, abonnement: true,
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
  const route = path.split("?")[0]!.replace(/\/+$/, "").toLowerCase();
  // Branding and published feature settings are needed for authentication and every workspace.
  if (route === "/api/v1/settings/public") return undefined;
  // The SaaS account status, owner control plane and independent support/service
  // routes must never be disabled along with the customer billing interface.
  if (/^\/api\/v1\/saas\/(?:invoices|subscription|subscription-options)(?:\/|$)/.test(route)) return "abonnement";
  const segment = /^\/api\/v1\/([^/]+)/.exec(route)?.[1];
  if (segment === "admin-users") return "users";
  return segment && isManagedModule(segment) ? segment : undefined;
}
export const moduleAccessQuery = z.object({ q: z.string().trim().max(100).default(""), page: z.coerce.number().int().min(1).max(10000).default(1) }).strict();
export const moduleAccessId = z.string().regex(/^[a-f\d]{24}$/i);
export const moduleAccessChange = z.object({
  module: z.enum(managedModules), enabled: z.boolean(), revision: z.number().int().min(0),
  reason: z.string().trim().min(3).max(250),
}).strict();
