import { withStorageAdmission } from "../saas/saas-storage-admission.js";
import { cloudFileDemand } from "../saas/saas-storage-admission.policy.js";
import { assertManagedModuleAccess } from "../saas/saas-module-access.policy.js";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { Router } from "express";
import mongoose, { Schema, Types } from "mongoose";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { AppError } from "../../core/errors/app-error.js";
import { AgentModel } from "../agents/agent.model.js";
import { UserModel } from "../users/user.model.js";
import { resolveTenantSettings } from "../settings/settings.resolver.js";
import { buildDefaultTenantSettings } from "../settings/settings.defaults.js";
import type { TenantDocument } from "../tenants/tenant.types.js";
import { getTenantDocumentMarks, loadTenantDocumentMark } from "../settings/settings-document-marks.js";
import { loadPayslipLogo } from "../settings/settings-print-logo.js";
import { openPrivateAgentDocumentStream, uploadPrivateRawDocument } from "../../config/cloudinary.js";
import { createPieceTransfer } from "../piece-transfers/piece-transfer.service.js";
import { createPieceTransferSchema } from "../piece-transfers/piece-transfer.schema.js";

const labels = {
  "attestation-stage": "Attestation de stage",
  "attestation-travail": "Attestation de travail",
  "certificat-stage": "Certificat de stage",
  "certificat-travail": "Certificat de travail",
} as const;
const id = z.string().regex(/^[a-f\d]{24}$/i);
const input = z.object({
  agentId: id,
  kind: z.enum(["attestation-stage", "attestation-travail", "certificat-stage", "certificat-travail"]),
  director: z.string().trim().min(2).max(120),
  notes: z.string().trim().max(350).default(""),
});
const approval = input.extend({ previewRevision: z.string().regex(/^[a-f\d]{64}$/), accepted: z.literal(true) });
const schema = new Schema({
  tenantId: { type: Schema.Types.ObjectId, required: true },
  agentId: { type: Schema.Types.ObjectId, required: true },
  kind: { type: String, required: true },
  title: { type: String, required: true },
  agentName: { type: String, required: true },
  issuedAt: { type: Date, required: true },
  issuedBy: { type: Schema.Types.ObjectId, required: true },
  storageId: { type: String, required: true },
  shareState: String,
  communicationId: String,
});
schema.index({ tenantId: 1, agentId: 1, issuedAt: -1 });
const Document = mongoose.model("EmploymentDocument", schema);
const fail = (message: string, status = 409) => new AppError(message, status, "EMPLOYMENT_DOCUMENT_UNAVAILABLE");
const canIssue = (role: string) => role === "RH_MANAGER" || role === "TENANT_ADMIN";
const date = (value: Date) => new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(value);
const day = (value: Date) => value.toISOString().slice(0, 10);

export function assertEmploymentDocumentEligibility(values: {
  contractType: string; employmentStatus: string; start?: Date; end?: Date;
  internship: boolean; certificate: boolean; issuedAt: Date;
}) {
  const { contractType, employmentStatus, start, end, internship, certificate, issuedAt } = values;
  if (internship !== (contractType === "INTERNSHIP")) throw fail("Le type de document doit correspondre au contrat de l’agent.");
  if (!start || day(start) > day(issuedAt)) throw fail("Une date de début valide est nécessaire.");
  if (certificate) {
    if (employmentStatus !== "LEFT" || !end || day(end) > day(issuedAt) || end < start) {
      throw fail("Le certificat requiert un départ enregistré et une date de fin échue dans le dossier agent.");
    }
  } else if (!["ACTIVE", "ON_LEAVE"].includes(employmentStatus) || (end && day(end) < day(issuedAt))) {
    throw fail("L’attestation s’applique à une relation de travail ou de stage en cours.");
  }
}

