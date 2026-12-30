import { modulePath } from "../../config/module-path";

export const managedModules = ["dashboard", "organisation", "agents", "users", "files", "piece-transfers", "tasks", "roadmaps", "payroll", "attendance", "leaves", "reports", "evaluations", "attestations", "certificats", "trainings", "recruitment", "settings", "audit", "backups", "abonnement"] as const;
export type ManagedModule = typeof managedModules[number];
export type ModuleAccess = Record<ManagedModule, boolean>;
export function isModuleAllowedForPath(path: string, access?: Partial<ModuleAccess> | null): boolean {
  const module = modulePath(path).slice(1) as ManagedModule;
  if (!managedModules.includes(module)) return true;
  // Fail closed for manual backups, including while the account query is unavailable.
  return module === "backups" ? access?.backups === true : access?.[module] !== false;
}
export function isFeatureAllowed(feature: string, access?: Partial<ModuleAccess> | null): boolean {
  const path = feature === "training" ? "/trainings" : feature === "leave" ? "/leaves" : "/" + feature;
  return isModuleAllowedForPath(path, access);
}
