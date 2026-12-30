export const auditModules = ["auth","organisation","agents","tasks","attendance","admin-users","leaves","roadmaps","evaluations","reports","settings","piece-transfers","payroll","trainings","recruitment","backups","files","employment-documents","audit","saas"] as const;
export type AuditModule = typeof auditModules[number];
export const auditRoles = ["TENANT_ADMIN","RH_MANAGER","DIRECTION","SERVICE_MANAGER","AGENT"] as const;
export type AuditActor = { tenantId: string; userId: string; role: string };
const idPattern = /^[a-f0-9]{24}$/i;
const fileKeyPattern = /^[a-f0-9]{64}$/i;
const sensitive = new Set<AuditModule>(["agents","admin-users","evaluations","reports","payroll","backups","files","settings","recruitment","piece-transfers","employment-documents"]);
export type AuditRecord = {
  tenantId: string; actorId: string; actorRole: string; module: AuditModule;
  method: string; route: string; resourceIds: string[]; status: number;
  outcome: "SUCCESS" | "DENIED" | "ERROR"; requestId?: string; occurredAt: Date;
};

export function buildAuditRecord(input: {
  actor?: AuditActor; url: string; route?: unknown; method: string; status: number;
  requestId?: unknown; now?: Date;
}): AuditRecord | null {
  const a = input.actor;
  if (!a || !idPattern.test(a.tenantId) || !idPattern.test(a.userId) || !auditRoles.includes(a.role as typeof auditRoles[number])) return null;
  const segments = input.url.split("?", 1)[0]!.split("/").filter(Boolean);
  if (segments[0]?.toLowerCase() !== "api" || segments[1]?.toLowerCase() !== "v1") return null;
  const module = segments[2]?.toLowerCase() as AuditModule;
  if (!auditModules.includes(module)) return null;
  const method = input.method.toUpperCase();
  if (!["GET","POST","PATCH","PUT","DELETE"].includes(method)) return null;
  if (module === "auth" && !["login","change-password"].includes(segments[3]?.toLowerCase() ?? "")) return null;
  const resourceIds = segments.slice(3).filter(s => idPattern.test(s) || (module === "files" && fileKeyPattern.test(s))).slice(0, 4);
  // Do not collect polling or ordinary catalogue GETs. Record sensitive resource,
  // export, supervision and audit access, and authenticated authorization denials.
  const path = segments.slice(3);
  const listRead = (path.length === 0 && ["agents","admin-users","payroll","evaluations","reports","employment-documents","recruitment","files","backups"].includes(module)) ||
    (module === "recruitment" && path.length === 1 && ["applications","jobs","dashboard"].includes(path[0]!.toLowerCase())) ||
    (module === "piece-transfers" && path.length === 1 && resourceIds.length === 1);
  const denied = input.status === 401 || input.status === 403;
  const specialRead = path.some(s => /^(view|download|file|pdf|exports?|export[.]csv|export[.]json|history|admin|document-marks|documents)$/i.test(s));
  const supervisionJournal = module === "saas" && path.join("/") === "platform/supervision/journal";
  if (method === "GET" && !denied && module !== "audit" && !supervisionJournal &&
    !(sensitive.has(module) && (listRead || specialRead || (resourceIds.length > 0 && module !== "piece-transfers")))) return null;
  // Only the server-declared route template is retained; never a raw URL/query,
  // body, headers, cookies, filenames, personal values or authentication tokens.
  const route = typeof input.route === "string" && input.route.length <= 160 &&
    /^\/[a-zA-Z0-9_/:.-]*$/.test(input.route) ? input.route : "(non résolue)";
  return {
    tenantId: a.tenantId, actorId: a.userId, actorRole: a.role, module, method, route,
    resourceIds: [...new Set(resourceIds)], status: input.status,
    outcome: input.status >= 200 && input.status < 400 ? "SUCCESS" : denied ? "DENIED" : "ERROR",
    ...(typeof input.requestId === "string" && /^[a-f0-9-]{36}$/i.test(input.requestId) ? {requestId:input.requestId} : {}),
    occurredAt: input.now ?? new Date(),
  };
}
