import { Router, type Request, type RequestHandler } from "express";
import mongoose, { Types, type ClientSession } from "mongoose";
import PDFDocument from "pdfkit";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { requireTrustedMutationOrigin } from "../../middlewares/mutation-origin.middleware.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasEventModel } from "./saas.models.js";
import { getPlatformSettings } from "./saas-platform-settings.model.js";
import { isSaasOperator, licenseStatus, mayManageClient, operatorAccounts, paymentKey, saasSelfServiceEnabled } from "./saas-policy.js";
import { isUnusedRegistration } from "./saas-registration-deletion.policy.js";
import { companyQuotaRows } from "./saas-storage-quota.js";
import { StorageExtensionOfferModel, StorageExtensionOrderModel, reserveSaasPaymentReference, type ExtensionOffer, type ExtensionOrder } from "./saas-storage-extensions.model.js";
import { canExtendQuota, extensionActive, extensionAmounts, extensionCancelSchema, extensionConfirmSchema, extensionGrantSchema, extensionId, extensionListSchema, extensionOfferEditSchema, extensionOfferSchema, extensionPaymentSchema, extensionPeriod, extensionPurchaseSchema, validExtensionPaymentDate } from "./saas-storage-extensions.policy.js";

export const storageExtensionOwnerRouter = Router(), storageExtensionCustomerRouter = Router();
const fail = (message: string, status = 409) => new AppError(message, status, "STORAGE_EXTENSION_ERROR");
const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => { try { await fn(req, res, next); } catch (error) { next((error as { code?: number }).code === 11000 ? fail("Une commande ou référence identique existe déjà. Actualisez.") : error); } };
const tenantId = (req: Request) => String(req.tenant!._id);
const actor = (req: Request) => req.auth!.userId;
storageExtensionOwnerRouter.use((req, _res, next) => req.auth && isSaasOperator(req.auth) && req.tenant?.saasInternal === true ? next() : next(fail("Réservé au propriétaire.", 403)), requireTrustedMutationOrigin);
storageExtensionCustomerRouter.use((req, _res, next) => req.auth?.role === "TENANT_ADMIN" && !isSaasOperator(req.auth) && req.tenant && !req.tenant.saasInternal && mayManageClient(tenantId(req)) ? next() : next(fail("Réservé à une entreprise cliente.", 403)), requireTrustedMutationOrigin);
for (const router of [storageExtensionOwnerRouter, storageExtensionCustomerRouter]) router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store"); res.set("X-Content-Type-Options", "nosniff"); next();
});
const offerView = (row: ExtensionOffer & { _id: unknown }) => ({ id: String(row._id), name: row.name, description: row.description, mongoMiB: row.mongoMiB, cloudMiB: row.cloudMiB, months: row.months, active: row.active, revision: row.revision, ...extensionAmounts(row.priceHtGnf) });
const orderView = (row: ExtensionOrder & { _id: unknown }) => ({ id: String(row._id), tenantId: String(row.tenantId), reference: row.reference, name: row.name, clientName: row.clientName,
  mongoMiB: row.mongoMiB, cloudMiB: row.cloudMiB, months: row.months, priceHtGnf: row.priceHtGnf, vatGnf: row.vatGnf, taxRateBps: row.taxRateBps, amountGnf: row.amountGnf,
  status: row.status, active: extensionActive(row), revision: row.revision, startsAt: row.startsAt, endsAt: row.endsAt, createdAt: row.createdAt, paidAt: row.paidAt,
  paymentMethod: row.paymentMethod, paymentProvider: row.paymentProvider, paymentReference: row.paymentReference, paymentDate: row.paymentDate, reason: row.reason });