async function prepare(tenant: TenantDocument, values: z.output<typeof input>) {
  const tenantId = tenant._id;
  const [agent, published, marks] = await Promise.all([
    AgentModel.findOne({ _id: values.agentId, tenantId }).lean().exec(),
    resolveTenantSettings({ tenantId }),
    getTenantDocumentMarks(tenantId),
  ]);
  const settings = published ?? buildDefaultTenantSettings({ legalName: tenant.legalName || tenant.name, shortName: tenant.name });
  if (!agent) throw fail("Agent introuvable.", 404);
  const internship = values.kind.endsWith("-stage");
  const certificate = values.kind.startsWith("certificat");
  const issuedAt = new Date();
  const start = agent.employmentStartDate;
  const end = agent.employmentEndDate;
  assertEmploymentDocumentEligibility({
    contractType: agent.contractType, employmentStatus: agent.employmentStatus, start, end, internship, certificate, issuedAt,
  });
  if (!marks.signature) throw fail("Ajoutez la signature du DG dans Configuration avant de préparer le document.");
  const [signature, logo] = await Promise.all([
    loadTenantDocumentMark(tenantId, "signature"),
    loadPayslipLogo({
      branding: { ...settings.branding, logoUrl: settings.branding.logoUrl || tenant.branding?.logoUrl },
    }),
  ]);
  if ((await getTenantDocumentMarks(tenantId)).revision !== marks.revision) {
    throw fail("La signature a changé. Actualisez l’aperçu.");
  }
  return {
    issuedAt, revision: marks.revision, signature, logo, title: labels[values.kind],
    company: settings.institution.legalName || tenant.legalName || tenant.name, primaryColor: settings.branding.primaryColor,
    agentName: [agent.firstName, agent.lastName].join(" "),
    start, end, jobTitle: agent.jobTitle, certificate, internship,
  };
}

function previewRevision(data: Awaited<ReturnType<typeof prepare>>, values: z.output<typeof input>) {
  const { issuedAt, revision, signature, logo, ...content } = data;
  return createHash("sha256")
    .update(JSON.stringify([day(issuedAt), revision, content, values.agentId, values.kind, values.director, values.notes]))
    .update(signature)
    .update(logo ?? Buffer.alloc(0))
    .digest("hex");
}

export async function renderPdf(data: Awaited<ReturnType<typeof prepare>>, values: z.output<typeof input>, draft: boolean) {
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 48, info: { Title: data.title } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", chunk => chunks.push(chunk));
    doc.once("end", () => resolve(Buffer.concat(chunks)));
    doc.once("error", reject);
  });
  if (data.logo) {
    doc.save().opacity(0.08).image(data.logo, 286, 165, { fit: [270, 250], align: "center", valign: "center" }).restore();
    doc.image(data.logo, 50, 44, { fit: [72, 60] });
  }
  doc.font("Helvetica-Bold").fillColor("#123142").fontSize(15).text(data.company, 140, 55, { width: 650 });
  if (draft) doc.fontSize(11).fillColor("#a23526").text("APERÇU • DOCUMENT NON VALIDÉ", 140, 87, { width: 650 });
  doc.moveTo(50, 120).lineTo(790, 120).strokeColor(data.primaryColor).stroke();
  doc.fillColor("#123142").fontSize(32).text(data.title, 50, 145, { width: 740, align: "center" });
  const relation = data.internship ? "un stage" : "une activité professionnelle";
  const period = data.certificate && data.end
    ? `a effectué ${relation} du ${date(data.start)} au ${date(data.end)}`
    : `effectue ${relation} au sein de notre entreprise depuis le ${date(data.start)}`;
  doc.font("Helvetica").fontSize(15).text(
    `Je soussigné, ${values.director}, directeur général de ${data.company}, atteste que ${data.agentName} ${period}, en qualité de ${data.jobTitle}.` +
      (!data.certificate && data.end ? ` La date de fin prévue est le ${date(data.end)}.` : ""),
    90, 225, { width: 660, lineGap: 5 },
  );
  if (values.notes) doc.fontSize(11).text(values.notes, 90, 330, { width: 660, height: 58, ellipsis: true });
  doc.fontSize(12).text(`Établi le ${date(data.issuedAt)}`, 505, 415, { width: 240, align: "center" });
  doc.image(data.signature, 545, 438, { fit: [160, 55], align: "center", valign: "center" });
  doc.font("Helvetica-Bold").fontSize(12).text(values.director, 505, 500, { width: 240, align: "center" });
  doc.font("Helvetica").text("Directeur général", 505, 519, { width: 240, align: "center" });
  doc.end();
  return done;
}

