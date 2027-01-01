import bcrypt from "bcryptjs";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { HydratedDocument } from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import type { TenantDocument } from "../tenants/tenant.types.js";
import { UserModel } from "../users/user.model.js";
import type { PublicUser, User } from "../users/user.types.js";
import { AuthSessionModel } from "./auth-session.model.js";
import { activeSessionFilter, renewedSessionExpiration } from "./auth-session-policy.js";
import type { ChangePasswordInput, LoginInput } from "./auth.schema.js";
import { issueAuthTokens, verifyAccessToken, verifyRefreshToken } from "./auth.tokens.js";
import type { AuthTokenPayload, AuthTokens } from "./auth.types.js";
import { assertTenantPlatformAccess, assertUserPlatformAccess } from "../saas/saas-access.policy.js";
import { requireSecondFactor } from "./auth-mfa.service.js";
import type { LoginScope } from "./auth-security.service.js";

type UserDocument = HydratedDocument<User> & { id: string; passwordHash: string };
type AuthResult = { user: PublicUser; tokens: AuthTokens };

export function assertCredentialVersion(tokenVersion: number | undefined, userVersion: number | undefined) {
  if ((tokenVersion ?? 0) !== (userVersion ?? 0)) {
    throw new AppError("Votre session a été révoquée. Veuillez vous reconnecter.", 401, "AUTH_SESSION_REVOKED");
  }
}

// JWTs exceed bcrypt's 72-byte input limit. Hash the complete token and
// migrate existing bcrypt session hashes on their next successful refresh.
function hashRefreshToken(token: string): string {
  return `sha256:${createHash("sha256").update(token).digest("hex")}`;
}

