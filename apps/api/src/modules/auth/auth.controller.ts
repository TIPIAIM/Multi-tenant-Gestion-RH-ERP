import type { NextFunction, Request, Response } from "express";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { changePasswordSchema, loginSchema } from "./auth.schema.js";
import { acquireLoginSlot } from "./auth-attempts.js";
import { captureAuthEvent, type LoginScope } from "./auth-security.service.js";
import {
  changeOwnPassword, getAuthenticatedUser, loginUserFromCredentials,
  logoutUserSession, refreshUserSession, requireActiveSession,
} from "./auth.service.js";
import {
  authCookieNames, clearAuthCookies, verifyAccessToken,
  verifyRefreshToken, writeAuthCookies,
} from "./auth.tokens.js";

function getTenantOrThrow(request: Request) {
  if (!request.tenant) throw new AppError("Le contexte organisationnel est introuvable.", 500, "TENANT_CONTEXT_MISSING");
  return request.tenant;
}
function readCookie(request: Request, name: string): string | null {
  const value = request.cookies?.[name];
  return typeof value === "string" && value.trim() ? value : null;
}

async function getActiveTenant(tenantId: string) {
  const tenant = await TenantModel.findOne({ _id: tenantId, status: "ACTIVE" }).exec();
  if (!tenant) throw new AppError("L'organisation associée à cette session est indisponible.", 401, "AUTH_TENANT_NOT_FOUND");
  return tenant;
}

function isInvalidSession(error: unknown): boolean {
  return error instanceof AppError && error.statusCode === 401;
}

export async function restoreSessionController(request: Request, response: Response, next: NextFunction): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  try {
    const accessToken = readCookie(request, authCookieNames.access);
    if (accessToken) {
      try {
        const payload = verifyAccessToken(accessToken);
        const tenant = await getActiveTenant(payload.tid);
        if (tenant) {
          await requireActiveSession(payload);
          const user = await getAuthenticatedUser({ tenant, userId: payload.sub, expectedVersion: payload.authVersion ?? 0, expectedTenantAccessVersion: payload.tenantAccessVersion ?? 0 });
          response.status(200).json({ success: true, data: {
            authenticated: true, user, tenant: { id: tenant.id, slug: tenant.slug },
          } });
          return;
        }
      } catch (error) { if (!isInvalidSession(error)) throw error; /* Essayer la restauration via refresh. */ }
    }
    const refreshToken = readCookie(request, authCookieNames.refresh);
    if (refreshToken) {
      try {
        const payload = verifyRefreshToken(refreshToken);
        const tenant = await getActiveTenant(payload.tid);
        if (tenant) {
          const result = await refreshUserSession({ tenant, refreshToken, ipAddress: request.ip, userAgent: request.get("user-agent") });
          writeAuthCookies(response, result.tokens);
          response.status(200).json({ success: true, data: {
            authenticated: true, user: result.user, tenant: { id: tenant.id, slug: tenant.slug },
          } });
          return;
        }
      } catch (error) { if (!isInvalidSession(error)) throw error; /* Session absente ou invalide : état anonyme. */ }
    }
    clearAuthCookies(response);
    response.status(200).json({ success: true, data: { authenticated: false, user: null, tenant: null } });
  } catch (error) { next(error); }
}

export async function loginController(request: Request, response: Response, next: NextFunction): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  let release: (() => void) | null = null;
  let scope: LoginScope = {};
  try {
    const credentials = loginSchema.parse(request.body);
    release = acquireLoginSlot();
    if (!release) {
      response.setHeader("Retry-After", "3");
      throw new AppError("Le service de connexion est momentanément occupé. Réessayez dans quelques secondes.", 429, "AUTH_LOGIN_BUSY");
    }
    const result = await loginUserFromCredentials({
      credentials, tenantSlug: request.get("x-tenant-slug"),
      ipAddress: request.ip, userAgent: request.get("user-agent"), onScope: value => { scope = value; },
    });
    response.locals.auditActor = { tenantId: result.user.tenantId, userId: result.user.id, role: result.user.role };
    writeAuthCookies(response, result.tokens);
    captureAuthEvent("LOGIN_SUCCESS", { tenantId: result.user.tenantId, userId: result.user.id }, request.get("user-agent"));
    response.status(200).json({ success: true, data: { user: result.user, tenant: result.tenant } });
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 401) captureAuthEvent("LOGIN_FAILED", scope, request.get("user-agent"), error.code);
    next(error);
  }
  finally { release?.(); }
}

export async function refreshController(request: Request, response: Response, next: NextFunction): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  try {
    const refreshToken = readCookie(request, authCookieNames.refresh);
    if (!refreshToken) throw new AppError("Session de renouvellement introuvable.", 401, "AUTH_REFRESH_REQUIRED");
    const tenant = await getActiveTenant(verifyRefreshToken(refreshToken).tid);
    const result = await refreshUserSession({ tenant, refreshToken, ipAddress: request.ip, userAgent: request.get("user-agent") });
    writeAuthCookies(response, result.tokens);
    response.status(200).json({ success: true, data: { user: result.user } });
  } catch (error) { if (isInvalidSession(error)) clearAuthCookies(response); next(error); }
}

export async function getMeController(request: Request, response: Response, next: NextFunction): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  try {
    const tenant = getTenantOrThrow(request);
    if (!request.auth) throw new AppError("Authentification requise.", 401, "AUTH_REQUIRED");
    const user = await getAuthenticatedUser({ tenant, userId: request.auth.userId });
    response.status(200).json({ success: true, data: { user } });
  } catch (error) { next(error); }
}

export async function changePasswordController(request: Request, response: Response, next: NextFunction): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  try {
    const tenant = getTenantOrThrow(request);
    if (!request.auth) throw new AppError("Authentification requise.", 401, "AUTH_REQUIRED");
    const data = changePasswordSchema.parse(request.body);
    const result = await changeOwnPassword({ tenant, userId: request.auth.userId, data, ipAddress: request.ip, userAgent: request.get("user-agent") });
    writeAuthCookies(response, result.tokens);
    response.status(200).json({ success: true, data: { user: result.user } });
  } catch (error) { next(error); }
}

export async function logoutController(request: Request, response: Response, next: NextFunction): Promise<void> {
  response.setHeader("Cache-Control", "no-store");
  try {
    const refreshToken = readCookie(request, authCookieNames.refresh);
    const accessToken = readCookie(request, authCookieNames.access);
    await logoutUserSession({ refreshToken: refreshToken ?? undefined, accessToken: accessToken ?? undefined });
    clearAuthCookies(response);
    response.status(204).send();
  } catch (error) { clearAuthCookies(response); next(error); }
}