async function accountFilter(tenantId: Types.ObjectId, userId: string) {
  const user = await UserModel.findOne({ _id: userId, tenantId }).select("agentId").lean().exec();
  return user?.agentId ? { _id: user.agentId } : { userId };
}

async function openPdf(tenantId: Types.ObjectId, storageId: string) {
  if (!storageId.startsWith(`rh-platform/tenants/${tenantId}/employment-documents/`)) throw fail("Pièce indisponible.", 404);
  return openPrivateAgentDocumentStream({ publicId: storageId, originalFileName: "document.pdf" });
}

export const employmentDocumentRouter = Router();
employmentDocumentRouter.use(requireAuth, tenantContextMiddleware);
employmentDocumentRouter.get("/", async (req, res) => {
  const tenantId = req.tenant!._id;
  const auth = req.auth!;
  const category = z.enum(["attestation", "certificat"]).parse(req.query.category);
  assertManagedModuleAccess(category === "attestation" ? "attestations" : "certificats", req.tenant!.saasModuleAccess);
  const filter = canIssue(auth.role) ? { tenantId } : {
    tenantId,
    agentId: (await AgentModel.findOne({ tenantId, ...await accountFilter(tenantId, auth.userId) }).select("_id").lean())?._id ?? null,
  };

  const page = z.coerce.number().int().min(1).max(10000).default(1).parse(req.query.page);
  const documentId = z.string().regex(/^[a-f\d]{24}$/i).optional().parse(req.query.document);
  const matching = { ...filter, ...(documentId ? { _id: documentId } : {}), kind: { $in: Object.keys(labels).filter(key => key.startsWith(category)) } };
  const [items, total] = await Promise.all([
    Document.find(matching).sort({ issuedAt: -1, _id: -1 }).skip((page - 1) * 25).limit(25)
      .select("kind title agentName issuedAt communicationId shareState").lean(),
    Document.countDocuments(matching),
  ]);
  res.setHeader("Cache-Control", "private, no-store").json({ data: { items, pages: Math.max(1, Math.ceil(total / 25)) } });
});

employmentDocumentRouter.post("/preview", async (req, res) => {
  if (!canIssue(req.auth!.role)) throw fail("Accès réservé aux RH.", 403);
  const values = input.parse(req.body);
  assertManagedModuleAccess(values.kind.startsWith("attestation") ? "attestations" : "certificats", req.tenant!.saasModuleAccess);
  const data = await prepare(req.tenant!, values);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Document-Revision", previewRevision(data, values));
  res.setHeader("Access-Control-Expose-Headers", "X-Document-Revision");
  res.type("pdf").send(await renderPdf(data, values, true));
});

employmentDocumentRouter.post("/", async (req, res) => {
  const auth = req.auth!;
  const tenant = req.tenant!;
  if (!canIssue(auth.role)) throw fail("Accès réservé aux RH.", 403);
  const values = approval.parse(req.body);
  assertManagedModuleAccess(values.kind.startsWith("attestation") ? "attestations" : "certificats", tenant.saasModuleAccess);
  const data = await prepare(tenant, values);
  if (values.previewRevision !== previewRevision(data, values)) throw fail("Le contenu ou la signature a changé. Validez un nouvel aperçu.");
  const pdf = await renderPdf(data, values, false);
  const key = `rh-platform/tenants/${tenant._id}/employment-documents/${randomUUID()}.pdf`;
  const row = await withStorageAdmission(tenant._id, cloudFileDemand([pdf.length]), async () => {
    const uploaded = await uploadPrivateRawDocument({ publicId: key, originalFileName: `${values.kind}.pdf`, fileBuffer: pdf });
    return Document.create({
    tenantId: tenant._id, agentId: values.agentId, kind: values.kind, title: data.title,
    agentName: data.agentName, issuedAt: data.issuedAt, issuedBy: auth.userId, storageId: uploaded.publicId,
    });
  });
  res.locals.workspaceNoticeTarget = { id: row.id, agentId: row.agentId, kind: row.kind };
  res.status(201).json({ data: { id: row.id } });
});

