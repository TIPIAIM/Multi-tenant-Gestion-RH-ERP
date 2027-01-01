import { Router, type Request, type RequestHandler } from "express";
import mongoose, { Types, type ClientSession } from "mongoose";
import bcrypt from "bcryptjs";
import { env } from "../../config/env.js";
import { AppError } from "../../core/errors/app-error.js";
import { isTrustedRequestOrigin } from "../../config/web-origin.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { UserModel } from "../users/user.model.js";
import { AuthSessionModel } from "../auth/auth-session.model.js";
import { activeSessionFilter } from "../auth/auth-session-policy.js";
import { credentialRevisionFilter, mfaProof } from "../auth/auth-mfa.service.js";
import { limitPasswordChanges } from "../auth/auth-attempts.js";
import { generateTemporaryPassword } from "../auth/password-policy.js";
import { SaasEventModel } from "./saas.models.js";
import { isSaasOperator, mayManageClient } from "./saas-policy.js";
import { accessChangeSchema, accessId, accessRevisionFilter, accessState, accessUsersSchema, clientPasswordResetSchema, escapeAccessSearch } from "./saas-access.policy.js";

const LIMIT = 20;
const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => { try { await fn(req, res, next); } catch (error) { next(error); } };
const denied = () => new AppError("Gestion des accès réservée au propriétaire de la plateforme.", 403, "SAAS_OWNER_REQUIRED");
const missing = () => new AppError("Entreprise ou utilisateur introuvable.", 404, "SAAS_ACCESS_NOT_FOUND");
const conflict = () => new AppError("L'état de l'accès a changé. Actualisez la fiche et confirmez de nouveau.", 409, "SAAS_ACCESS_CONFLICT");
const companyId = (req: Request) => accessId.parse(req.params.tenantId);
async function company(id: string, session?: ClientSession) {
  if (!mayManageClient(id)) throw missing();
  const row = await TenantModel.findOne({ _id: id, saasInternal: { $ne: true } }).select("name slug status saasInternal saasAccessBlocked saasAccessRevision").session(session ?? null).lean().exec();
  if (!row || row.saasInternal) throw missing();
  return row;
}
const companyView = (row: { _id: unknown; name: string; slug: string; status: string; saasAccessBlocked?: boolean; saasAccessRevision?: number }) => ({ id: String(row._id), name: row.name, slug: row.slug, status: row.status, ...accessState(row) });
const userView = (row: { _id: unknown; fullName: string; email: string; role: string; isActive: boolean; saasAccessBlocked?: boolean; saasAccessRevision?: number; lastLoginAt?: Date | null }) => ({ id: String(row._id), fullName: row.fullName, email: row.email, role: row.role, isActive: row.isActive, ...accessState(row), lastLoginAt: row.lastLoginAt ?? null });

