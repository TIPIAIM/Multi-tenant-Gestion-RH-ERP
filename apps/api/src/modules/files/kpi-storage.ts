import { randomUUID } from "node:crypto";
import { createReadStream, lstatSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import type { Response } from "express";
import {
  destroyPrivateDocument,
  openPrivateAgentDocumentStream,
  uploadPrivateRawDocument,
} from "../../config/cloudinary.js";
import { AppError } from "../../core/errors/app-error.js";
import type { Storage } from "./files.types.js";

type Scope = {
  tenantId: string;
  module: "roadmaps" | "tasks";
  recordId: string;
};

type Evidence = {
  originalName: string;
  mimeType: string;
  storagePublicId?: string;
  storagePath?: string;
  storedFileName?: string;
};

const apiDirectory = fileURLToPath(new URL("../../../", import.meta.url));

function prefix(scope: Scope): string {
  return `rh-platform/tenants/${scope.tenantId.toLowerCase()}/${scope.module}/${scope.recordId.toLowerCase()}/kpi/`;
}

export function kpiLocalStorage(scope: Scope, file: Evidence, includeMissing = false): Extract<Storage, { kind: "local" }> | undefined {
  const name = file.storedFileName ?? basename((file.storagePath ?? "").replaceAll("\\", "/"));
  if (!/^[a-f\d]+-[a-f\d-]{36}\.[a-z\d.]+$/i.test(name)) return undefined;
  const folder = scope.module === "roadmaps" ? "roadmap-kpis" : "task-kpis";
  const roots = [
    join(apiDirectory, "storage", "private", folder),
    resolve(apiDirectory, "..", "..", "storage", "private", folder),
  ];
  const configured = (scope.module === "roadmaps" ? process.env.ROADMAP_KPI_STORAGE_DIR : process.env.TASK_KPI_STORAGE_DIR)?.trim();
  if (configured) roots.unshift(resolve(apiDirectory, configured));
  const candidates = [...new Set(roots)].map((base) => {
    const root = scope.module === "tasks" ? join(base, scope.tenantId.toLowerCase(), scope.recordId.toLowerCase()) : base;
    return { kind: "local" as const, root, path: join(root, name) };
  });
  return candidates.find(({ path }) => lstatSync(path, { throwIfNoEntry: false })?.isFile()) ??
    (includeMissing ? candidates[0] : undefined);
}

export function kpiCloudStorage(scope: Scope, file: Evidence): Extract<Storage, { id: string }> | undefined {
  if (!file.storagePublicId) return undefined;
  const key = file.storagePublicId.slice(prefix(scope).length);
  if (!file.storagePublicId.startsWith(prefix(scope)) || !/^[a-f\d-]+\.[a-z\d]+$/i.test(key)) {
    throw new AppError("La pièce KPI ne relève pas de cet espace.", 403, "KPI_STORAGE_SCOPE_FORBIDDEN");
  }
  return { kind: "raw", id: file.storagePublicId, delivery: "private", format: extname(key).slice(1) };
}

export async function uploadKpiEvidence(scope: Scope, originalName: string, buffer: Buffer, key: string = randomUUID()) {
  if (!buffer.length) throw new AppError("La pièce KPI est vide.", 400, "KPI_FILE_EMPTY");
  const extension = extname(originalName).toLowerCase();
  const format = /^\.[a-z\d]{1,10}$/.test(extension) ? extension : ".bin";
  const publicId = `${prefix(scope)}${key}${format}`;
  const uploaded = await uploadPrivateRawDocument({ publicId, originalFileName: originalName, fileBuffer: buffer });
  if (uploaded.publicId !== publicId || uploaded.bytes !== buffer.length) {
    throw new AppError("Le stockage n’a pas confirmé la copie complète de la pièce KPI.", 502, "KPI_UPLOAD_INCOMPLETE");
  }
  return publicId;
}

export async function openKpiCloudEvidence(scope: Scope, file: Evidence) {
  const storage = kpiCloudStorage(scope, file);
  if (storage) return openPrivateAgentDocumentStream({ publicId: storage.id, originalFileName: storage.id });
}

export async function sendKpiEvidence(response: Response, scope: Scope, file: Evidence) {
  let local: ReturnType<typeof kpiLocalStorage>;
  const remote = await openKpiCloudEvidence(scope, file).catch((error: unknown) => {
    if (!(error instanceof AppError) || ![502, 503].includes(error.statusCode)) throw error;
    local = kpiLocalStorage(scope, file);
    if (!local) throw error;
    return undefined;
  });
  if (!remote) local ??= kpiLocalStorage(scope, file);
  if (!remote && !local) {
    throw new AppError("La pièce KPI n’est plus disponible sur le serveur.", 404,
      scope.module === "roadmaps" ? "ROADMAP_KPI_FILE_MISSING" : "TASK_KPI_FILE_MISSING");
  }
  response.attachment(file.originalName);
  response.type(file.mimeType);
  response.setHeader("Cache-Control", "private, no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  await pipeline(remote?.stream ?? createReadStream(local!.path), response);
}

export async function removeKpiEvidence(scope: Scope, file: Evidence) {
  try {
    const remote = kpiCloudStorage(scope, file);
    if (remote) await destroyPrivateDocument(remote.id);
    const local = kpiLocalStorage(scope, file);
    if (local) await unlink(local.path);
  } catch {
    console.warn("[KPI] Nettoyage différé d’une pièce remplacée ou supprimée.");
  }
}
