import { Router, type Request, type RequestHandler, type Response } from "express";
import { Types } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import type { Tenant } from "../tenants/tenant.types.js";
import { SaasBillingModel } from "./saas.models.js";
import { isSaasOperator, mayManageClient } from "./saas-policy.js";
import { getPlatformSettings } from "./saas-platform-settings.model.js";
import { SaasContractModel, type SaasContract, type ContractSource, type ContractParty, type ContractHistoryEntry } from "./saas-contracts.model.js";
import { contractId, contractListSchema, createContractSchema, editContractSchema, contractTransitionSchema, customerContractListSchema, customerContractScope, contractExpiry, ownerContractFilter, literalSearch, dayKey, validContractDates, mayPublishContract, CONTRACT_PAGE_SIZE } from "./saas-contracts.policy.js";
import type { ContractKind } from "./saas-contracts.policy.js";
import { renderSaasContract } from "./saas-contracts.pdf.js";

const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => { try { await fn(req, res, next); } catch (error) { next(error); } };
const missing = () => new AppError("Document ou entreprise introuvable.", 404, "SAAS_CONTRACT_NOT_FOUND");
const denied = () => new AppError("Accès aux documents contractuels non autorisé.", 403, "SAAS_CONTRACT_FORBIDDEN");
const conflict = (message = "Le document a changé. Actualisez la liste et réessayez.") => new AppError(message, 409, "SAAS_CONTRACT_CONFLICT");
const actor = (req: Request) => new Types.ObjectId(req.auth!.userId);
const ownerTenant = (req: Request) => contractId.parse(req.params.tenantId);
const docId = (req: Request) => contractId.parse(req.params.docId);
const customerTenant = (req: Request) => String(req.tenant!._id);
const rowView = (row: SaasContract & { _id: unknown }) => ({ id: String(row._id), reference: row.reference, kind: row.kind, title: row.title,
  status: row.status, revision: row.revision, startsOn: row.startsOn, endsOn: row.endsOn, expiry: contractExpiry(row),
  publishedAt: row.publishedAt, withdrawnAt: row.withdrawnAt, updatedAt: row.updatedAt, createdAt: row.createdAt });
const ownerView = (row: SaasContract & { _id: unknown }) => ({ ...rowView(row), clauses: row.clauses, issuerRepresentative: row.issuerRepresentative,
  clientRepresentative: row.clientRepresentative, issuer: row.issuer, client: row.client, source: row.source,
  withdrawReason: row.withdrawReason, history: row.history.map(entry => ({ action: entry.action, at: entry.at, revision: entry.revision, reason: entry.reason })) });
