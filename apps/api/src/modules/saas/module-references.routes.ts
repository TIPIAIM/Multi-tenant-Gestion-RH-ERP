import { Router, type RequestHandler } from "express";
import { requireAuth, requirePermissions } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { requireTenantFeature } from "../../middlewares/feature.middleware.js";
import { AppError } from "../../core/errors/app-error.js";
import { resolveAgentActor } from "../agents/agent.access.js";
import { listAgentsQuerySchema } from "../agents/agent.schema.js";
import { listAgentReferences } from "../agents/agent.service.js";
import { getOrganizationTreeController } from "../organisation/organization.controller.js";
import { assertManagedModuleAccess, type ManagedModule } from "./saas-module-access.policy.js";

export const moduleReferencesRouter = Router();
moduleReferencesRouter.use(requireAuth, tenantContextMiddleware);
const permit = (module: ManagedModule): RequestHandler => (req, _res, next) => {
  try { assertManagedModuleAccess(module, req.tenant!.saasModuleAccess); next(); }
  catch (error) { next(error); }
};
const hrOnly: RequestHandler = (req, _res, next) => {
  if (["TENANT_ADMIN", "RH_MANAGER"].includes(req.auth!.role)) next();
  else next(new AppError("Accès réservé aux RH.", 403, "REFERENCE_FORBIDDEN"));
};

// Only the small operational identity projection is returned, never contact details,
// documents or personnel history. The existing tenant/agent scope remains authoritative.
const agents: RequestHandler = async (req, res, next) => {
  try {
    const actor = await resolveAgentActor(req.tenant!, req.auth!.userId);
    const result = await listAgentReferences(req.tenant!, actor, listAgentsQuerySchema.parse(req.query));
    res.set("Cache-Control", "private, no-store").json({ success: true, data: result });
  } catch (error) { next(error); }
};

const consumers = [
  ["tasks", "tasks", "TASK_VIEW"],
  ["attendance", "attendance", "ATTENDANCE_VIEW"],
  ["leaves", "leave", "LEAVE_VIEW"],
  ["evaluations", "evaluations", "EVALUATION_VIEW"],
] as const;
for (const [module, flag, permission] of consumers) {
  moduleReferencesRouter.get("/" + module + "/agents", permit(module), requireTenantFeature(flag), requirePermissions(permission), agents);
}

for (const module of ["attestations", "certificats"] as const) {
  moduleReferencesRouter.get("/" + module + "/agents", permit(module), hrOnly, agents);
}

// Read-only organisation lookups necessary to an enabled consumer, keeping ORG_VIEW.
const orgConsumers = [
  ["agents", "AGENT_VIEW", "agents"],
  ["tasks", "TASK_VIEW", "tasks"],
  ["attendance", "ATTENDANCE_VIEW", "attendance"],
  ["evaluations", "EVALUATION_VIEW", "evaluations"],
  ["reports", "REPORT_VIEW", "reports"],
] as const;
for (const [module, permission, flag] of orgConsumers) {
  moduleReferencesRouter.get("/" + module + "/organisation", permit(module), requireTenantFeature(flag),
    ...(module === "agents" ? [] : [requirePermissions(permission)]), requirePermissions("ORG_VIEW"), getOrganizationTreeController);
}