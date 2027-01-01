import multer from "multer";
import type { Request, Response } from "express";
import type { ClientSession, Types } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { SaasSupportAttachmentModel } from "./saas-crm.models.js";
import { MAX_SUPPORT_FILE_SIZE, MAX_SUPPORT_FILES_PER_MESSAGE, validateSupportFiles } from "./saas-support.policy.js";

const multipart = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_SUPPORT_FILE_SIZE, files: MAX_SUPPORT_FILES_PER_MESSAGE, fields: 1, fieldSize: 24 * 1024, parts: MAX_SUPPORT_FILES_PER_MESSAGE + 2 } }).array("files", MAX_SUPPORT_FILES_PER_MESSAGE);
let uploads = 0;
type Files = ReturnType<typeof validateSupportFiles>;
// Small in-memory upload budget on constrained hosts. Non-multipart requests retain the original JSON API.
export async function withSupportPayload<T>(req: Request, res: Response, operation: (body: unknown, files: Files) => Promise<T>): Promise<T> {
  if (!req.is("multipart/form-data")) return operation(req.body, []);
  if (uploads >= 4) throw new AppError("Le service de pièces jointes est occupé. Réessayez dans quelques instants.", 429, "SAAS_SUPPORT_UPLOAD_BUSY");
  uploads++;
  try {
    await new Promise<void>((resolve, reject) => multipart(req, res, error => error ? reject(new AppError("Pièces jointes invalides : 2 fichiers de 1 Mo maximum par message.", 400, "SAAS_SUPPORT_UPLOAD_INVALID")) : resolve()));
    if (!req.body || Object.keys(req.body).length !== 1 || typeof req.body.payload !== "string") throw new AppError("Formulaire de ticket invalide.", 400, "SAAS_SUPPORT_UPLOAD_INVALID");
    let payload: unknown;
    try { payload = JSON.parse(req.body.payload); } catch { throw new AppError("Formulaire de ticket invalide.", 400, "SAAS_SUPPORT_UPLOAD_INVALID"); }
    const files = validateSupportFiles(Array.isArray(req.files) ? req.files : []);
    return await operation(payload, files);
  } finally { uploads--; }
}
export async function saveSupportFiles(files: Files, tenantId: Types.ObjectId, ticketId: Types.ObjectId, messageId: Types.ObjectId, session: ClientSession) {
  if (files.length) await SaasSupportAttachmentModel.create(files.map(({ id, ...file }) => ({ _id: id, ...file, tenantId, ticketId, messageId })), { session });
  return files.map(({ content: _content, ...metadata }) => metadata);
}
