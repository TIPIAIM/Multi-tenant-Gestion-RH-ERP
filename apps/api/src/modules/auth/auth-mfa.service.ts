import { z } from "zod";
import "../../config/env.js";
import { AppError } from "../../core/errors/app-error.js";
import { UserModel } from "../users/user.model.js";
import type { User } from "../users/user.types.js";
import { createMfaMaterial, matchTotp, MFA_SETUP_TTL_MS, openMfa, recoveryHash, sealMfa } from "./auth-mfa.policy.js";

// Require an explicit stable encryption key in every environment: a local
// development server may share the production database, so falling back to a
// locally different JWT secret could lock an enrolled user out on Render.
function configuredRoot() { const key = process.env.AUTH_MFA_ENCRYPTION_KEY; return key && /^[a-f\d]{64}$/i.test(key) ? key : undefined; }
export function mfaAvailable() { return Boolean(configuredRoot()); }
function rootKey() {
  const key = configuredRoot();
  if (key) return key;
  throw new AppError("Configuration de la double authentification indisponible.", 503, "AUTH_MFA_CONFIGURATION");
}
const purpose = (tenantId: string, userId: string) => `totp:${tenantId}:${userId}`;
export type MfaAccount = Pick<User, "tenantId" | "authMfa" | "authVersion"> & { id: string };
const unauthorized = () => new AppError("Code incorrect, expiré ou déjà utilisé. Essayez un nouveau code ou un code de secours.", 401, "AUTH_SECOND_FACTOR_INVALID");
export const credentialRevisionFilter = (revision: number) => revision === 0 ? { $or: [{ authVersion: 0 }, { authVersion: { $exists: false } }] } : { authVersion: revision };
export function mfaStatus(account: MfaAccount) { return { configured: mfaAvailable(), enabled: Boolean(account.authMfa), remainingRecoveryCodes: account.authMfa?.recoveryHashes.length ?? 0, enabledAt: account.authMfa?.enabledAt ?? null }; }
export function beginMfa(account: MfaAccount, sessionId: string) {
  if (account.authMfa) throw new AppError("La double authentification est déjà active.", 409, "AUTH_MFA_ALREADY_ENABLED");
  const material = createMfaMaterial(), expiresAt = Date.now() + MFA_SETUP_TTL_MS;
  const setupToken = sealMfa(JSON.stringify({ userId: account.id, tenantId: String(account.tenantId), sessionId, revision: account.authVersion ?? 0, expiresAt, secret: material.secret, hashes: material.hashes }), rootKey(), "setup");
  return { secret: material.secret, recoveryCodes: material.recoveryCodes, setupToken, expiresAt };
}
const setupSchema = z.object({ userId: z.string(), tenantId: z.string(), sessionId: z.string(), revision: z.number().int().nonnegative(), expiresAt: z.number(), secret: z.string().regex(/^[A-Z2-7]{32}$/), hashes: z.array(z.string().regex(/^[a-f0-9]{64}$/)).length(8) });
export function confirmMfa(account: MfaAccount, sessionId: string, setupToken: string, code: string) {
  let setup: z.infer<typeof setupSchema>;
  try { setup = setupSchema.parse(JSON.parse(openMfa(setupToken, rootKey(), "setup"))); } catch { throw new AppError("Configuration expirée ou invalide. Recommencez.", 400, "AUTH_MFA_SETUP_INVALID"); }
  if (account.authMfa || setup.userId !== account.id || setup.tenantId !== String(account.tenantId) || setup.sessionId !== sessionId || setup.revision !== (account.authVersion ?? 0) || setup.expiresAt <= Date.now()) throw new AppError("Configuration expirée ou invalide. Recommencez.", 400, "AUTH_MFA_SETUP_INVALID");
  const lastCounter = matchTotp(setup.secret, code);
  if (lastCounter === null) throw unauthorized();
  return { secret: sealMfa(setup.secret, rootKey(), purpose(String(account.tenantId), account.id)), recoveryHashes: setup.hashes, lastCounter, enabledAt: new Date() };
}
export function mfaProof(account: MfaAccount, code: string) {
  const mfa = account.authMfa;
  if (!mfa) throw unauthorized();
  const hash = recoveryHash(code);
  if (hash && mfa.recoveryHashes.includes(hash)) return { recoveryHash: hash, counter: null };
  let secret: string;
  try { secret = openMfa(mfa.secret, rootKey(), purpose(String(account.tenantId), account.id)); }
  catch { throw new AppError("Double authentification momentanément indisponible. Utilisez un code de secours valide.", 503, "AUTH_MFA_CONFIGURATION"); }
  const counter = matchTotp(secret, code, Date.now(), mfa.lastCounter);
  if (counter === null) throw unauthorized();
  return { recoveryHash: null, counter };
}
export async function requireSecondFactor(account: MfaAccount, code?: string) {
  if (!account.authMfa) return;
  if (!code) throw new AppError("Saisissez le code de votre application d'authentification ou un code de secours.", 428, "AUTH_SECOND_FACTOR_REQUIRED");
  const proof = mfaProof(account, code);
  const scope = { _id: account.id, tenantId: account.tenantId, isActive: true, saasAccessBlocked: { $ne: true }, "authMfa.secret": account.authMfa.secret, ...credentialRevisionFilter(account.authVersion ?? 0) };
  // Single use across concurrent requests; never reuse a TOTP or recovery code.
  const updated = proof.recoveryHash ? await UserModel.updateOne({ ...scope, "authMfa.recoveryHashes": proof.recoveryHash }, { $pull: { "authMfa.recoveryHashes": proof.recoveryHash } }).exec() : await UserModel.updateOne({ ...scope, "authMfa.lastCounter": { $lt: proof.counter } }, { $set: { "authMfa.lastCounter": proof.counter } }).exec();
  if (updated.modifiedCount !== 1) throw unauthorized();
}
