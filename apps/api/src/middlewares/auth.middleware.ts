import type { NextFunction, Request, RequestHandler, Response } from "express";
import { AppError } from "../core/errors/app-error.js";
import { UserModel } from "../modules/users/user.model.js";
import type { UserRole } from "../modules/users/user.types.js";
import { authCookieNames, verifyAccessToken } from "../modules/auth/auth.tokens.js";
import { assertCredentialVersion, requireActiveSession } from "../modules/auth/auth.service.js";
import { hasPermission, type Permission } from "../modules/auth/permissions.js";
import { assertUserPlatformAccess } from "../modules/saas/saas-access.policy.js";

type AuthPayload = {
  sub: string;
  tid: string;
  sid: string;
  role: UserRole;
  authVersion?: number;
  tenantAccessVersion?: number;
};

function getAccessTokenFromRequest(request: Request): string | null {
  const cookieToken = request.cookies?.[authCookieNames.access];

  if (typeof cookieToken === "string" && cookieToken.trim()) {
    return cookieToken;
  }

  const authorization = request.get("authorization");

  if (authorization?.startsWith("Bearer ")) {
    return authorization.slice("Bearer ".length).trim();
  }

  return null;
}

async function authenticate(
  request: Request,
  response: Response,
  next: NextFunction,
  allowPasswordChange = false,
): Promise<void> {
  try {
    // Tenant-specific RH responses must not be reused by shared HTTP caches.
    response.setHeader("Cache-Control", "no-store");
    const accessToken = getAccessTokenFromRequest(request);

    if (!accessToken) {
      throw new AppError("Authentification requise.", 401, "AUTH_REQUIRED");
    }

    const payload = verifyAccessToken(accessToken) as AuthPayload;
    await requireActiveSession(payload);

    // Fail closed if a tenant was resolved before authentication on any route.
    // An explicitly selected workspace must never override the signed session.
    if (request.tenant && String(request.tenant._id) !== payload.tid) {
      throw new AppError("Accès à cette organisation non autorisé.", 403, "AUTH_TENANT_MISMATCH");
    }

    const user = (await (UserModel as any)
      .findOne({
        _id: payload.sub,
        tenantId: payload.tid,
        isActive: true,
      })
      .select("_id role isActive mustChangePassword authVersion fullName saasAccessBlocked")
      .lean()
      .exec()) as { _id: unknown; role?: UserRole; isActive?: boolean; mustChangePassword?: boolean; authVersion?: number; fullName?: string; saasAccessBlocked?: boolean } | null;

    if (!user?.role) {
      throw new AppError(
        "Votre session utilisateur est invalide ou inactive.",
        401,
        "AUTH_USER_INACTIVE",
      );
    }

    assertUserPlatformAccess(user);
    assertCredentialVersion(payload.authVersion, user.authVersion);
    if (user.mustChangePassword && !allowPasswordChange) {
      throw new AppError("Modifiez votre mot de passe avant d'accéder à votre espace.", 403, "AUTH_PASSWORD_CHANGE_REQUIRED");
    }

    /**
     * La base de données est la source de vérité du rôle.
     * Cela évite qu'un ancien cookie garde un rôle obsolète après modification du compte.
     */
    request.auth = {
      userId: payload.sub,
      tenantId: payload.tid,
      sessionId: payload.sid,
      role: user.role,
      fullName: user.fullName,
      tenantAccessVersion: payload.tenantAccessVersion ?? 0,
    } as any;

    next();
  } catch (error) {
    next(error);
  }
}

export const requireAuth: RequestHandler = (request, response, next) => authenticate(request, response, next);
// Only the caller's own profile and password change need access while restricted.
export const requireAccountAuth: RequestHandler = (request, response, next) => authenticate(request, response, next, true);

// Public endpoints may still resolve their context from a valid session. Do
// not silently fall back to another tenant when the database is unavailable.
export const optionalAuth: RequestHandler = (request, response, next) => {
  void requireAccountAuth(request, response, (error?: unknown) => {
    if (error && !(error instanceof AppError && error.statusCode === 401)) return next(error);
    next();
  });
};

export function requirePermissions(...permissions: Permission[]) {
  return (request: Request, _response: Response, next: NextFunction): void => {
    try {
      const role = (request.auth as any)?.role as UserRole | undefined;

      if (!role) {
        throw new AppError("Authentification requise.", 401, "AUTH_REQUIRED");
      }

      if (permissions.every((permission) => hasPermission(role, permission))) {
        next();
        return;
      }

      throw new AppError(
        "Vous ne disposez pas des droits requis pour cette action.",
        403,
        "AUTH_PERMISSION_DENIED",
      );
    } catch (error) {
      next(error);
    }
  };
}
