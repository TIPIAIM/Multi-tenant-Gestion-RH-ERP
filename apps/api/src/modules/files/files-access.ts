import type { Actor, Entry } from "./files.types.js";

// Evaluate the complete grouped reference set: a shared file must never leak
// through a less restricted module or be detached from a protected module.
const hrRead = new Set(["agents", "tasks", "roadmaps", "evaluations", "training", "recruitment"]);
const hrDelete = new Set(["agents", "evaluations", "training", "recruitment"]);
export const FILE_ACCESS_POLICY_VERSION = 2;

type FileScope = Pick<Entry, "modules" | "references">;
function allowed(role: string, entry: FileScope, modules: Set<string>): boolean {
  return role === "TENANT_ADMIN" || (role === "RH_MANAGER" &&
    entry.modules.length > 0 && entry.references.length > 0 &&
    entry.modules.every(module => modules.has(module)) &&
    entry.references.every(ref => modules.has(ref.module)));
}

export const canReadRegistryEntry = (role: string, entry: FileScope) => allowed(role, entry, hrRead);
export const canDeleteRegistryEntry = (role: string, entry: FileScope) => allowed(role, entry, hrDelete);
export const canReadRegistryModule = (role: string, module: string) =>
  role === "TENANT_ADMIN" || (role === "RH_MANAGER" && hrRead.has(module));

// Old or administrator-generated archives/history may contain unrestricted data.
// Only an administrator can see those; HR sees its own policy-scoped operations.
export function fileHistoryScope(actor: Actor) {
  return actor.role === "TENANT_ADMIN" ? { tenantId: actor.tenantId } : {
    tenantId: actor.tenantId, actorId: actor.userId,
    actorRole: "RH_MANAGER", accessPolicyVersion: FILE_ACCESS_POLICY_VERSION,
  };
}
