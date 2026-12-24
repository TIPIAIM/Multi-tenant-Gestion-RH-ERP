import { randomInt } from "node:crypto";
import { z } from "zod";

// bcrypt processes at most 72 UTF-8 bytes, not 72 Unicode characters.
export const newPasswordSchema = z.string()
  .min(12, "Le mot de passe doit contenir au moins 12 caractères.")
  .refine(value => Buffer.byteLength(value, "utf8") <= 72, "Le mot de passe ne doit pas dépasser 72 octets UTF-8.");

// Allow previously issued passwords to be entered, but bound input work.
export const existingPasswordSchema = z.string().min(1, "Le mot de passe est obligatoire.").max(1024);

export function generateTemporaryPassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@$!";
  return Array.from({ length: 20 }, () => alphabet[randomInt(alphabet.length)]).join("");
}
