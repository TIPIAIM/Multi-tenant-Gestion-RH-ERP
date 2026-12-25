import { extname } from "node:path";
import type {
  NextFunction,
  Request,
  Response,
} from "express";
import multer from "multer";
import { AppError } from "../../core/errors/app-error.js";
import { getPublishedModuleSettings } from "../settings/settings.module-runtime.js";

const allowedMimeTypes = new Set([
  "application/pdf",

  "image/jpeg",
  "image/png",
  "image/webp",

  "application/msword",

  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",

  "application/vnd.ms-excel",

  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

const allowedExtensions = new Set([
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
]);

function createUploader(maximumFileSize: number, configuredTypes: string[]) {
  return multer({
    storage: multer.memoryStorage(),

    limits: {
      files: 1,
      fileSize: maximumFileSize,
    },

    fileFilter: (_request, file, callback) => {
      const extension = extname(
        file.originalname,
      ).toLowerCase();

      const isAuthorizedMimeType = allowedMimeTypes.has(
        file.mimetype,
      );

      const isAuthorizedExtension = allowedExtensions.has(
        extension,
      );

      if (!isAuthorizedMimeType || !isAuthorizedExtension || !configuredTypes.includes(file.mimetype)) {
        callback(
          new AppError(
            "Ce format est refusé par la politique de dépôt des documents agent.",
            400,
            "AGENT_DOCUMENT_FILE_TYPE_INVALID",
          ),
        );

        return;
      }

      callback(null, true);
    },
  });
}

export async function uploadAgentDocumentMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): Promise<void> {
  if (!request.tenant) {
    next(new AppError("Organisation introuvable.", 401, "TENANT_REQUIRED"));
    return;
  }
  const { documents } = await getPublishedModuleSettings(request.tenant._id);
  createUploader(documents.maximumFileSizeMb * 1024 * 1024, documents.allowedMimeTypes).single("file")(
    request,
    response,
    (error: unknown) => {
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
        next(new AppError(`Le fichier dépasse la limite publiée de ${documents.maximumFileSizeMb} Mo.`, 413, "AGENT_DOCUMENT_FILE_TOO_LARGE"));
        return;
      }
      if (error) {
        next(error);

        return;
      }

      if (!request.file) {
        next(
          new AppError(
            "Aucun fichier n'a été transmis.",
            400,
            "AGENT_DOCUMENT_FILE_REQUIRED",
          ),
        );

        return;
      }

      next();
    },
  );
}
