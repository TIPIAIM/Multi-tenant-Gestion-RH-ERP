import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import { AppError } from "../core/errors/app-error.js";
import { TenantModel } from "../modules/tenants/tenant.model.js";
import { assertManagedModuleAccess, managedModuleForApiPath, isModuleAllowed } from "../modules/saas/saas-module-access.policy.js";
import { isBillingRecoveryRoute, isSaasOperator, licenseBlocksAccess } from "../modules/saas/saas-policy.js";
import { assertTenantPlatformAccess } from "../modules/saas/saas-access.policy.js";

export const tenantSlugCookieName = "fades_tenant_slug";

function normalizeSlug(value: unknown): string | null {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase();

  return normalized || null;
}

export const tenantContextMiddleware: RequestHandler = async (
  request,
  _response,
  next,
) => {
  try {
    /**
     * Pour une requête déjà authentifiée, le tenant du token/session
     * est la source de vérité.
     */
    const authenticatedTenantId = request.auth?.tenantId;

    if (authenticatedTenantId) {
      const tenant = await TenantModel.findOne({
        _id: authenticatedTenantId,
        status: "ACTIVE",
      }).exec();

      if (!tenant) {
        throw new AppError(
          "Le tenant associé à votre session est introuvable ou inactif.",
          401,
          "AUTH_TENANT_NOT_FOUND",
        );
      }

      // A platform lock is not a subscription issue: even recovery routes are denied.
      assertTenantPlatformAccess(tenant, request.auth?.tenantAccessVersion ?? 0);
      if (licenseBlocksAccess(tenant.saasLicense) && !isBillingRecoveryRoute(request.method, request.originalUrl)) {
        throw new AppError("Votre licence est expirée ou suspendue. Consultez votre abonnement.", 402, "SAAS_LICENSE_REQUIRED");
      }

      const managedModule = managedModuleForApiPath(request.originalUrl);
      const sharedPayrollMarks = managedModule === "settings" && ["GET", "HEAD"].includes(request.method) &&
        /^\/api\/v1\/settings\/document-marks(?:\/(?:stamp|signature))?\/?$/i.test(request.originalUrl.split("?")[0]!) &&
        isModuleAllowed("payroll", tenant.saasModuleAccess);
      const billingRecovery = managedModule === "abonnement" && (licenseBlocksAccess(tenant.saasLicense) || isSaasOperator(request.auth));
      if (managedModule && !sharedPayrollMarks && !billingRecovery) assertManagedModuleAccess(managedModule, tenant.saasModuleAccess);
      request.tenant = tenant;
      next();
      return;
    }

    /**
     * Routes publiques (notamment /auth/login) :
     * 1. x-tenant-slug envoyé explicitement par le frontend ;
     * 2. cookie sélectionné ;
     * 3. tenant par défaut historique.
     */
    const headerSlug = normalizeSlug(
      request.get("x-tenant-slug"),
    );

    const cookieSlug = normalizeSlug(
      request.cookies?.[tenantSlugCookieName],
    );

    const defaultSlug = normalizeSlug(
      env.defaultTenantSlug,
    );

    const slug =
      headerSlug ??
      cookieSlug ??
      defaultSlug;

    if (!slug) {
      throw new AppError(
        "Aucun espace organisationnel n'a été sélectionné.",
        400,
        "TENANT_CONTEXT_REQUIRED",
      );
    }

    const tenant = await TenantModel.findOne({
      slug,
      status: "ACTIVE",
    }).exec();

    if (!tenant) {
      throw new AppError(
        `Tenant introuvable ou inactif : ${slug}`,
        404,
        "TENANT_NOT_FOUND",
      );
    }

    assertTenantPlatformAccess(tenant);
    request.tenant = tenant;
    next();
  } catch (error) {
    next(error);
  }
};