async function parties(tenant: Tenant): Promise<{ issuer: ContractParty; client: ContractParty }> {
  const { billing } = await getPlatformSettings();
  return { issuer: { name: billing.issuer, taxId: billing.taxId, registration: "", address: billing.address },
    client: { name: tenant.legalName || tenant.name, taxId: tenant.taxIdentifier ?? "", registration: tenant.registrationNumber ?? "", address: tenant.address ?? "" } };
}
async function commercialTenant(id: string) {
  if (!mayManageClient(id)) throw missing();
  const tenant = await TenantModel.findOne({ _id: id, saasInternal: { $ne: true } }).select("name legalName address taxIdentifier registrationNumber saasLicense saasInternal").lean().exec();
  if (!tenant) throw missing();
  return tenant;
}
async function sourceFor(tenant: Tenant & { _id: unknown }, kind: ContractKind, invoiceId?: string, parentId?: string): Promise<ContractSource> {
  if (kind === "VIP") {
    const licence = tenant.saasLicense;
    if (licence?.kind !== "VIP") throw conflict("Cette entreprise ne dispose pas actuellement d'un accès VIP.");
    return { kind, planName: licence.planName, maxUsers: licence.maxUsers, grantedOn: dayKey(licence.startsAt), suspended: licence.suspended };
  }
  if (kind === "AMENDMENT") {
    const parent = await SaasContractModel.findOne({ _id: parentId, tenantId: String(tenant._id), status: "PUBLISHED", publishedAt: { $type: "date" } }).select("reference title").lean().exec();
    if (!parent) throw conflict("Le document de référence doit être publié et appartenir à cette entreprise.");
    return { kind, parentId: String(parent._id), reference: parent.reference, title: parent.title };
  }
  // Les simulations résident dans une autre collection. Aucun accès en dehors du tenant.
  const invoice = await SaasBillingModel.findOne({ _id: invoiceId, tenantId: String(tenant._id), archivedAt: null, status: { $in: ["PENDING", "DECLARED", "PAID"] } }).lean().exec();
  if (!invoice) throw conflict("L'appel de paiement réel doit être disponible, non annulé et non archivé.");
  return { kind, invoiceId: String(invoice._id), reference: invoice.reference, planName: invoice.planName, maxUsers: invoice.maxUsers, months: invoice.months,
    monthlyPriceGnf: invoice.monthlyPriceGnf, amountGnf: invoice.amountGnf, grossAmountGnf: invoice.grossAmountGnf ?? null,
    discountGnf: invoice.discountGnf ?? null, netHtGnf: invoice.netHtGnf ?? null, vatGnf: invoice.vatGnf ?? null, taxRateBps: invoice.taxRateBps ?? null,
    periodStart: invoice.periodStart ? dayKey(invoice.periodStart) : null, periodEnd: invoice.periodEnd ? dayKey(invoice.periodEnd) : null };
}
async function refreshSource(tenant: Tenant & { _id: unknown }, row: SaasContract) {
  return sourceFor(tenant, row.kind, row.source.kind === "SUBSCRIPTION" ? row.source.invoiceId : undefined, row.source.kind === "AMENDMENT" ? row.source.parentId : undefined);
}
function history(req: Request, action: ContractHistoryEntry["action"], revision: number, reason?: string): ContractHistoryEntry { return { action, actorId: actor(req), at: new Date(), revision, ...(reason ? { reason } : {}) }; }
function sendData(res: Response, data: unknown, status = 200) { res.status(status).json({ success: true, data }); }
async function sendPdf(res: Response, row: SaasContract) {
  const data = await renderSaasContract(row);
  res.set({ "Cache-Control": "private, no-store", "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${row.reference}.pdf"`, "X-Content-Type-Options": "nosniff" }).send(data);
}

export const contractOwnerRouter = Router();
contractOwnerRouter.use((req, _res, next) => isSaasOperator(req.auth) && req.tenant?.saasInternal === true ? next() : next(denied()));
contractOwnerRouter.get("/:tenantId", handle(async (req, res) => {
  const tenantId = ownerTenant(req); await commercialTenant(tenantId);
  const { page, status, q } = contractListSchema.parse(req.query);
  const filter = { tenantId, ...ownerContractFilter(status), ...(q ? { $or: ["title", "reference"].map(field => ({ [field]: { $regex: literalSearch(q), $options: "i" } })) } : {}) };
  const [rows, total] = await Promise.all([SaasContractModel.find(filter).select("-clauses -history -source -issuer -client -withdrawReason").sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * CONTRACT_PAGE_SIZE).limit(CONTRACT_PAGE_SIZE).lean().exec(), SaasContractModel.countDocuments(filter).exec()]);
  sendData(res, { items: rows.map(rowView), total, page, limit: CONTRACT_PAGE_SIZE });
}));
contractOwnerRouter.post("/:tenantId", handle(async (req, res) => {
  const tenantId = ownerTenant(req), tenant = await commercialTenant(tenantId);
  const { kind, invoiceId, parentId, ...input } = createContractSchema.parse(req.body);
  const source = await sourceFor(tenant, kind, invoiceId, parentId), _id = new Types.ObjectId();
  const row = await SaasContractModel.create({ _id, tenantId, reference: `CTR-${new Date().getUTCFullYear()}-${String(_id).toUpperCase()}`, kind, ...input, ...await parties(tenant), source, status: "DRAFT", revision: 0, history: [history(req, "CREATE", 0)] });
  sendData(res, ownerView(row), 201);
}));
contractOwnerRouter.get("/:tenantId/:docId", handle(async (req, res) => {
  const tenantId = ownerTenant(req); await commercialTenant(tenantId);
  const row = await SaasContractModel.findOne({ _id: docId(req), tenantId }).lean().exec(); if (!row) throw missing();
  sendData(res, ownerView(row));
}));
contractOwnerRouter.patch("/:tenantId/:docId", handle(async (req, res) => {
  const tenantId = ownerTenant(req), tenant = await commercialTenant(tenantId), _id = docId(req);
  const { revision, ...input } = editContractSchema.parse(req.body);
  const row = await SaasContractModel.findOne({ _id, tenantId }).lean().exec(); if (!row) throw missing();
  if (row.status !== "DRAFT" || row.revision !== revision) throw conflict("Seuls les brouillons à jour peuvent être modifiés. Préparez un avenant pour un document publié.");
  if (!validContractDates(row.kind, input.startsOn, input.endsOn)) throw conflict("La période contractuelle est invalide.");
  const source = await refreshSource(tenant, row);
  const updated = await SaasContractModel.findOneAndUpdate({ _id, tenantId, revision, status: "DRAFT" }, { $set: { ...input, ...await parties(tenant), source }, $inc: { revision: 1 }, $push: { history: history(req, "EDIT", revision + 1) } }, { new: true, runValidators: true }).lean().exec();
  if (!updated) throw conflict(); sendData(res, ownerView(updated));
}));
contractOwnerRouter.post("/:tenantId/:docId/transition", handle(async (req, res) => {
  const tenantId = ownerTenant(req), tenant = await commercialTenant(tenantId), _id = docId(req), input = contractTransitionSchema.parse(req.body);
  const row = await SaasContractModel.findOne({ _id, tenantId }).lean().exec(); if (!row) throw missing();
  if (row.revision !== input.revision) throw conflict();
  if (input.action === "publish") {
    if (!mayPublishContract(row.status, row.clauses)) throw conflict("Complétez les clauses d'un brouillon avant de le publier.");
    const source = await refreshSource(tenant, row), currentParties = await parties(tenant);
    // A changed source must be explicitly saved and reviewed instead of silently updating published content.
    const sameParty = (a: ContractParty, b: ContractParty) => a.name === b.name && a.taxId === b.taxId && a.registration === b.registration && a.address === b.address;
    if (JSON.stringify(source) !== JSON.stringify(row.source) || !sameParty(currentParties.issuer, row.issuer) || !sameParty(currentParties.client, row.client)) throw conflict("Les conditions ou l'identité des parties ont changé. Enregistrez et vérifiez à nouveau le brouillon.");
  } else if (row.status === "WITHDRAWN") throw conflict("Ce document est déjà retiré.");
  const now = new Date(), action = input.action === "publish" ? "PUBLISH" : "WITHDRAW";
  const state = input.action === "publish" ? { status: "PUBLISHED", publishedAt: now } : { status: "WITHDRAWN", withdrawnAt: now, withdrawReason: input.reason };
  const updated = await SaasContractModel.findOneAndUpdate({ _id, tenantId, revision: input.revision, status: row.status }, { $set: state, $inc: { revision: 1 }, $push: { history: history(req, action, input.revision + 1, input.action === "withdraw" ? input.reason : undefined) } }, { new: true, runValidators: true }).lean().exec();
  if (!updated) throw conflict(); sendData(res, ownerView(updated));
}));
contractOwnerRouter.get("/:tenantId/:docId/pdf", handle(async (req, res) => {
  const tenantId = ownerTenant(req); await commercialTenant(tenantId);
  const row = await SaasContractModel.findOne({ _id: docId(req), tenantId }).lean().exec(); if (!row) throw missing(); await sendPdf(res, row);
}));

export const contractCustomerRouter = Router();
contractCustomerRouter.use((req, _res, next) => req.auth?.role === "TENANT_ADMIN" && req.tenant && !req.tenant.saasInternal && mayManageClient(customerTenant(req)) && !isSaasOperator(req.auth) ? next() : next(denied()));
contractCustomerRouter.get("/", handle(async (req, res) => {
  const { page } = customerContractListSchema.parse(req.query), filter = customerContractScope(customerTenant(req));
  const [rows, total] = await Promise.all([SaasContractModel.find(filter).select("-clauses -history -source -issuer -client -withdrawReason").sort({ publishedAt: -1, _id: -1 }).skip((page - 1) * CONTRACT_PAGE_SIZE).limit(CONTRACT_PAGE_SIZE).lean().exec(), SaasContractModel.countDocuments(filter).exec()]);
  sendData(res, { items: rows.map(rowView), total, page, limit: CONTRACT_PAGE_SIZE });
}));
contractCustomerRouter.get("/:docId/pdf", handle(async (req, res) => {
  const row = await SaasContractModel.findOne({ _id: docId(req), ...customerContractScope(customerTenant(req)) }).lean().exec(); if (!row) throw missing(); await sendPdf(res, row);
}));
