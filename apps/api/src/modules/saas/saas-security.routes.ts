import { Router, type Request, type RequestHandler } from "express";
import mongoose, { Types } from "mongoose";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { isTrustedRequestOrigin } from "../../config/web-origin.js";
import { AuthSessionModel } from "../auth/auth-session.model.js";
import { activeSessionFilter } from "../auth/auth-session-policy.js";
import { AuthSecurityEventModel } from "../auth/auth-security.model.js";
import { authSecurityCaptureStatus } from "../auth/auth-security.service.js";
import { deviceLabel } from "../auth/auth-security.policy.js";
import { beginMfa, confirmMfa, credentialRevisionFilter, mfaProof, mfaStatus } from "../auth/auth-mfa.service.js";
import { existingPasswordSchema } from "../auth/password-policy.js";
import { limitPasswordChanges } from "../auth/auth-attempts.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { UserModel } from "../users/user.model.js";
import { isSaasOperator, operatorAccounts } from "./saas-policy.js";
import { accessId } from "./saas-access.policy.js";
import { allowedSessionTarget, eventPipeline, eventQuery, ownAccount, revokeSessionInput, SECURITY_PAGE_SIZE, sessionPipeline, sessionQuery, type SecurityScope } from "./saas-security.policy.js";

const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => { try { await fn(req, res, next); } catch (error) { next(error); } };
const scopeFor = (req: Request): SecurityScope => ({ ownerTenantId: req.auth!.tenantId, ownerUserId: req.auth!.userId, excludedTenantIds: operatorAccounts().map(id => id.split(":")[0]!) });
const unavailable = () => new AppError("Session introuvable ou déjà déconnectée.", 404, "SAAS_SESSION_NOT_FOUND");
const conflict = () => new AppError("Le compte a changé. Reconnectez-vous et réessayez.", 409, "AUTH_MFA_CONFLICT");
const parseCode = z.string().trim().min(1).max(32);
const enableSchema = z.object({ setupToken: z.string().min(20).max(5000), code: z.string().regex(/^\d{6}$/), password: existingPasswordSchema, savedRecoveryCodes: z.literal(true) }).strict();
const disableSchema = z.object({ password: existingPasswordSchema, code: parseCode, confirm: z.literal(true) }).strict();
async function account(req: Request, includePassword = false) {
  const row = await UserModel.findOne({ _id: req.auth!.userId, tenantId: req.auth!.tenantId, isActive: true, saasAccessBlocked: { $ne: true } }).select(includePassword ? "+authMfa +passwordHash" : "+authMfa").exec();
  if (!row) throw conflict();
  return row;
}
async function checkPassword(password: string, hash: string) { if (!await bcrypt.compare(password, hash)) throw new AppError("Le mot de passe actuel est incorrect.", 400, "AUTH_CURRENT_PASSWORD_INVALID"); }

