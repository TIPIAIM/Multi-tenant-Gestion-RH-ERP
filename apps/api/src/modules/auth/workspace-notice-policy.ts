import { Types } from "mongoose";
import { hasPermission, type Permission } from "./permissions.js";
import type { UserRole } from "../users/user.types.js";
import type { TenantSettingsPayload } from "../settings/settings.types.js";

type ModuleConfig = { permission?: Permission; feature?: keyof TenantSettingsPayload["featureFlags"]; scoped?: boolean; personal?: boolean };
export const noticeModules = {
  tasks: { permission: "TASK_VIEW", feature: "tasks", scoped: true },
  attendance: { permission: "ATTENDANCE_VIEW", feature: "attendance", scoped: true, personal: true },
  leaves: { permission: "LEAVE_VIEW", feature: "leave", scoped: true, personal: true },
  evaluations: { permission: "EVALUATION_VIEW", feature: "evaluations", scoped: true, personal: true },
  roadmaps: { permission: "ROADMAP_VIEW", feature: "roadmaps", scoped: true, personal: true },
  trainings: { permission: "TRAINING_VIEW", feature: "training", scoped: true, personal: true },
  reports: { permission: "REPORT_VIEW", feature: "reports", scoped: true },
  agents: { permission: "AGENT_VIEW", feature: "agents", scoped: true },
  organisation: { permission: "ORG_VIEW" },
  users: { permission: "USER_VIEW" },
  payroll: { permission: "PAYROLL_VIEW", feature: "payroll", personal: true },
  recruitment: { permission: "RECRUITMENT_VIEW", feature: "recruitment" },
  attestations: { feature: "documents", personal: true },
  certificats: { feature: "documents", personal: true },
  settings: { permission: "SETTINGS_VIEW" },
  files: { permission: "FILES_VIEW" },
  backups: { permission: "BACKUP_MANAGE" },
} satisfies Record<string, ModuleConfig>;
export type NoticeModule = keyof typeof noticeModules;
type Resource = NoticeModule | "employment-documents";
type Action = readonly [method: string, route: string, title: string];
const actions: Partial<Record<Resource, readonly Action[]>> = {
  tasks: [
    ["POST", "/", "Nouvelle tâche créée"], ["PATCH", "/:id", "Tâche modifiée"],
    ["PATCH", "/:id/progress", "Progression d’une tâche mise à jour"],
    ["PATCH", "/:id/kpis/:kpiId/value", "Indicateur de tâche renseigné"],
    ["POST", "/:id/kpis/:kpiId/file", "Pièce d’un indicateur ajoutée"],
    ["POST", "/:id/comments", "Nouveau commentaire sur une tâche"],
  ],
  attendance: [
    ["POST", "/check-in", "Arrivée enregistrée"], ["POST", "/check-out", "Départ enregistré"],
    ["POST", "/manual", "Pointage manuel ajouté"], ["PATCH", "/:id", "Pointage corrigé"], ["DELETE", "/:id", "Pointage supprimé"],
  ],
  leaves: [
    ["POST", "/requests", "Demande de congé ou d’absence créée"], ["PATCH", "/requests/:id", "Demande modifiée"],
    ["POST", "/requests/:id/submit", "Demande de congé ou d’absence soumise"],
    ["POST", "/requests/:id/manager-review", "Décision du responsable enregistrée"],
    ["POST", "/requests/:id/rh-review", "Avis RH enregistré"], ["POST", "/requests/:id/final-review", "Décision finale enregistrée"],
    ["POST", "/requests/:id/cancel", "Demande annulée"], ["PUT", "/balances", "Solde de congés mis à jour"],
  ],
  roadmaps: [
    ["POST", "/", "Feuille de route créée"], ["PATCH", "/:id", "Feuille de route modifiée"],
    ["DELETE", "/:id", "Feuille de route supprimée"], ["POST", "/:id/submit", "Feuille de route soumise"],
    ["POST", "/:id/approve", "Feuille de route approuvée"], ["POST", "/:id/return", "Feuille de route retournée"],
    ["POST", "/:id/close", "Feuille de route clôturée"], ["POST", "/:id/items/:itemId/kpi", "Indicateur de feuille de route renseigné"],
    ["POST", "/:id/items/:itemId/review", "Indicateur de feuille de route évalué"],
  ],
  evaluations: [
    ["POST", "/", "Évaluation créée"], ["PATCH", "/:id", "Évaluation modifiée"], ["DELETE", "/:id", "Évaluation supprimée"],
    ["POST", "/:id/recompute", "Évaluation recalculée"], ["POST", "/:id/self-review", "Autoévaluation soumise"],
    ["POST", "/:id/manager-review", "Évaluation du responsable enregistrée"], ["POST", "/:id/hr-validation", "Évaluation validée par les RH"],
  ],
  trainings: [
    ["POST", "/courses", "Formation créée"], ["PUT", "/courses/:id", "Formation modifiée"],
    ["POST", "/sessions", "Session de formation créée"], ["PUT", "/sessions/:id", "Session de formation modifiée"],
    ["POST", "/sessions/:id/status", "Statut d’une session modifié"], ["POST", "/sessions/:id/enrollments", "Inscription à une formation"],
    ["POST", "/enrollments/:id/review", "Décision d’inscription enregistrée"], ["POST", "/enrollments/:id/cancel", "Inscription annulée"],
    ["PUT", "/enrollments/:id/feedback", "Retour sur une formation enregistré"], ["POST", "/needs", "Besoin de formation déclaré"],
    ["POST", "/needs/:id/review", "Besoin de formation examiné"], ["PUT", "/needs/:id/impact", "Impact de formation renseigné"],
    ["POST", "/enrollments/:id/confirm", "Inscription confirmée"], ["PUT", "/enrollments/:id/external-result", "Résultat de formation enregistré"],
    ["POST", "/offers", "Offre de formation ajoutée"],
  ],
  reports: [
    ["POST", "/generate", "Rapport généré"], ["PATCH", "/:id", "Rapport modifié"], ["DELETE", "/:id", "Rapport supprimé"],
    ["POST", "/:id/recompute", "Rapport recalculé"], ["POST", "/:id/validate", "Rapport validé"], ["POST", "/:id/archive", "Rapport archivé"],
  ],
  agents: [
    ["POST", "/", "Nouvel agent enregistré"], ["PATCH", "/:id", "Dossier agent mis à jour"], ["DELETE", "/:id", "Agent supprimé"],
    ["POST", "/:id/documents", "Document agent ajouté"], ["DELETE", "/:id/documents/:documentId", "Document agent supprimé"],
    ["PATCH", "/:id/documents/:documentId/restore", "Document agent restauré"], ["POST", "/:id/history", "Historique agent mis à jour"],
  ],
  organisation: [["POST", "/", "Unité organisationnelle créée"], ["PATCH", "/:id", "Unité organisationnelle modifiée"], ["DELETE", "/:id", "Unité organisationnelle supprimée"]],
  users: [["POST", "/", "Compte utilisateur créé"], ["PATCH", "/:id", "Compte utilisateur modifié"], ["PATCH", "/:id/status", "Statut utilisateur modifié"], ["PATCH", "/:id/toggle-active", "Statut utilisateur modifié"], ["DELETE", "/:id", "Compte utilisateur supprimé"]],
  payroll: [["POST", "/", "Bulletin de paie créé"], ["PATCH", "/:id", "Bulletin de paie modifié"], ["POST", "/:id/transition", "Statut du bulletin de paie modifié"], ["POST", "/:id/share", "Bulletin de paie partagé"]],
  recruitment: [
    ["POST", "/jobs", "Offre de recrutement créée"], ["PUT", "/jobs/:id", "Offre de recrutement modifiée"],
    ["POST", "/jobs/:id/status", "Statut d’une offre modifié"], ["POST", "/applications", "Candidature ajoutée"],
    ["PUT", "/applications/:id", "Candidature modifiée"], ["POST", "/applications/:id/stage", "Étape de candidature modifiée"],
    ["POST", "/applications/:id/notes", "Note de candidature ajoutée"], ["POST", "/applications/:id/anonymize", "Candidature anonymisée"],
    ["POST", "/applications/:id/interviews", "Entretien programmé"], ["PUT", "/applications/:id/interviews/:interviewId", "Entretien modifié"],
    ["POST", "/interviews/:id/result", "Résultat d’entretien enregistré"],
  ],
  "employment-documents": [["POST", "/", "Document RH délivré"], ["POST", "/:id/share", "Document RH partagé"]],
  settings: [["POST", "/publish", "Configuration publiée"]],
  files: [["POST", "/pending/:id/retry", "Traitement d’un fichier relancé"], ["DELETE", "/:key", "Fichier supprimé"]],
  backups: [["POST", "/", "Sauvegarde créée"], ["POST", "/import", "Sauvegarde importée"], ["POST", "/:id/restore", "Sauvegarde restaurée"], ["DELETE", "/:id", "Sauvegarde supprimée"]],
};

