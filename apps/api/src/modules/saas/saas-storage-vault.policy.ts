import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";

export const VAULT_MAX_FILE_BYTES = 10 * 1024 ** 2;
export const VAULT_MAX_TOTAL_BYTES = 100 * 1024 ** 2;
export const VAULT_MAX_ASSETS = 10_000;
export const VAULT_MIN_DELETE_AGE = 3600_000;
export const fileKey = z.string().regex(/^[a-f\d]{64}$/);
export const fileAction = z.enum(["archive", "backup", "delete", "restore", "download", "download-copy"]);
export const actionInput = z.object({ reason: z.string().trim().min(5).max(300), version: fileKey, confirmation: z.enum(["SUPPRIMER", "RESTAURER"]).optional() }).strict();
export const filesQuery = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), q: z.string().trim().max(100).default(""), state: z.enum(["ALL", "ACTIVE", "ARCHIVED", "TRASHED"]).default("ALL"),
  source: z.enum(["ALL", "CLOUD", "SUPPORT", "BACKUP"]).default("ALL") }).strict();
export type CloudAsset = { key: string; publicId: string; assetId: string; resourceType: "raw" | "image"; delivery: "private" | "upload" | "authenticated"; format: string; version: number; bytes: number; name: string; createdAt: string };
export const assetKey = (resourceType: string, delivery: string, publicId: string) => createHash("sha256").update(JSON.stringify([resourceType, delivery, publicId])).digest("hex");
export const mongoFileKey = (source: "SUPPORT" | "BACKUP", id: string) => createHash("sha256").update(JSON.stringify([source, id])).digest("hex");
export const contentHash = (value: Buffer) => createHash("sha256").update(value).digest("hex");
export const fileRevision = (a: CloudAsset) => contentHash(Buffer.from(JSON.stringify([a.key, a.assetId, a.version, a.bytes])));
export const mongoRevision = (key: string, bytes: number, createdAt: string) => contentHash(Buffer.from(JSON.stringify([key, bytes, createdAt])));
export const scopedAsset = (publicId: string, tenant: { id: string; slug: string }) => publicId.startsWith(`fades-rh/${tenant.slug}/`) || publicId.startsWith(`rh-platform/tenants/${tenant.id}/`);
export function sameAsset(a: CloudAsset, b: CloudAsset) { return a.key === b.key && a.assetId === b.assetId && a.version === b.version && a.bytes === b.bytes; }
export function assertRemovable(input: { archived: boolean; copied: boolean; referenced: boolean; createdAt: string; now?: number; confirmation?: string }) {
  if (input.confirmation !== "SUPPRIMER") throw new AppError("Confirmez la suppression.", 422, "VAULT_CONFIRMATION");
  if (!input.archived || !input.copied) throw new AppError("Archivez et sauvegardez d'abord cette pièce.", 409, "VAULT_BACKUP_REQUIRED");
  if (input.referenced) throw new AppError("Cette pièce est encore référencée. Retirez-la depuis le module concerné ; aucune donnée n'a été supprimée.", 409, "VAULT_REFERENCED");
  if (!Number.isFinite(Date.parse(input.createdAt)) || (input.now ?? Date.now()) - Date.parse(input.createdAt) < VAULT_MIN_DELETE_AGE) throw new AppError("Pièce récente : attendez la fin des opérations de dépôt.", 409, "VAULT_RECENT");
}
const magic = Buffer.from("RH-VAULT-1\n");
const aad = (tenantId: string, key: string) => Buffer.from(`RH-VAULT-1:${tenantId}:${key}`);
export function sealPiece(content: Buffer, tenantId: string, key: string, secret: Buffer) {
  if (!content.length || content.length > VAULT_MAX_FILE_BYTES || secret.length !== 32) throw new AppError("Pièce ou chiffrement non admissible.", 422, "VAULT_SIZE");
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", secret, iv); cipher.setAAD(aad(tenantId, key));
  const encrypted = Buffer.concat([cipher.update(content), cipher.final()]); return Buffer.concat([magic, iv, cipher.getAuthTag(), encrypted]);
}
export function unsealPiece(content: Buffer, tenantId: string, key: string, secret: Buffer) {
  const offset = magic.length;
  if (content.length <= offset + 28 || content.length > VAULT_MAX_FILE_BYTES + offset + 28 || !content.subarray(0, offset).equals(magic)) throw new Error("Invalid archive");
  const decipher = createDecipheriv("aes-256-gcm", secret, content.subarray(offset, offset + 12)); decipher.setAAD(aad(tenantId, key)); decipher.setAuthTag(content.subarray(offset + 12, offset + 28));
  return Buffer.concat([decipher.update(content.subarray(offset + 28)), decipher.final()]);
}