export const saasSecurityRouter = Router();
saasSecurityRouter.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (req.tenant?.saasInternal !== true || !isSaasOperator(req.auth)) return next(new AppError("Réservé au propriétaire de la plateforme.", 403, "SAAS_OWNER_REQUIRED"));
  if (req.method !== "GET" && !isTrustedRequestOrigin(req)) return next(new AppError("Origine non autorisée.", 403, "SAAS_ORIGIN_FORBIDDEN"));
  next();
});
type Count = { count: number }[];
type SessionRow = { id: string; tenantId: string; userId: string; fullName: string; companyName: string; email: string; role: string; createdAt: Date; lastUsedAt: Date; expiresAt: Date; userAgent?: string };
saasSecurityRouter.get("/sessions", handle(async (req, res) => {
  const input = sessionQuery.parse(req.query);
  const [result] = await AuthSessionModel.aggregate<{ total: Count; users: Count; companies: Count; items: SessionRow[] }>(sessionPipeline(input, scopeFor(req))).option({ maxTimeMS: 8000 }).exec();
  const items = (result?.items ?? []).map(({ userAgent, ...item }) => ({ ...item, device: deviceLabel(userAgent), current: item.id === req.auth!.sessionId }));
  res.json({ success: true, data: { total: result?.total[0]?.count ?? 0, users: result?.users[0]?.count ?? 0, companies: result?.companies[0]?.count ?? 0, page: input.page, limit: SECURITY_PAGE_SIZE, items } });
}));
saasSecurityRouter.get("/events", handle(async (req, res) => {
  const input = eventQuery.parse(req.query);
  const [result] = await AuthSecurityEventModel.aggregate<{ total: Count; bursts: Count; counts: Record<string, number>[]; items: unknown[] }>(eventPipeline(input, scopeFor(req))).option({ maxTimeMS: 8000 }).exec();
  const { _id: _ignored, ...counts } = result?.counts[0] ?? {};
  res.json({ success: true, data: { total: result?.total[0]?.count ?? 0, page: input.page, limit: SECURITY_PAGE_SIZE, items: result?.items ?? [], summary: { success: 0, failed: 0, limited: 0, revoked: 0, unusual: 0, ...counts, bursts: result?.bursts[0]?.count ?? 0 }, capture: authSecurityCaptureStatus() } });
}));
saasSecurityRouter.post("/sessions/:id/revoke", handle(async (req, res) => {
  const id = accessId.parse(req.params.id).toLowerCase(), input = revokeSessionInput.parse(req.body), scope = scopeFor(req);
  if (id === req.auth!.sessionId.toLowerCase()) throw new AppError("Utilisez le bouton de déconnexion pour quitter votre propre session.", 409, "SAAS_SECURITY_CURRENT_SESSION");
  if (!allowedSessionTarget(scope, input.tenantId, input.userId)) throw unavailable();
  await mongoose.connection.transaction(async session => {
    const tenant = await TenantModel.findOne({ _id: input.tenantId }).select("saasInternal").session(session).lean().exec();
    if (!tenant || (tenant.saasInternal && !ownAccount(scope, input.tenantId, input.userId))) throw unavailable();
    const target = await AuthSessionModel.findOneAndUpdate({ _id: id, tenantId: input.tenantId, userId: input.userId, ...activeSessionFilter() }, { $set: { revokedAt: new Date() } }, { session, returnDocument: "before" }).select("tenantId userId userAgent").lean().exec();
    if (!target) throw unavailable();
    await AuthSecurityEventModel.create([{ tenantId: target.tenantId, userId: target.userId, actorId: new Types.ObjectId(req.auth!.userId), kind: "SESSION_REVOKED", at: new Date(), device: deviceLabel(target.userAgent), reason: input.reason }], { session });
  });
  res.json({ success: true, data: { revoked: true } });
}));
saasSecurityRouter.get("/mfa", handle(async (req, res) => { res.json({ success: true, data: mfaStatus(await account(req)) }); }));
saasSecurityRouter.post("/mfa/setup", limitPasswordChanges, handle(async (req, res) => {
  z.object({}).strict().parse(req.body ?? {});
  res.json({ success: true, data: beginMfa(await account(req), req.auth!.sessionId) });
}));
async function changeMfa(req: Request, mode: "enable" | "disable") {
  const row = await account(req, true), auth = req.auth!;
  const filter = { _id: row._id, tenantId: row.tenantId, isActive: true, saasAccessBlocked: { $ne: true }, passwordHash: row.passwordHash, ...credentialRevisionFilter(row.authVersion ?? 0) };
  let query: Record<string, unknown>, update: Record<string, unknown>;
  if (mode === "enable") {
    const input = enableSchema.parse(req.body);
    await checkPassword(input.password, row.passwordHash);
    const config = confirmMfa(row, auth.sessionId, input.setupToken, input.code);
    query = { ...filter, authMfa: { $exists: false } }; update = { $set: { authMfa: config }, $inc: { authVersion: 1 } };
  } else {
    const input = disableSchema.parse(req.body);
    await checkPassword(input.password, row.passwordHash);
    const proof = mfaProof(row, input.code);
    query = { ...filter, "authMfa.secret": row.authMfa!.secret, ...(proof.recoveryHash ? { "authMfa.recoveryHashes": proof.recoveryHash } : { "authMfa.lastCounter": { $lt: proof.counter } }) };
    update = { $unset: { authMfa: 1 }, $inc: { authVersion: 1 } };
  }
  await mongoose.connection.transaction(async session => {
    const current = await AuthSessionModel.findOne({ _id: auth.sessionId, tenantId: row.tenantId, userId: row._id, ...activeSessionFilter() }).select("_id").session(session).lean().exec();
    if (!current) throw conflict();
    const changed = await UserModel.updateOne(query, update, { session, runValidators: true }).exec();
    if (changed.modifiedCount !== 1) throw conflict();
    await AuthSessionModel.updateMany({ tenantId: row.tenantId, userId: row._id, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session }).exec();
    await AuthSecurityEventModel.create([{ tenantId: row.tenantId, userId: row._id, actorId: row._id, kind: mode === "enable" ? "MFA_ENABLED" : "MFA_DISABLED", at: new Date() }], { session });
  });
}
for (const mode of ["enable", "disable"] as const) saasSecurityRouter.post(`/mfa/${mode}`, limitPasswordChanges, handle(async (req, res) => {
  await changeMfa(req, mode);
  res.json({ success: true, data: { enabled: mode === "enable", reconnect: true } });
}));