export const globalRole = (role: UserRole) => role === "TENANT_ADMIN" || role === "RH_MANAGER";
export const hierarchicalRole = (role: UserRole) => role === "DIRECTION" || role === "SERVICE_MANAGER";
export function isNoticeResource(resource: string): resource is Resource {
  return Object.hasOwn(actions, resource);
}
export function matchNoticeAction(resource: Resource, method: string, route: unknown) {
  return actions[resource]?.find(([verb, path]) => verb === method && path === route);
}
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};
function objectId(value: unknown): Types.ObjectId | undefined {
  return value instanceof Types.ObjectId ? value : typeof value === "string" && /^[a-f\d]{24}$/i.test(value) ? new Types.ObjectId(value) : undefined;
}
export type NoticeTarget = { directionId?: Types.ObjectId; serviceId?: Types.ObjectId; recipientAgentId?: Types.ObjectId; kind?: string; resourceId?: Types.ObjectId; resourceVersion?: Date; resourceKind?: string };
const entities: Partial<Record<Resource, string>> = { tasks: "task", attendance: "attendance", leaves: "leaveRequest", evaluations: "evaluation", roadmaps: "roadmap", reports: "report", agents: "agent", payroll: "payroll", users: "user", organisation: "unit" };

// Read only identifiers from the authorized response; never trust request-body scope or store business contents.
export function noticeTarget(resource: Resource, payload: unknown, metadata?: unknown, context?: { method: string; route: unknown; params: Record<string, unknown> }): NoticeTarget {
  const response = record(payload);
  const data = record(response.data);
  const nested = entities[resource] ? record(data[entities[resource]!]) : data;
  const entity = Object.keys(nested).length ? nested : data;
  const target = resource === "employment-documents" ? record(metadata) : entity;
  let resourceId = objectId(target.id) ?? objectId(target._id);
  let resourceKind: string | undefined;
  // Route parameters may identify a successful mutation's parent record, never its audience.
  // Only an already allowlisted action can create the event in the middleware.
  const route = typeof context?.route === "string" && matchNoticeAction(resource, context.method, context.route) ? context.route : "";
  const routeId = route ? objectId(context?.params.id) : undefined;
  if (resource === "employment-documents") {
    resourceId = objectId(target.id) ?? routeId ?? (route === "/" ? objectId(data.id) : undefined);
  } else if (resource === "trainings") {
    if (route.startsWith("/sessions")) {
      resourceId = objectId(data.sessionId) ?? (route.endsWith("/enrollments") ? routeId : resourceId ?? routeId);
      resourceKind = "session";
    } else if (route.startsWith("/enrollments")) {
      resourceId = objectId(data.sessionId);
      resourceKind = resourceId ? "session" : "enrollment";
    } else if (route.startsWith("/needs")) {
      resourceId = resourceId ?? routeId;
      resourceKind = "need";
    } else if (route.startsWith("/courses")) {
      resourceKind = "course";
    } else if (route.startsWith("/offers")) {
      resourceId = objectId(data.sessionId) ?? objectId(record(data.session).id);
      resourceKind = resourceId ? "session" : "offer";
    }
  } else if (resource === "recruitment") {
    if (route.startsWith("/jobs")) {
      resourceKind = "job";
      resourceId = resourceId ?? routeId;
    } else if (route.startsWith("/applications")) {
      resourceKind = "application";
      resourceId = routeId ?? resourceId;
    } else if (route.startsWith("/interviews")) {
      resourceKind = "application";
      resourceId = objectId(data.applicationId);
    }
  } else if (resource === "leaves" && route.startsWith("/balances")) {
    resourceKind = "balance";
    resourceId = undefined;
  } else if (["tasks", "attendance", "leaves", "roadmaps", "evaluations", "reports", "agents", "users", "organisation", "payroll"].includes(resource)) {
    resourceId = routeId ?? resourceId;
  }
  if (context?.method === "DELETE" && !(resource === "agents" && route.includes("/documents/"))) resourceId = undefined;
  const rawVersion = target.updatedAt;
  const version = rawVersion instanceof Date ? rawVersion : typeof rawVersion === "string" ? new Date(rawVersion) : undefined;
  return {
    resourceId,
    resourceKind,
    resourceVersion: resourceId && version && Number.isFinite(+version) ? version : undefined,
    directionId: objectId(target.directionId),
    serviceId: objectId(target.serviceId),
    recipientAgentId: (resource === "roadmaps" && Boolean(objectId(target.assignedToUserId))) ||
      (resource === "payroll" && !["APPROVED", "PAID"].includes(String(target.status)))
      ? undefined : objectId(target.agentId),
    kind: typeof target.kind === "string" ? target.kind : undefined,
  };
}
export function resolveNoticeModule(resource: Resource, target: NoticeTarget): NoticeModule | undefined {
  if (resource !== "employment-documents") return resource;
  if (target.kind === "attestation-stage" || target.kind === "attestation-travail") return "attestations";
  if (target.kind === "certificat-stage" || target.kind === "certificat-travail") return "certificats";
}
export function isModuleEnabled(module: NoticeModule, settings: TenantSettingsPayload): boolean {
  const config: ModuleConfig = noticeModules[module];
  return settings.notifications.enabled && settings.notifications.inAppEnabled && (!config.feature || settings.featureFlags[config.feature]);
}
export type NoticeProfile = {
  _id?: Types.ObjectId;
  directionId?: Types.ObjectId | null;
  serviceId?: Types.ObjectId | null;
  employmentStatus?: string;
  managedDirectionId?: Types.ObjectId;
  managedServiceId?: Types.ObjectId;
};
const managedModules = new Set<NoticeModule>(["tasks", "roadmaps", "attendance", "agents", "evaluations", "reports"]);
export function noticeAudience(module: NoticeModule, role: UserRole, profile?: NoticeProfile | null): Record<string, unknown> | null {
  const config: ModuleConfig = noticeModules[module];
  if (config.permission && !hasPermission(role, config.permission)) return null;
  if (globalRole(role)) return {};
  const filters: Record<string, unknown>[] = [];
  const active = profile?.employmentStatus === "ACTIVE";
  const documentModule = module === "attestations" || module === "certificats";
  // Documents remain personally accessible to former agents with an active account.
  const personal = config.personal && (documentModule || (active && role === "AGENT"));
  if (personal && profile?._id) filters.push({ recipientAgentId: profile._id });
  if (config.scoped && hierarchicalRole(role)) {
    const managed = managedModules.has(module) && profile?.managedDirectionId;
    const directionId = managed ? profile.managedDirectionId : active ? profile?.directionId : undefined;
    const serviceId = managed ? profile.managedServiceId : active ? profile?.serviceId : undefined;
    if (directionId && (role !== "SERVICE_MANAGER" || serviceId)) {
      filters.push({ directionId, ...(role === "SERVICE_MANAGER" ? { serviceId } : {}) });
    }
  }
  return filters.length === 1 ? filters[0]! : filters.length ? { $or: filters } : null;
}