function matchesRefreshHash(token: string, storedHash: string): boolean {
  const actual = Buffer.from(hashRefreshToken(token));
  const expected = Buffer.from(storedHash);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function requireActiveSession(payload: Pick<AuthTokenPayload, "sid" | "tid" | "sub">): Promise<void> {
  const session = await AuthSessionModel.exists({
    _id: payload.sid, tenantId: payload.tid, userId: payload.sub, ...activeSessionFilter(),
  });
  if (!session) throw new AppError("Votre session a expiré. Veuillez vous reconnecter.", 401, "AUTH_SESSION_EXPIRED");
}

function serializeUser(user: UserDocument): PublicUser {
  return {
    id: user.id, tenantId: user.tenantId.toString(),
    agentId: user.agentId?.toString() ?? null,
    fullName: user.fullName, email: user.email, role: user.role,
    isActive: user.isActive, mustChangePassword: user.mustChangePassword,
    emailVerifiedAt: user.emailVerifiedAt?.toISOString() ?? null,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt?.toISOString(), updatedAt: user.updatedAt?.toISOString(),
  };
}

async function createSessionForUser(input: {
  user: UserDocument; tenant: TenantDocument; ipAddress?: string; userAgent?: string;
}): Promise<AuthResult> {
  assertTenantPlatformAccess(input.tenant);
  assertUserPlatformAccess(input.user);
  const now = new Date();
  const session = await AuthSessionModel.create({
    tenantId: input.user.tenantId, userId: input.user._id,
    refreshTokenHash: "pending",
    expiresAt: renewedSessionExpiration(now, env.jwtRefreshCookieMaxAgeMs),
    lastUsedAt: now, ipAddress: input.ipAddress?.slice(0, 80), userAgent: input.userAgent?.slice(0, 500),
  });
  const tokens = issueAuthTokens({
    userId: input.user.id, tenantId: input.user.tenantId.toString(),
    sessionId: session.id, role: input.user.role,
    authVersion: input.user.authVersion,
    tenantAccessVersion: input.tenant.saasAccessRevision ?? 0,
  });
  session.refreshTokenHash = hashRefreshToken(tokens.refreshToken);
  await session.save();
  input.user.lastLoginAt = now;
  await input.user.save();
  return { user: serializeUser(input.user), tokens };
}

function invalidCredentials(): AppError {
  return new AppError("Identifiants incorrects ou compte indisponible.", 401, "AUTH_LOGIN_FAILED");
}

// Perform a comparable bcrypt operation even when the account does not exist.
let dummyHash: Promise<string> | undefined;
async function compareDummyPassword(password: string): Promise<void> {
  dummyHash ??= bcrypt.hash(randomBytes(32).toString("hex"), env.passwordSaltRounds);
  await bcrypt.compare(password, await dummyHash);
}

export async function loginUser(input: {
  tenant: TenantDocument; credentials: LoginInput; ipAddress?: string; userAgent?: string; onScope?: (scope: LoginScope) => void;
}): Promise<AuthResult> {
  const email = input.credentials.email.trim().toLowerCase();
  const user = await (UserModel as any).findOne({ tenantId: input.tenant._id, email })
    .select("+passwordHash +authMfa").exec() as UserDocument | null;
  input.onScope?.({ tenantId: input.tenant.id, userId: user?.id });
  if (!user || !user.isActive || !user.passwordHash) {
    await compareDummyPassword(input.credentials.password);
    throw invalidCredentials();
  }
  if (!await bcrypt.compare(input.credentials.password, user.passwordHash)) throw invalidCredentials();
  assertTenantPlatformAccess(input.tenant);
  assertUserPlatformAccess(user);
  await requireSecondFactor(user, input.credentials.verificationCode);
  return createSessionForUser({ user, tenant: input.tenant, ipAddress: input.ipAddress, userAgent: input.userAgent });
}

/** Le cookie de sélection et le tenant par défaut ne décident jamais du login. */
export async function loginUserFromCredentials(input: {
  credentials: LoginInput; tenantSlug?: string; ipAddress?: string; userAgent?: string; onScope?: (scope: LoginScope) => void;
}): Promise<AuthResult & { tenant: { id: string; slug: string } }> {
  const email = input.credentials.email.trim().toLowerCase();
  const slug = input.tenantSlug?.trim().toLowerCase();
  if (slug) {
    const tenant = await (TenantModel as any).findOne({ slug, status: "ACTIVE" })
      .exec() as TenantDocument | null;
    if (!tenant) {
      await compareDummyPassword(input.credentials.password);
      throw invalidCredentials();
    }
    const result = await loginUser({
      tenant, credentials: input.credentials,
      ipAddress: input.ipAddress, userAgent: input.userAgent, onScope: input.onScope,
    });
    return { ...result, tenant: { id: tenant.id, slug: tenant.slug } };
  }
  const candidates = await (UserModel as any).find({ email, isActive: true })
    .select("+passwordHash +authMfa").exec() as UserDocument[];
  // Attribution only when unambiguous; never persist an attempted email address.
  if (candidates.length === 1) input.onScope?.({ tenantId: String(candidates[0]!.tenantId), userId: candidates[0]!.id });
  if (!candidates.some(user => Boolean(user.passwordHash))) await compareDummyPassword(input.credentials.password);
  const matches = new Map<string, { tenant: TenantDocument; user: UserDocument }>();
  for (const user of candidates) {
    if (!user.passwordHash || !await bcrypt.compare(input.credentials.password, user.passwordHash)) continue;
    const tenant = await (TenantModel as any).findOne({ _id: user.tenantId, status: "ACTIVE" })
      .exec() as TenantDocument | null;
    if (tenant) matches.set(tenant.id, { tenant, user });
  }
  if (!matches.size) throw invalidCredentials();
  if (matches.size > 1) {
    throw new AppError(
      "Ces identifiants correspondent à plusieurs organisations. Utilisez le lien de votre organisation (/login?tenant=son-slug).",
      409, "AUTH_TENANT_SELECTION_REQUIRED",
    );
  }
  const match = matches.values().next().value;
  if (!match) throw invalidCredentials();
  input.onScope?.({ tenantId: match.tenant.id, userId: match.user.id });
  assertTenantPlatformAccess(match.tenant);
  assertUserPlatformAccess(match.user);
  await requireSecondFactor(match.user, input.credentials.verificationCode);
  const result = await createSessionForUser({
    user: match.user, tenant: match.tenant, ipAddress: input.ipAddress, userAgent: input.userAgent,
  });
  return { ...result, tenant: { id: match.tenant.id, slug: match.tenant.slug } };
}

export async function refreshUserSession(input: {
  tenant: TenantDocument; refreshToken: string; ipAddress?: string; userAgent?: string;
}): Promise<AuthResult> {
  const payload = verifyRefreshToken(input.refreshToken);
  if (payload.tid !== input.tenant.id) {
    throw new AppError("Cette session n'appartient pas à cette organisation.", 401, "AUTH_TENANT_MISMATCH");
  }
  assertTenantPlatformAccess(input.tenant, payload.tenantAccessVersion ?? 0);
  const session = await AuthSessionModel.findOne({
    _id: payload.sid, tenantId: input.tenant._id, userId: payload.sub, ...activeSessionFilter(),
  }).select("+refreshTokenHash").exec();
  if (!session || session.revokedAt || !session.createdAt || session.expiresAt.getTime() <= Date.now()) {
    throw new AppError("Votre session a expiré. Veuillez vous reconnecter.", 401, "AUTH_SESSION_EXPIRED");
  }
  const storedHash = session.refreshTokenHash;
  const matches = storedHash.startsWith("sha256:")
    ? matchesRefreshHash(input.refreshToken, storedHash)
    : await bcrypt.compare(input.refreshToken, storedHash);
  if (!matches) {
    // A second tab may have just rotated this token. Reject it without
    // clearing the newly issued browser cookies or revoking the valid session.
    throw new AppError("Cette session a déjà été renouvelée.", 409, "AUTH_REFRESH_CONFLICT");
  }
  const user = await (UserModel as any).findOne({
    _id: payload.sub, tenantId: input.tenant._id, isActive: true,
  }).exec() as UserDocument | null;
  if (!user) {
    await AuthSessionModel.deleteOne({ _id: session._id, tenantId: input.tenant._id, userId: payload.sub }).exec();
    throw new AppError("Votre compte n'est plus actif.", 401, "AUTH_ACCOUNT_INACTIVE");
  }
  assertUserPlatformAccess(user);
  assertCredentialVersion(payload.authVersion, user.authVersion);
  const tokens = issueAuthTokens({
    userId: user.id, tenantId: user.tenantId.toString(), sessionId: session.id, role: user.role,
    authVersion: user.authVersion,
    tenantAccessVersion: input.tenant.saasAccessRevision ?? 0,
  });
  const rotated = await AuthSessionModel.updateOne({ _id: session._id, tenantId: input.tenant._id, userId: payload.sub, refreshTokenHash: storedHash, ...activeSessionFilter() }, { $set: {
    refreshTokenHash: hashRefreshToken(tokens.refreshToken),
    lastUsedAt: new Date(),
    expiresAt: renewedSessionExpiration(session.createdAt, env.jwtRefreshCookieMaxAgeMs),
    ipAddress: input.ipAddress?.slice(0, 80),
    userAgent: input.userAgent?.slice(0, 500),
  } }).exec();
  if (!rotated.modifiedCount) {
    throw new AppError("Cette session a déjà été renouvelée.", 409, "AUTH_REFRESH_CONFLICT");
  }
  return { user: serializeUser(user), tokens };
}

export async function getAuthenticatedUser(input: {
  tenant: TenantDocument; userId: string; expectedVersion?: number; expectedTenantAccessVersion?: number;
}): Promise<PublicUser> {
  assertTenantPlatformAccess(input.tenant, input.expectedTenantAccessVersion);
  const user = await (UserModel as any).findOne({
    _id: input.userId, tenantId: input.tenant._id, isActive: true,
  }).exec() as UserDocument | null;
  if (!user) throw new AppError("Utilisateur introuvable ou inactif.", 401, "AUTH_USER_NOT_FOUND");
  assertUserPlatformAccess(user);
  if (input.expectedVersion !== undefined) assertCredentialVersion(input.expectedVersion, user.authVersion);
  return serializeUser(user);
}

export async function changeOwnPassword(input: {
  tenant: TenantDocument; userId: string; data: ChangePasswordInput;
  ipAddress?: string; userAgent?: string;
}): Promise<AuthResult> {
  assertTenantPlatformAccess(input.tenant);
  const user = await (UserModel as any).findOne({
    _id: input.userId, tenantId: input.tenant._id, isActive: true,
  }).select("+passwordHash").exec() as UserDocument | null;
  if (!user || !user.passwordHash) throw new AppError("Utilisateur introuvable ou inactif.", 401, "AUTH_USER_NOT_FOUND");
  assertUserPlatformAccess(user);
  if (!await bcrypt.compare(input.data.currentPassword, user.passwordHash)) {
    throw new AppError("Le mot de passe actuel est incorrect.", 400, "AUTH_CURRENT_PASSWORD_INVALID");
  }
  if (await bcrypt.compare(input.data.newPassword, user.passwordHash)) {
    throw new AppError("Le nouveau mot de passe doit être différent de l'ancien.", 400, "AUTH_PASSWORD_REUSED");
  }
  const passwordHash = await bcrypt.hash(input.data.newPassword, env.passwordSaltRounds);
  const updated = await (UserModel as any).findOneAndUpdate({ _id: user._id, tenantId: input.tenant._id, isActive: true, saasAccessBlocked: { $ne: true }, passwordHash: user.passwordHash }, {
    $set: { passwordHash, mustChangePassword: false }, $inc: { authVersion: 1 },
  }, { returnDocument: "after" }).exec() as UserDocument | null;
  if (!updated) throw new AppError("Le compte a été modifié. Veuillez vous reconnecter.", 409, "AUTH_PASSWORD_CHANGE_CONFLICT");
  await AuthSessionModel.updateMany({ tenantId: input.tenant._id, userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } }).exec();
  return createSessionForUser({ user: updated, tenant: input.tenant, ipAddress: input.ipAddress, userAgent: input.userAgent });
}

export async function logoutUserSession(input: {
  refreshToken?: string; accessToken?: string;
}): Promise<void> {
  let payload: AuthTokenPayload | undefined;
  try {
    if (input.refreshToken) payload = verifyRefreshToken(input.refreshToken);
  } catch { /* Try the access token if the refresh token expired. */ }
  try {
    if (!payload && input.accessToken) payload = verifyAccessToken(input.accessToken);
  } catch { /* Invalid cookies can still be cleared. */ }
  if (payload) await AuthSessionModel.deleteOne({
    _id: payload.sid, tenantId: payload.tid, userId: payload.sub,
  }).exec();
}
