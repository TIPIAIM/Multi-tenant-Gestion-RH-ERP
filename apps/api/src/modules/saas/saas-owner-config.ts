import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { generateTemporaryPassword } from "../auth/password-policy.js";
import { operatorAccounts } from "./saas-policy.js";

/** One private, non-self-registerable workspace; never reuse a customer tenant. */
export { SAAS_OWNER_SLUG } from "./saas-policy.js";
const objectId = z.string().regex(/^[a-f\d]{24}$/i).transform(value => value.toLowerCase());
const ownerIdentitySchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  email: z.string().trim().toLowerCase().email().max(180),
}).strict();
const ownerBootstrapSchema = ownerIdentitySchema.extend({
  tenantId: objectId,
  userId: objectId,
  // The preparer always uses bcrypt cost 12 (no raw password in Render).
  passwordHash: z.string().regex(/^\$2[aby]\$12\$[./A-Za-z0-9]{53}$/),
}).strict().refine(value => value.tenantId !== value.userId);

export type OwnerBootstrap = z.infer<typeof ownerBootstrapSchema>;

export class OwnerBootstrapError extends Error {
  constructor(message: string) { super(message); this.name = "OwnerBootstrapError"; }
}

export function ownerOperatorPair(value: Pick<OwnerBootstrap, "tenantId" | "userId">) {
  return `${value.tenantId}:${value.userId}`;
}

/** Never include the raw JSON, hash, or email in an error or a server log. */
export function parseOwnerBootstrap(raw?: string, allowed = operatorAccounts()): OwnerBootstrap | null {
  if (!raw?.trim()) return null;
  if (raw.length > 4096) throw new OwnerBootstrapError("Configuration propriétaire invalide.");
  let input: unknown;
  try { input = JSON.parse(raw); } catch { throw new OwnerBootstrapError("Configuration propriétaire JSON invalide."); }
  const parsed = ownerBootstrapSchema.safeParse(input);
  if (!parsed.success) throw new OwnerBootstrapError("Configuration propriétaire incomplète ou invalide. Utilisez la commande de préparation.");
  if (!allowed.includes(ownerOperatorPair(parsed.data))) {
    throw new OwnerBootstrapError("La paire du compte propriétaire doit figurer dans SAAS_OPERATOR_ACCOUNTS.");
  }
  return parsed.data;
}

/** Offline preparation: no dependency on the database or the application's .env. */
export async function prepareOwnerBootstrap(fullName: string, email: string) {
  const identity = ownerIdentitySchema.safeParse({ fullName, email });
  if (!identity.success) throw new OwnerBootstrapError("Saisissez un nom complet et une adresse email valides.");
  const temporaryPassword = generateTemporaryPassword();
  const config = ownerBootstrapSchema.parse({
    ...identity.data,
    tenantId: randomBytes(12).toString("hex"),
    userId: randomBytes(12).toString("hex"),
    passwordHash: await bcrypt.hash(temporaryPassword, 12),
  });
  return { temporaryPassword, config, operatorPair: ownerOperatorPair(config) };
}