async function audit(req: Request, action: string, targetId: string, details: Record<string, unknown>, session: ClientSession, id?: string) {
  await SaasEventModel.create([{ ...(id ? { tenantId: id } : {}), actorUserId: actor(req), action, targetId, details }], { session });
}
async function client(id: string, session: ClientSession) {
  if (!mayManageClient(id)) throw fail("Entreprise introuvable.", 404);
  const tenant = await TenantModel.findOne({ _id: id, saasInternal: { $ne: true }, status: "ACTIVE" }).session(session).exec();
  if (!tenant) throw fail("Entreprise active introuvable.", 404);
  return tenant;
}
async function ensureBase(id: string, capacity: { mongoMiB: number; cloudMiB: number }) {
  const row = (await companyQuotaRows([id])).get(id);
  if (!row || !canExtendQuota(row.base, capacity)) throw fail("Définissez d'abord un plafond de base pour chaque ressource concernée. Aucun supplément ne peut être ajouté à un plafond illimité.", 422);
}
function payable(tenant: { saasLicense?: Parameters<typeof licenseStatus>[0] }) {
  return tenant.saasLicense?.kind === "PAID" && licenseStatus(tenant.saasLicense) === "ACTIVE";
}
async function listOrders(req: Request, customer: boolean) {
  const query = extensionListSchema.parse(req.query);
  if (customer && query.tenantId) throw fail("Filtre entreprise non autorisé.", 403);
  const id = customer ? tenantId(req) : query.tenantId;
  if (id && !mayManageClient(id)) throw fail("Entreprise introuvable.", 404);
  const literal = query.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter = { ...(id ? { tenantId: id } : {}), ...(query.status ? { status: query.status } : {}),
    ...(literal ? { $or: ["reference", "clientName", "name"].map(field => ({ [field]: { $regex: literal, $options: "i" } })) } : {}) };
  const [rows, total] = await Promise.all([StorageExtensionOrderModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * 20).limit(20).lean().exec(), StorageExtensionOrderModel.countDocuments(filter)]);
  return { items: rows.map(orderView), total, page: query.page, limit: 20 };
}
storageExtensionOwnerRouter.get("/offers", handle(async (_req, res) => { res.json({ success: true, data: (await StorageExtensionOfferModel.find().sort({ active: -1, name: 1 }).limit(100).lean().exec()).map(offerView) }); }));
storageExtensionOwnerRouter.post("/offers", handle(async (req, res) => {
  const offer = extensionOfferSchema.parse(req.body);
  const row = await mongoose.connection.transaction(async session => {
    const [created] = await StorageExtensionOfferModel.create([{ ...offer, revision: 0, updatedBy: actor(req) }], { session });
    await audit(req, "STORAGE_EXTENSION_OFFER_CREATED", String(created!._id), offer, session); return created!;
  }); res.status(201).json({ success: true, data: offerView(row) });
}));
storageExtensionOwnerRouter.patch("/offers/:id", handle(async (req, res) => {
  const id = extensionId.parse(req.params.id), input = extensionOfferEditSchema.parse(req.body);
  const row = await mongoose.connection.transaction(async session => {
    const updated = await StorageExtensionOfferModel.findOneAndUpdate({ _id: id, revision: input.revision }, { $set: { ...input.offer, updatedBy: actor(req) }, $inc: { revision: 1 } }, { returnDocument: "after", session, runValidators: true });
    if (!updated) throw fail("Offre modifiée ou introuvable. Actualisez.");
    await audit(req, "STORAGE_EXTENSION_OFFER_UPDATED", id, { ...input.offer, revision: updated.revision }, session); return updated;
  }); res.json({ success: true, data: offerView(row) });
}));
storageExtensionCustomerRouter.get("/catalogue", handle(async (req, res) => {
  const id = tenantId(req), quota = (await companyQuotaRows([id])).get(id), enabled = Boolean(saasSelfServiceEnabled() && req.tenant!.status === "ACTIVE" && payable(req.tenant!));
  const settings = await getPlatformSettings();
  const offers = enabled && quota ? (await StorageExtensionOfferModel.find({ active: true }).sort({ priceHtGnf: 1, name: 1 }).limit(100).lean().exec()).filter(offer => canExtendQuota(quota.base, offer)).map(offerView) : [];
  res.json({ success: true, data: { offers, enabled, vip: req.tenant!.saasLicense?.kind === "VIP", quota: quota?.effective ?? null, base: quota?.base ?? null, commercialExtra: quota?.commercialExtra ?? { mongoMiB: 0, cloudMiB: 0 }, paymentInstructions: settings.billing.paymentInstructions } });
}));
// Keep extension revenue distinct from recurring subscription income (no double counting).
storageExtensionOwnerRouter.get("/summary", handle(async (req, res) => {
  const now = new Date();
  const { year } = z.object({ year: z.coerce.number().int().min(2000).max(2200).default(now.getUTCFullYear()) }).strict().parse(req.query);
  const internal = await TenantModel.distinct("_id", { saasInternal: true }).exec();
  const excluded = [...new Set([...internal.map(String), ...operatorAccounts().map(account => account.split(":")[0]!)])].map(id => new Types.ObjectId(id));
  type Totals = { count: number; amountGnf: number; priceHtGnf: number; vatGnf: number };
  const [summary] = await StorageExtensionOrderModel.aggregate<{
    paid: Totals[]; pending: { count: number; amountGnf: number }[]; active: { _id: "PAID" | "GRANTED"; count: number }[];
  }>([
    { $match: { tenantId: { $nin: excluded } } },
    { $facet: {
      paid: [{ $match: { status: "PAID", paidAt: { $gte: new Date(Date.UTC(year, 0, 1)), $lt: new Date(Date.UTC(year + 1, 0, 1)), $lte: now } } },
        { $group: { _id: null, count: { $sum: 1 }, amountGnf: { $sum: "$amountGnf" }, priceHtGnf: { $sum: "$priceHtGnf" }, vatGnf: { $sum: "$vatGnf" } } }],
      pending: [{ $match: { status: { $in: ["PENDING", "DECLARED"] } } }, { $group: { _id: null, count: { $sum: 1 }, amountGnf: { $sum: "$amountGnf" } } }],
      active: [{ $match: { status: { $in: ["PAID", "GRANTED"] }, startsAt: { $lte: now }, endsAt: { $gt: now } } }, { $group: { _id: "$status", count: { $sum: 1 } } }],
    } },
  ]).exec();
  res.json({ success: true, data: { year, paid: summary?.paid[0] ?? { count: 0, amountGnf: 0, priceHtGnf: 0, vatGnf: 0 },
    pending: summary?.pending[0] ?? { count: 0, amountGnf: 0 }, activePaid: summary?.active.find(row => row._id === "PAID")?.count ?? 0,
    activeGrants: summary?.active.find(row => row._id === "GRANTED")?.count ?? 0 } });
}));
storageExtensionOwnerRouter.get("/orders", handle(async (req, res) => { res.json({ success: true, data: await listOrders(req, false) }); }));
storageExtensionCustomerRouter.get("/orders", handle(async (req, res) => { res.json({ success: true, data: await listOrders(req, true) }); }));
storageExtensionCustomerRouter.post("/orders", handle(async (req, res) => {
  const input = extensionPurchaseSchema.parse(req.body), id = tenantId(req);
  if (!saasSelfServiceEnabled()) throw fail("La souscription en libre-service n'est pas disponible.", 403);
  const row = await mongoose.connection.transaction(async session => {
    const tenant = await client(id, session);
    if (!payable(tenant)) throw fail("Une licence payante active est nécessaire. Les entreprises VIP peuvent contacter le propriétaire pour une attribution gratuite.", 403);
    const offer = await StorageExtensionOfferModel.findOne({ _id: input.offerId, revision: input.revision, active: true }).session(session).lean().exec();
    if (!offer) throw fail("L'offre a changé. Actualisez.");
    await ensureBase(id, offer);
    const { billing } = await getPlatformSettings(session), orderId = new Types.ObjectId();
    const [created] = await StorageExtensionOrderModel.create([{ _id: orderId, tenantId: id, reference: `STO-${orderId.toString().toUpperCase()}`, offerId: offer._id, offerRevision: offer.revision,
      name: offer.name, mongoMiB: offer.mongoMiB, cloudMiB: offer.cloudMiB, months: offer.months, ...extensionAmounts(offer.priceHtGnf), status: "PENDING", open: true, revision: 0,
      clientName: tenant.legalName || tenant.name, clientTaxId: tenant.taxIdentifier ?? "", clientAddress: tenant.address ?? "", issuer: billing.issuer, issuerTaxId: billing.taxId, issuerAddress: billing.address, actorUserId: actor(req) }], { session });
    await audit(req, "STORAGE_EXTENSION_ORDERED", String(orderId), { offer: String(offer._id), amountGnf: created!.amountGnf }, session, id); return created!;
  }); res.status(201).json({ success: true, data: orderView(row) });
}));
storageExtensionCustomerRouter.post("/orders/:id/declare", handle(async (req, res) => {
  const input = extensionPaymentSchema.parse(req.body), id = extensionId.parse(req.params.id), date = validExtensionPaymentDate(input.paymentDate);
  if (!date) throw fail("Date de paiement invalide.", 422);
  const row = await mongoose.connection.transaction(async session => {
    const row = await StorageExtensionOrderModel.findOne({ _id: id, tenantId: tenantId(req), status: "PENDING", revision: input.revision }).session(session).exec();
    if (!row || row.amountGnf !== input.amountGnf) throw fail("Commande modifiée ou montant incorrect.");
    row.status = "DECLARED"; row.paymentMethod = input.method; row.paymentProvider = input.provider; row.paymentReference = input.reference; row.paymentDate = date; row.revision++;
    await row.save({ session }); await audit(req, "STORAGE_EXTENSION_PAYMENT_DECLARED", id, { amountGnf: row.amountGnf, method: input.method }, session, tenantId(req)); return row;
  }); res.json({ success: true, data: orderView(row) });
}));
storageExtensionOwnerRouter.post("/orders/:id/confirm", handle(async (req, res) => {
  const id = extensionId.parse(req.params.id), input = extensionConfirmSchema.parse(req.body), date = validExtensionPaymentDate(input.paymentDate);
  if (!date) throw fail("Date de paiement invalide.", 422);
  const row = await mongoose.connection.transaction(async session => {
    const row = await StorageExtensionOrderModel.findOne({ _id: id, status: "DECLARED", revision: input.revision }).session(session).exec();
    if (!row || !row.paymentMethod || !row.paymentProvider || row.amountGnf !== input.amountGnf) throw fail("Déclaration modifiée ou montant vérifié incorrect.");
    const target = String(row.tenantId), tenant = await client(target, session);
    if (!payable(tenant)) throw fail("L'entreprise doit disposer d'une licence payante active. Traitez la régularisation avant confirmation.");
    await ensureBase(target, row);
    const key = paymentKey(row.paymentMethod, row.paymentProvider, input.reference); await reserveSaasPaymentReference(key, "STORAGE", row._id, session);
    const now = new Date(), period = extensionPeriod(now, row.months);
    row.status = "PAID"; row.open = false; row.paymentKey = key; row.paymentReference = input.reference; row.paymentDate = date; row.paidAt = now; row.startsAt = period.startsAt; row.endsAt = period.endsAt; row.revision++;
    await row.save({ session }); await audit(req, "STORAGE_EXTENSION_PAYMENT_CONFIRMED", id, { amountGnf: row.amountGnf, mongoMiB: row.mongoMiB, cloudMiB: row.cloudMiB, ...period }, session, target); return row;
  }); res.json({ success: true, data: orderView(row) });
}));
storageExtensionOwnerRouter.post("/grants", handle(async (req, res) => {
  const input = extensionGrantSchema.parse(req.body);
  const row = await mongoose.connection.transaction(async session => {
    const tenant = await client(input.tenantId, session); await ensureBase(input.tenantId, input);
    // A complimentary grant must not be committed concurrently with the
    // removal of a still-unsubscribed registration.
    if (isUnusedRegistration(tenant)) {
      tenant.saasRevision = (tenant.saasRevision ?? 0) + 1;
      await tenant.save({ session });
    }
    const { billing } = await getPlatformSettings(session), id = new Types.ObjectId(), period = extensionPeriod(new Date(), input.months);
    const [created] = await StorageExtensionOrderModel.create([{ _id: id, tenantId: input.tenantId, reference: `STO-${id.toString().toUpperCase()}`, name: "Attribution gratuite", mongoMiB: input.mongoMiB, cloudMiB: input.cloudMiB,
      months: input.months, ...extensionAmounts(0), ...period, status: "GRANTED", open: false, revision: 0, reason: input.reason,
      clientName: tenant.legalName || tenant.name, clientTaxId: tenant.taxIdentifier ?? "", clientAddress: tenant.address ?? "", issuer: billing.issuer, issuerTaxId: billing.taxId, issuerAddress: billing.address, actorUserId: actor(req) }], { session });
    await audit(req, "STORAGE_EXTENSION_GRANTED", String(id), { reason: input.reason, mongoMiB: input.mongoMiB, cloudMiB: input.cloudMiB, ...period }, session, input.tenantId); return created!;
  }); res.status(201).json({ success: true, data: orderView(row) });
}));
function cancel(customer: boolean): RequestHandler { return handle(async (req, res) => {
  const input = extensionCancelSchema.parse(req.body), id = extensionId.parse(req.params.id);
  const row = await mongoose.connection.transaction(async session => {
    // A declared payment requires manual reconciliation; it cannot be cancelled by the customer.
    const row = await StorageExtensionOrderModel.findOne({ _id: id, ...(customer ? { tenantId: tenantId(req) } : {}), status: { $in: customer ? ["PENDING"] : ["PENDING", "DECLARED"] }, revision: input.revision }).session(session).exec();
    if (!row || !mayManageClient(String(row.tenantId))) throw fail("Cette commande ne peut pas être annulée.");
    row.status = "CANCELLED"; row.open = false; row.reason = input.reason; row.cancelledAt = new Date(); row.revision++;
    await row.save({ session }); await audit(req, "STORAGE_EXTENSION_CANCELLED", id, { reason: input.reason }, session, String(row.tenantId)); return row;
  }); res.json({ success: true, data: orderView(row) });
}); }
storageExtensionCustomerRouter.post("/orders/:id/cancel", cancel(true));
storageExtensionOwnerRouter.post("/orders/:id/cancel", cancel(false));