export const saasAccessRouter = Router();
saasAccessRouter.use((req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  if (!isSaasOperator(req.auth) || req.tenant?.saasInternal !== true) return next(denied());
  if (req.method !== "GET" && !isTrustedRequestOrigin(req)) return next(new AppError("Origine non autorisée.", 403, "SAAS_ORIGIN_FORBIDDEN"));
  next();
});
saasAccessRouter.get("/:tenantId", handle(async (req, res) => {
  const id = companyId(req), tenant = await company(id), { page, q, state } = accessUsersSchema.parse(req.query);
  const search = escapeAccessSearch(q);
  const filter = { tenantId: id,
    ...(state === "BLOCKED" ? { saasAccessBlocked: true } : state === "ALLOWED" ? { saasAccessBlocked: { $ne: true }, isActive: true } : state === "INACTIVE" ? { isActive: false } : {}),
    ...(search ? { $or: [{ fullName: { $regex: search, $options: "i" } }, { email: { $regex: search, $options: "i" } }] } : {}) };
  const [users, total, blockedUsers] = await Promise.all([
    UserModel.find(filter).select("fullName email role isActive saasAccessBlocked saasAccessRevision lastLoginAt").sort({ fullName: 1, _id: 1 }).skip((page - 1) * LIMIT).limit(LIMIT).lean().exec(),
    UserModel.countDocuments(filter).exec(), UserModel.countDocuments({ tenantId: id, saasAccessBlocked: true }).exec(),
  ]);
  res.json({ success: true, data: { company: companyView(tenant), items: users.map(userView), total, blockedUsers, page, limit: LIMIT } });
}));
saasAccessRouter.post("/:tenantId/company", handle(async (req, res) => {
  const id = companyId(req), input = accessChangeSchema.parse(req.body);
  const result = await mongoose.connection.transaction(async session => {
    const row = await company(id, session), previous = accessState(row);
    if (row.status === "ARCHIVED") throw new AppError("Cette entreprise est archivée. Son accès ne peut pas être modifié ici.", 409, "SAAS_ACCESS_ARCHIVED");
    if (previous.revision !== input.revision || previous.blocked === input.blocked) throw conflict();
    const updated = await TenantModel.updateOne({ _id: id, saasInternal: { $ne: true }, status: { $ne: "ARCHIVED" }, ...accessRevisionFilter(input.revision) }, { $set: { saasAccessBlocked: input.blocked }, $inc: { saasAccessRevision: 1 } }, { session, runValidators: true }).exec();
    if (updated.modifiedCount !== 1) throw conflict();
    // Epoch changes invalidate existing credentials even if login/refresh races the session revocation.
    const revoked = await AuthSessionModel.updateMany({ tenantId: id, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session }).exec();
    await SaasEventModel.create([{ tenantId: row._id, actorUserId: new Types.ObjectId(req.auth!.userId), action: "PLATFORM_COMPANY_ACCESS_CHANGED", targetId: id,
      details: { blocked: input.blocked, previous: previous.blocked, reason: input.reason, revokedSessions: revoked.modifiedCount ?? 0, revision: input.revision + 1 } }], { session });
    return { blocked: input.blocked, revision: input.revision + 1, revokedSessions: revoked.modifiedCount ?? 0 };
  });
  res.json({ success: true, data: result });
}));
saasAccessRouter.post("/:tenantId/users/:userId", handle(async (req, res) => {
  const id = companyId(req), userId = accessId.parse(req.params.userId), input = accessChangeSchema.parse(req.body);
  const result = await mongoose.connection.transaction(async session => {
    const tenant = await company(id, session);
    if (tenant.status === "ARCHIVED") throw new AppError("Cette entreprise est archivée.", 409, "SAAS_ACCESS_ARCHIVED");
    const user = await UserModel.findOne({ _id: userId, tenantId: id }).select("fullName isActive saasAccessBlocked saasAccessRevision").session(session).lean().exec();
    if (!user) throw missing();
    const previous = accessState(user);
    if (previous.revision !== input.revision || previous.blocked === input.blocked) throw conflict();
    const updated = await UserModel.updateOne({ _id: userId, tenantId: id, ...accessRevisionFilter(input.revision) }, { $set: { saasAccessBlocked: input.blocked }, $inc: { saasAccessRevision: 1, authVersion: 1 } }, { session, runValidators: true }).exec();
    if (updated.modifiedCount !== 1) throw conflict();
    const revoked = await AuthSessionModel.updateMany({ tenantId: id, userId, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session }).exec();
    await SaasEventModel.create([{ tenantId: tenant._id, actorUserId: new Types.ObjectId(req.auth!.userId), action: "PLATFORM_USER_ACCESS_CHANGED", targetId: userId,
      details: { blocked: input.blocked, previous: previous.blocked, userName: user.fullName, reason: input.reason, revokedSessions: revoked.modifiedCount ?? 0, revision: input.revision + 1 } }], { session });
    return { blocked: input.blocked, revision: input.revision + 1, isActive: user.isActive, revokedSessions: revoked.modifiedCount ?? 0 };
  });
  res.json({ success: true, data: result });
}));

