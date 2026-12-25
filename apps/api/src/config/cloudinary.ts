import { randomUUID } from "node:crypto";
import { basename, extname } from "node:path";
import { Readable } from "node:stream";
import type {
  ReadableStream as NodeWebReadableStream,
} from "node:stream/web";
import { v2 as cloudinary } from "cloudinary";
import { AppError } from "../core/errors/app-error.js";
import { getCloudinaryConfig } from "./env.js";

let isCloudinaryConfigured = false;

function configureCloudinary(): void {
  if (isCloudinaryConfigured) {
    return;
  }

  try {
    const config = getCloudinaryConfig();

    cloudinary.config({
      cloud_name: config.cloudName,
      api_key: config.apiKey,
      api_secret: config.apiSecret,
      secure: true,
    });

    isCloudinaryConfigured = true;
  } catch {
    throw new AppError(
      "Le stockage sécurisé des documents RH n’est pas encore configuré.",
      503,
      "CLOUDINARY_NOT_CONFIGURED",
    );
  }
}

function sanitizeFileName(fileName: string): string {
  const extension = extname(fileName).toLowerCase();

  const baseName = basename(fileName, extension)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  return `${baseName || "document"}${extension}`;
}

function getRawFormat(originalFileName: string): string {
  const format = extname(originalFileName)
    .replace(".", "")
    .toLowerCase();

  if (!format) {
    throw new AppError(
      "Le format du document est introuvable.",
      500,
      "DOCUMENT_FORMAT_MISSING",
    );
  }

  return format;
}

type UploadPrivateDocumentInput = {
  tenantSlug: string;
  agentId: string;
  originalFileName: string;
  fileBuffer: Buffer;
};

type UploadedPrivateDocument = {
  publicId: string;
  bytes: number;
};

type PrivateDocumentStreamInput = {
  publicId: string;
  originalFileName: string;
};

type PrivateDocumentStream = {
  stream: Readable;
  contentLength?: number;
};

export async function uploadPrivateAgentDocument(
  input: UploadPrivateDocumentInput,
): Promise<UploadedPrivateDocument> {
  const documentKey = randomUUID();

  const safeFileName = sanitizeFileName(
    input.originalFileName,
  );

  const publicId = [
    "fades-rh",
    input.tenantSlug,
    "agents",
    input.agentId,
    `${documentKey}-${safeFileName}`,
  ].join("/");

  return uploadPrivateRawDocument({ ...input, publicId });
}

export async function uploadPrivateRawDocument(input: {
  publicId: string;
  originalFileName: string;
  fileBuffer: Buffer;
}): Promise<UploadedPrivateDocument> {
  configureCloudinary();

  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        resource_type: "raw",
        type: "private",
        public_id: input.publicId,
        overwrite: false,
        invalidate: true,
        filename_override: input.originalFileName,
        timeout: 30_000,
      },
      (error, result) => {
        if (error || !result) {
          reject(
            error ??
              new Error(
                "Le stockage sécurisé n'a pas retourné de résultat.",
              ),
          );

          return;
        }

        resolve({
          publicId: result.public_id,
          bytes: result.bytes ?? input.fileBuffer.length,
        });
      },
    );

    uploadStream.once("error", reject);
    uploadStream.end(input.fileBuffer);
  });
}

function createPrivateSourceUrl(
  publicId: string,
  originalFileName: string,
): string {
  configureCloudinary();

  return cloudinary.utils.private_download_url(
    publicId,
    getRawFormat(originalFileName),
    {
      resource_type: "raw",
      type: "private",
      attachment: false,
      expires_at: Math.floor(Date.now() / 1000) + 75,
    },
  );
}

export async function openPrivateAgentDocumentStream(
  input: PrivateDocumentStreamInput,
): Promise<PrivateDocumentStream> {
  const sourceUrl = createPrivateSourceUrl(
    input.publicId,
    input.originalFileName,
  );

  try {
    const upstreamResponse = await fetch(sourceUrl, {
      redirect: "follow",
      signal: AbortSignal.timeout(30_000),
    });

    if (!upstreamResponse.ok || !upstreamResponse.body) {
      throw new AppError(
        "Le fichier sécurisé est temporairement indisponible.",
        502,
        "DOCUMENT_STORAGE_UNAVAILABLE",
      );
    }

    const contentLength = Number(
      upstreamResponse.headers.get("content-length") ?? "",
    );

    return {
      stream: Readable.fromWeb(
        upstreamResponse.body as unknown as NodeWebReadableStream,
      ),

      contentLength: Number.isFinite(contentLength)
        ? contentLength
        : undefined,
    };
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }

    throw new AppError(
      "Impossible de récupérer le document sécurisé.",
      502,
      "DOCUMENT_STORAGE_UNAVAILABLE",
    );
  }
}

export async function destroyPrivateDocument(
  publicId: string,
): Promise<void> {
  configureCloudinary();

  await cloudinary.uploader.destroy(publicId, {
    resource_type: "raw",
    type: "private",
    invalidate: true,
  });
}