async function pdf(row: ExtensionOrder) {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 45 }); const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(Buffer.from(chunk))); doc.once("end", () => resolve(Buffer.concat(chunks))); doc.once("error", reject);
    const date = (value?: Date) => value ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Conakry", dateStyle: "medium" }).format(value) : "À la confirmation";
    const money = (value: number) => new Intl.NumberFormat("fr-FR").format(value).replace(/\s/g, " ") + " GNF";
    doc.fillColor("#046242").font("Helvetica-Bold").fontSize(15).text(row.issuer);
    doc.fillColor("#123141").fontSize(10).font("Helvetica").text([row.issuerTaxId && `NIF : ${row.issuerTaxId}`, row.issuerAddress].filter(Boolean).join(" | ")).moveDown();
    doc.font("Helvetica-Bold").fontSize(21).text(row.status === "PAID" ? "FACTURE - EXTENSION DE STOCKAGE" : "FACTURE PRO FORMA - STOCKAGE").moveDown(.4);
    doc.font("Helvetica").fontSize(11).text(`${row.reference} | ${date(row.status === "PAID" ? row.paidAt : row.createdAt)}`).moveDown();
    for (const [label, value] of [["Client", row.clientName], ["NIF client", row.clientTaxId], ["Adresse client", row.clientAddress], ["Extension", row.name], ["MongoDB", `${row.mongoMiB} Mio`], ["Cloudinary", `${row.cloudMiB} Mio`], ["Durée", `${row.months} mois`], ["Période", `${date(row.startsAt)} - ${date(row.endsAt)}`], ["Montant HT", money(row.priceHtGnf)], [`TVA ${row.taxRateBps / 100} %`, money(row.vatGnf)], ["TOTAL TTC", money(row.amountGnf)]]) if (value) doc.font("Helvetica-Bold").text(`${label} : `, { continued: true }).font("Helvetica").text(value).moveDown(.35);
    if (row.status === "PAID") doc.moveDown().text(`Paiement vérifié : ${row.paymentProvider} / ${row.paymentReference} / ${date(row.paymentDate)}`);
    else doc.moveDown().text("En attente de paiement confirmé. Aucun quota activé.");
    doc.moveDown().fontSize(9).fillColor("#52646B").text("Document commercial. Les mentions fiscales de l'émetteur doivent être validées avant utilisation fiscale."); doc.end();
  });
}
function document(customer: boolean): RequestHandler { return handle(async (req, res) => {
  const id = extensionId.parse(req.params.id), row = await StorageExtensionOrderModel.findOne({ _id: id, ...(customer ? { tenantId: tenantId(req) } : {}), status: { $in: ["PENDING", "DECLARED", "PAID"] } }).lean().exec();
  if (!row || !mayManageClient(String(row.tenantId))) throw fail("Document introuvable.", 404);
  res.type("application/pdf").attachment(`stockage-${row.reference}.pdf`).send(await pdf(row));
}); }
storageExtensionCustomerRouter.get("/orders/:id/document", document(true));
storageExtensionOwnerRouter.get("/orders/:id/document", document(false));