employmentDocumentRouter.get("/:id/file", async (req, res) => {
  const tenantId = req.tenant!._id;
  const auth = req.auth!;
  const row = await Document.findOne({ _id: id.parse(req.params.id), tenantId });
  if (!row || (!canIssue(auth.role) && !await AgentModel.exists({
    tenantId, $and: [{ _id: row.agentId }, await accountFilter(tenantId, auth.userId)],
  }))) throw fail("Document introuvable.", 404);
  assertManagedModuleAccess(row.kind.startsWith("attestation") ? "attestations" : "certificats", req.tenant!.saasModuleAccess);
  const file = await openPdf(tenantId, row.storageId);
  res.setHeader("Cache-Control", "private, no-store").attachment(`${row.kind}.pdf`).type("pdf");
  await pipeline(file.stream, res);
});

employmentDocumentRouter.post("/:id/share", async (req, res) => {
  const auth = req.auth!;
  const tenant = req.tenant!;
  if (!canIssue(auth.role)) throw fail("Accès réservé aux RH.", 403);
  assertManagedModuleAccess("piece-transfers", tenant.saasModuleAccess);
  const documentId = id.parse(req.params.id);
  const candidate = await Document.findOne({ _id: documentId, tenantId: tenant._id }).select("kind").lean();
  if (!candidate) throw fail("Document indisponible, déjà partagé ou partage en cours.");
  assertManagedModuleAccess(candidate.kind.startsWith("attestation") ? "attestations" : "certificats", tenant.saasModuleAccess);
  const row = await Document.findOneAndUpdate(
    { _id: documentId, tenantId: tenant._id, kind: candidate.kind, communicationId: null, shareState: null },
    { $set: { shareState: "sending" } },
  );
  if (!row) throw fail("Document indisponible, déjà partagé ou partage en cours.");
  let sent = false;
  try {
    const agent = await AgentModel.findOne({ _id: row.agentId, tenantId: tenant._id }).select("userId").lean();
    const recipients = agent ? await UserModel.find({
      tenantId: tenant._id, isActive: true, $or: [
        { agentId: agent._id },
        ...(agent.userId ? [{ _id: agent.userId, agentId: null }] : []),
      ],
    }).select("_id").limit(2).lean() : [];
    if (recipients.length !== 1 || String(recipients[0]!._id) === auth.userId) {
      throw fail("Le partage nécessite un compte actif et unique lié à cet agent.");
    }
    const downloaded = await openPdf(tenant._id, row.storageId);
    const chunks: Buffer[] = [];
    for await (const chunk of downloaded.stream) chunks.push(Buffer.from(chunk));
    const buffer = Buffer.concat(chunks);
    const communication = await createPieceTransfer({
      tenant, actor: auth, metadata: createPieceTransferSchema.parse({
        audienceMode: "SELECTED", recipientUserIds: [String(recipients[0]!._id)],
        description: "Votre document RH validé est disponible en pièce jointe.",
      }),
      file: {
        buffer, fieldname: "file", originalname: `${row.kind}.pdf`, mimetype: "application/pdf", size: buffer.length,
        encoding: "7bit", stream: Readable.from([buffer]), destination: "", filename: "", path: "",
      },
    });
    sent = true;
    await Document.updateOne({ _id: row._id, tenantId: tenant._id }, {
      $set: { communicationId: communication.id }, $unset: { shareState: "" },
    });
    res.locals.workspaceNoticeTarget = { id: row.id, agentId: row.agentId, kind: row.kind };
    res.json({ data: { id: communication.id } });
  } finally {
    if (!sent) await Document.updateOne({ _id: row._id, tenantId: tenant._id }, { $unset: { shareState: "" } });
  }
});
