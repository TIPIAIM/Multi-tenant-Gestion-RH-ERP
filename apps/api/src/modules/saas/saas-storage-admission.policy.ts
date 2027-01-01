import { AppError } from "../../core/errors/app-error.js";

export type StorageDemand = { mongoBytes: number; cloudBytes: number };
export type StorageResource = "MONGODB" | "CLOUDINARY";
export const STORAGE_QUOTA_CODE = "STORAGE_QUOTA_EXCEEDED";

export function storageUnavailable() {
  return new AppError("La capacité de stockage ne peut pas être vérifiée actuellement. Aucun fichier n'a été enregistré. Réessayez dans quelques instants.", 503, "STORAGE_QUOTA_UNAVAILABLE");
}

export function checkStorageCapacity(resource: StorageResource, limitMiB: number | null, usedBytes: number | null, requestedBytes: number) {
  if (!requestedBytes || limitMiB === null) return;
  if (usedBytes === null || !Number.isSafeInteger(usedBytes) || usedBytes < 0 ||
    !Number.isSafeInteger(requestedBytes) || requestedBytes < 0) throw storageUnavailable();
  const limitBytes = limitMiB * 1024 ** 2;
  if (usedBytes + requestedBytes > limitBytes) {
    throw new AppError(
      "Votre espace de stockage " + (resource === "MONGODB" ? "MongoDB" : "Cloudinary") +
      " est rempli ou insuffisant pour cet envoi. Aucun fichier de cet envoi n'a été enregistré. Veuillez acheter du stockage supplémentaire ou libérer de l'espace.",
      409, STORAGE_QUOTA_CODE, { resource, usedBytes, limitBytes, requestedBytes });
  }
}

// MongoDB stores upload metadata, messages, and references even for Cloudinary files.
export const uploadMetadataBytes = 64 * 1024;
export function cloudFileDemand(sizes: number[], minimumImageBytes = 0, bodyBytes = 0): StorageDemand {
  if (!sizes.length) return { mongoBytes: 0, cloudBytes: 0 };
  return { mongoBytes: sizes.length * uploadMetadataBytes + bodyBytes,
    cloudBytes: sizes.reduce((total, size) => total + Math.max(size, minimumImageBytes), 0) };
}
export function databaseFileDemand(sizes: number[]): StorageDemand {
  return { mongoBytes: sizes.reduce((total, size) => total + size + uploadMetadataBytes + Math.ceil(size / (255 * 1024)) * 256, 0), cloudBytes: 0 };
}