// Password recovery is a separate, owner-only action, not an access unblock.
// Neither the target's original password nor its MFA material is disclosed.
saasAccessRouter.post("/:tenantId/users/:userId/reset-password", limitPasswordChanges, handle(async (req, res) => {
  const id = companyId(req), userId = accessId.parse(req.params.userId), input = clientPasswordResetSchema.parse(req.body), auth = req.auth!;
  const result = await mongoose.connection.transaction(async session => {
    const tenant = await company(id, session);
    if (tenant.status !== "ACTIVE" || tenant.saasAccessBlocked) throw new AppError("Cette entreprise doit être active et non bloquée pour réinitialiser un mot de passe.", 409, "SAAS_PASSWORD_RESET_UNAVAILABLE");
    const targetFilter = { _id: userId, tenantId: id, role: "TENANT_ADMIN" as const, isActive: true, saasAccessBlocked: { $ne: true } };
    const target = await UserModel.findOne(targetFilter).select("fullName role isActive saasAccessBlocked authVersion").session(session).lean().exec();
    if (!target) throw missing();

    const owner = await UserModel.findOne({ _id: auth.userId, tenantId: auth.tenantId, role: "TENANT_ADMIN", isActive: true, saasAccessBlocked: { $ne: true }, mustChangePassword: { $ne: true } }).select("+passwordHash +authMfa").session(session).exec();
    if (!owner || !await bcrypt.compare(input.password, owner.passwordHash)) throw new AppError("Le mot de passe actuel du propriétaire est incorrect.", 400, "AUTH_CURRENT_PASSWORD_INVALID");
    const currentSession = await AuthSessionModel.findOne({ _id: auth.sessionId, tenantId: auth.tenantId, userId: auth.userId, ...activeSessionFilter() }).select("_id").session(session).lean().exec();
    if (!currentSession) throw denied();
    if (owner.authMfa) {
      if (!input.code) throw new AppError("Saisissez votre code d'authentification ou un code de secours.", 428, "AUTH_SECOND_FACTOR_REQUIRED");
      const proof = mfaProof(owner, input.code);
      const scope = { _id: owner._id, tenantId: owner.tenantId, role: "TENANT_ADMIN" as const, isActive: true, saasAccessBlocked: { $ne: true }, passwordHash: owner.passwordHash, "authMfa.secret": owner.authMfa.secret, ...credentialRevisionFilter(owner.authVersion ?? 0) };
      const used = proof.recoveryHash
        ? await UserModel.updateOne({ ...scope, "authMfa.recoveryHashes": proof.recoveryHash }, { $pull: { "authMfa.recoveryHashes": proof.recoveryHash } }, { session }).exec()
        : await UserModel.updateOne({ ...scope, "authMfa.lastCounter": { $lt: proof.counter } }, { $set: { "authMfa.lastCounter": proof.counter } }, { session }).exec();
      if (used.modifiedCount !== 1) throw new AppError("Code incorrect ou déjà utilisé.", 400, "AUTH_SECOND_FACTOR_INVALID");
    }

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, Math.max(12, env.passwordSaltRounds));
    const updated = await UserModel.updateOne({ ...targetFilter, ...credentialRevisionFilter(target.authVersion ?? 0) }, { $set: { passwordHash, mustChangePassword: true }, $inc: { authVersion: 1 } }, { session, runValidators: true }).exec();
    if (updated.modifiedCount !== 1) throw conflict();
    const revoked = await AuthSessionModel.updateMany({ tenantId: id, userId, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session }).exec();
    await SaasEventModel.create([{ tenantId: tenant._id, actorUserId: new Types.ObjectId(auth.userId), action: "CLIENT_ADMIN_PASSWORD_RESET", targetId: userId,
      details: { userName: target.fullName, reason: input.reason, revokedSessions: revoked.modifiedCount ?? 0 } }], { session });
    return { temporaryPassword, revokedSessions: revoked.modifiedCount ?? 0 };
  });
  res.json({ success: true, data: result });
}));
