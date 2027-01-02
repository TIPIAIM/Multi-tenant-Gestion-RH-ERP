import { Router, type Request, type RequestHandler } from "express";
import { saasLandingRouter } from "./saas-landing.routes.js";
import mongoose, { Types, type ClientSession } from "mongoose";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { TenantRegistrationAuditModel } from "../tenants/tenant-registration.model.js";
import { AuthSessionModel } from "../auth/auth-session.model.js";
import type { Tenant } from "../tenants/tenant.types.js";
import { UserModel } from "../users/user.model.js";
import { SaasBillingModel, SaasEventModel, SaasPlanModel, type Billing } from "./saas.models.js";
import { createSaasPlanSchema, updateSaasPlanSchema, saasAccountCapacity, saasMonthlyPrice } from "./saas-catalog-policy.js";
import { annualEncashments, commercialFollowups, commercialLicenseFilter, DAY_MS, discountFields, renewalReminder, RENEWAL_WINDOW_DAYS } from "./saas-commercial.js";
import { financeLedgerSchema, financeQuerySchema, getFinanceLedger, getFinanceOverview } from "./saas-finance.js";
import { costInput, costEdit, costVoid, costListQuery, createOperatingCost, editOperatingCost, voidOperatingCost, listOperatingCosts } from "./saas-finance-costs.js";
import { crmOperatorRouter, crmCustomerRouter } from "./saas-crm.routes.js";
import { contractOwnerRouter, contractCustomerRouter } from "./saas-contracts.routes.js";
import { saasAccessRouter } from "./saas-access.routes.js";
import { contractRenewalsRouter } from "./saas-contract-renewals.routes.js";
import { saasSecurityRouter } from "./saas-security.routes.js";
import { platformSettingsRouter, platformTermsRouter } from "./saas-platform-settings.routes.js";
import { complianceOwnerRouter, privacyCustomerRouter } from "./saas-compliance.routes.js";
import { getPlatformSettings } from "./saas-platform-settings.model.js";
import { publicPlatformSettings } from "./saas-platform-settings.policy.js";
import { saasAlertsRouter } from "./saas-alerts.routes.js";
import { editableStrategyMonth, strategyMonth, strategyRiskQuerySchema, strategySettingsQuerySchema, strategySettingsSchema } from "./saas-strategy.policy.js";
import { getStrategyOverview, getStrategyRisks } from "./saas-strategy.service.js";
import { getStrategySettings, updateStrategySettings } from "./saas-strategy.settings.js";
import { getSupervisionOverview, getSupervisionCompanies, getSupervisionBackups, getSupervisionIncidents, getSupervisionJournal } from "./saas-supervision.service.js";
import { supervisionCompanyQuery, supervisionIncidentQuery, supervisionJournalQuery } from "./saas-supervision.policy.js";
import { resourceUsageQuery } from "./saas-resource-usage.policy.js";
import { hydrateResourceUsage, resourceUsageMonitor } from "./saas-resource-usage.service.js";
import { quotaMeasurements, storageOwnerRouter } from "./saas-storage.routes.js";
import { storageExtensionOwnerRouter, storageExtensionCustomerRouter } from "./saas-storage-extensions.routes.js";
import { reserveSaasPaymentReference, StorageExtensionOrderModel } from "./saas-storage-extensions.model.js";
import { isPurgeableRegistration, isUnusedRegistration, registrationDeletionBlock, registrationDeletionSchema, registrationPurgeSchema } from "./saas-registration-deletion.policy.js";
import { purgeArchivedRegistrationData, recordRegistrationPurge } from "./saas-registration-purge.service.js";
import { getProfitability, saveProfitabilitySettings } from "./saas-profitability.service.js";
import { profitabilityQuery, profitabilitySettingsInput } from "./saas-profitability.policy.js";
import { requireTrustedMutationOrigin } from "../../middlewares/mutation-origin.middleware.js";
import { maintenanceOwnerRouter, serviceCustomerRouter } from "./saas-maintenance.routes.js";
import { effectiveModuleAccess } from "./saas-module-access.policy.js";
import { saasModuleAccessRouter } from "./saas-module-access.routes.js";
import { calculateSubscription, commercialRulesSchema, MAX_TOTAL_GNF, subscriptionTermSchema } from "./saas-pricing.js";
import { COMMERCIAL_SETTINGS_ID, getCommercialPolicy, SaasCommercialSettingsModel } from "./saas-commercial-settings.js";
import { receiptIssuerName, renderSaasInvoice, renderSaasReceipt } from "./saas-receipt.js";
import { rollbackTestPayment, snapshotLicense } from "./saas-payment-rollback.js";
import { SaasPaymentSimulationModel, simulationActionSchema, simulationCreateSchema, simulationListSchema, nextSimulationState, type PaymentSimulation } from "./saas-payment-simulation.js";
import { grantMatchesVip, resolveVipExit, vipExitCapacityConflict, type VipExit } from "./saas-vip-exit.js";
import { canStartTrial, isAwaitingSubscription, isSaasOperator, licenseBlocksAccess, licenseStatus, mayManageClient, operatorAccounts, paidTerm, paymentKey, saasSelfServiceEnabled, trialLicense, vipLicense, type LicenseStatus, type SaasLicense, type VipSaasLicense } from "./saas-policy.js";

import { ORANGE_MONEY_PROVIDER, normalizeGuineanMobile, orangeMoneyInstructions, paymentDeclarationSchema, paymentConfirmationSchema } from "./saas-payment.policy.js";

const id = z.string().regex(/^[a-f\d]{24}$/i);
const seats = saasAccountCapacity;
const revisionSchema = z.object({ revision: z.number().int().min(0) }).strict();
const reasonSchema = revisionSchema.extend({ reason: z.string().trim().min(3).max(250) }).strict();
const voidTestPaymentSchema = reasonSchema.extend({ confirmNoRealPayment: z.literal(true) }).strict();
const subscribeSchema = z.object({ planId: id, months: subscriptionTermSchema, expectedTotalGnf: z.number().int().min(1).max(MAX_TOTAL_GNF) }).strict();
const issueSchema = subscribeSchema.extend({ ...discountFields.shape, expectedTotalGnf: subscribeSchema.shape.expectedTotalGnf.optional() }).strict();
const planChangeSchema = revisionSchema.extend({
  planId: id,
  expectedPlanName: z.string().trim().min(2).max(80),
  expectedMaxUsers: seats,
  expectedMonthlyPriceGnf: saasMonthlyPrice,
  reason: z.string().trim().min(3).max(250),
  confirmWithoutBilling: z.literal(true),
}).strict();
const settingsSchema = z.object({ revision: z.number().int().min(0), rules: commercialRulesSchema }).strict();
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("trial"), days: z.number().int().min(1).max(90), maxUsers: seats }).strict(),
  z.object({ action: z.enum(["suspend", "resume"]), reason: z.string().trim().min(3).max(250) }).strict(),
]);
const vipActionSchema = z.discriminatedUnion("action", [
  reasonSchema.extend({ action: z.literal("grant"), maxUsers: seats, confirmWithoutBilling: z.literal(true) }).strict(),
  reasonSchema.extend({ action: z.literal("capacity"), maxUsers: seats }).strict(),
  reasonSchema.extend({ action: z.enum(["pause", "resume"]) }).strict(),
  reasonSchema.extend({ action: z.literal("end"), confirmWithoutBilling: z.literal(true) }).strict(),
]);

function auth(request: Request) { return request.auth!; }
function tenantId(request: Request) { return String(request.tenant!._id); }
function forbid(message = "Réservé à l'administrateur de la plateforme.") { return new AppError(message, 403, "SAAS_FORBIDDEN"); }
function notFound() { return new AppError("Élément commercial introuvable.", 404, "SAAS_NOT_FOUND"); }
function conflict(message: string) { return new AppError(message, 409, "SAAS_CONFLICT"); }
const handle = (fn: RequestHandler): RequestHandler => async (request, response, next) => {
  try { await fn(request, response, next); } catch (error) { next(error); }
};
const requireAdmin: RequestHandler = (request, _response, next) => auth(request).role === "TENANT_ADMIN" ? next() : next(forbid("Réservé à l'administrateur de votre entreprise."));
const requireOperator: RequestHandler = (request, _response, next) => isSaasOperator(auth(request)) ? next() : next(forbid());
function clientId(request: Request) {
  const value = id.parse(request.params.id);
  if (!mayManageClient(value)) throw forbid("L'entreprise du propriétaire est protégée contre les restrictions commerciales.");
  return value;
}
function requireCommercialTenant(tenant: { saasInternal?: boolean }) {
  if (tenant.saasInternal) throw forbid("L'espace interne du propriétaire n'est pas une entreprise cliente.");
}
function licenseView(license?: SaasLicense | null) {
  const awaitingSubscription = isAwaitingSubscription(license);
  return { status: licenseStatus(license), blocked: licenseBlocksAccess(license),
    awaitingSubscription, canStartTrial: canStartTrial(license),
    kind: license?.kind ?? null, planId: license?.planId ?? null,
    paidTermInProgress: license?.kind === "PAID" && new Date(license.endsAt) > new Date(),
    planName: awaitingSubscription ? "Souscription requise" : license?.planName ?? "Accès historique",
    maxUsers: license?.maxUsers ?? null, startsAt: license?.startsAt ?? null, endsAt: license?.endsAt ?? null,
    graceEndsAt: license && license.kind !== "VIP" ? new Date(new Date(license.endsAt).getTime() + license.graceDays * DAY_MS) : null,
    reminder: renewalReminder(license) };
}
async function activeUsers(value: string, session?: ClientSession) {
  return UserModel.countDocuments({ tenantId: value, isActive: true }).session(session ?? null).exec();
}
async function registrationDeletionPreview(value: string, session?: ClientSession) {
  const registration = await TenantRegistrationAuditModel.findOne({ tenantId: value, channel: "SELF_SERVICE" }).select("administratorUserId").session(session ?? null).lean().exec();
  const users = await UserModel.countDocuments({ tenantId: value }).session(session ?? null).exec();
  const initial = registration && await UserModel.exists({ tenantId: value, _id: registration.administratorUserId, role: "TENANT_ADMIN" }).session(session ?? null);
  const payment = await SaasBillingModel.exists({ tenantId: value, $or: [{ status: { $in: ["DECLARED", "PAID"] } }, { paidAt: { $ne: null } }, { paymentKey: { $ne: null } }, { declaredAt: { $ne: null } }] }).session(session ?? null);
  const storageOrder = await StorageExtensionOrderModel.exists({ tenantId: value, status: { $ne: "CANCELLED" } }).session(session ?? null);
  const reason = registrationDeletionBlock({ registered: Boolean(registration), onlyInitialAdministrator: users === 1 && Boolean(initial), protectedPayment: Boolean(payment), storageOrder: Boolean(storageOrder) });
  const pendingInvoices = await SaasBillingModel.countDocuments({ tenantId: value, status: "PENDING", open: true }).session(session ?? null).exec();
  return { allowed: !reason, reason, pendingInvoices };
}
async function audit(request: Request, action: string, targetId: string, client: string | undefined, details: Record<string, unknown>, session: ClientSession) {
  await SaasEventModel.create([{ tenantId: client, actorUserId: auth(request).userId, action, targetId, details }], { session });
}
function invoiceView(invoice: Billing & { _id: unknown }) {
  const { _id, reference, planName, months, amountGnf, maxUsers, status, revision, createdAt,
    paymentMethod, paymentProvider, paymentReference, paymentPayerPhone, paymentDate, declaredAt, paidAt, periodStart, periodEnd, note, grossAmountGnf, discountGnf, discountReason } = invoice;
  return { id: String(_id), reference, planName, months, amountGnf, maxUsers, status, revision, createdAt,
    paymentMethod, paymentProvider, paymentReference, paymentPayerPhone, paymentDate, declaredAt, paidAt, periodStart, periodEnd, note,
    grossAmountGnf: grossAmountGnf ?? amountGnf, discountGnf: discountGnf ?? 0, discountReason,
    annualRebateBps: invoice.annualRebateBps, firstRebateBps: invoice.firstRebateBps, promotionBps: invoice.promotionBps,
    automaticDiscountGnf: invoice.automaticDiscountGnf, manualDiscountGnf: invoice.manualDiscountGnf, netHtGnf: invoice.netHtGnf,
    taxRateBps: invoice.taxRateBps, vatGnf: invoice.vatGnf, cancelledAt: invoice.cancelledAt, archivedAt: invoice.archivedAt };
}
async function invoicesFor(value: string, archived = false) {
  const rows = await SaasBillingModel.find({ tenantId: value, archivedAt: archived ? { $ne: null } : null }).sort({ createdAt: -1 }).limit(100).lean().exec();
  return rows.map(row => invoiceView(row));
}
function planView(plan: { _id: unknown; name: string; description: string; monthlyPriceGnf: number; maxUsers: number; active: boolean }) {
  return { id: String(plan._id), name: plan.name, description: plan.description, monthlyPriceGnf: plan.monthlyPriceGnf,
    maxUsers: plan.maxUsers, active: plan.active };
}
async function firstSubscription(value: string, license?: SaasLicense | null, session?: ClientSession) {
  return license?.kind !== "PAID" && license?.kind !== "VIP" && !(await SaasBillingModel.exists({ tenantId: value, status: "PAID" }).session(session ?? null));
}
function requireSelfService(request: Request) {
  if (request.tenant!.saasLicense?.kind === "VIP") throw forbid("Votre entreprise bénéficie déjà d'un accès VIP gratuit.");
  if (!saasSelfServiceEnabled() || !mayManageClient(tenantId(request))) throw forbid("La souscription en libre-service n'est pas disponible.");
  requireCommercialTenant(request.tenant!);
}

export const saasRouter = Router();
saasRouter.use("/public", saasLandingRouter);
saasRouter.use(requireAuth, tenantContextMiddleware);
saasRouter.use((_request, response, next) => { response.set("Cache-Control", "private, no-store"); next(); });
saasRouter.get("/me", handle(async (request, response) => {
  const admin = auth(request).role === "TENANT_ADMIN";
  const operator = isSaasOperator(auth(request));
  const configuration = await getPlatformSettings();
  response.json({ success: true, data: { operator, owner: operator && request.tenant!.saasInternal === true, admin,
    tenant: { id: tenantId(request), name: request.tenant!.name },
    modules: effectiveModuleAccess(request.tenant!.saasModuleAccess),
    selfService: admin && !operator && request.tenant!.saasLicense?.kind !== "VIP" && !request.tenant!.saasInternal && mayManageClient(tenantId(request)) && saasSelfServiceEnabled(),
    license: licenseView(request.tenant!.saasLicense),
    supportEnabled: admin && !operator && !request.tenant!.saasInternal && operatorAccounts().length > 0 && mayManageClient(tenantId(request)),
    activeUsers: admin ? await activeUsers(tenantId(request)) : null,
    supportContact: configuration.brand.supportContact,
    platform: publicPlatformSettings(configuration),
    orangeMoney: admin && !operator ? orangeMoneyInstructions() : null,
    paymentInstructions: admin ? configuration.billing.paymentInstructions : "" } });
}));
saasRouter.get("/invoices", requireAdmin, handle(async (request, response) => {
  response.json({ success: true, data: await invoicesFor(tenantId(request)) });
}));
saasRouter.get("/subscription-options", requireAdmin, handle(async (request, response) => {
  requireSelfService(request);
  const [plans, policy, firstEligible] = await Promise.all([
    SaasPlanModel.find({ active: true }).sort({ monthlyPriceGnf: 1 }).limit(100).lean().exec(),
    getCommercialPolicy(), firstSubscription(tenantId(request), request.tenant!.saasLicense),
  ]);
  response.json({ success: true, data: { plans: plans.map(planView), policy, firstEligible } });
}));
saasRouter.post("/subscription", requireAdmin, handle(async (request, response) => {
  requireSelfService(request);
  const input = subscribeSchema.parse(request.body);
  await issueSubscription(request, tenantId(request), { ...input, discountGnf: 0 });
  response.status(201).json({ success: true, data: null });
}));
async function sendReceipt(request: Request, response: Parameters<RequestHandler>[1], platform: boolean, receipt = true) {
  const invoiceId = id.parse(request.params.id);
  const row = await SaasBillingModel.findOne({ _id: invoiceId, ...(platform ? {} : { tenantId: tenantId(request) }) }).lean().exec();
  if (!row || (platform && !mayManageClient(String(row.tenantId)))) throw notFound();
  if (receipt && (row.status !== "PAID" || !row.paidAt)) throw conflict("Le reçu est disponible uniquement après confirmation du règlement.");
  if (!receipt && row.status === "CANCELLED") throw conflict("Cette facture a été annulée.");
  const tenant = platform ? await TenantModel.findById(row.tenantId).select("name legalName saasInternal").lean().exec() : request.tenant!;
  if (!tenant) throw notFound();
  requireCommercialTenant(tenant);
  const pdf = await (receipt ? renderSaasReceipt(row, tenant.legalName || tenant.name) : renderSaasInvoice(row, tenant.legalName || tenant.name));
  response.set({ "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${receipt ? "recu" : "facture"}-${invoiceId}.pdf"`, "Cache-Control": "private, no-store" });
  response.send(pdf);
}
saasRouter.get("/invoices/:id/receipt", requireAdmin, handle(async (request, response) => {
  await sendReceipt(request, response, false);
}));
saasRouter.get("/invoices/:id/document", requireAdmin, handle(async (request, response) => {
  await sendReceipt(request, response, false, false);
}));

async function declarePayment(request: Request, platform: boolean) {
  if (!platform && request.tenant!.saasLicense?.kind === "VIP") throw conflict("Aucun règlement d'abonnement n'est requis pour un accès VIP.");
  const invoiceId = id.parse(request.params.id);
  const input = paymentDeclarationSchema.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const row = await SaasBillingModel.findOne({ _id: invoiceId, ...(platform ? {} : { tenantId: tenantId(request) }) }).session(session).exec();
    if (!row) throw notFound();
    if (platform && !mayManageClient(String(row.tenantId))) throw forbid();
    if (row.status !== "PENDING" || row.revision !== input.revision) throw conflict("L'appel de paiement a déjà changé ; actualisez la page.");
    if (row.amountGnf !== input.amountGnf) throw conflict("Le montant doit correspondre exactement au montant de l'appel de paiement.");
    row.status = "DECLARED";
    row.paymentMethod = input.method;
    if ("payerPhone" in input) {
      row.paymentProvider = ORANGE_MONEY_PROVIDER;
      row.paymentPayerPhone = input.payerPhone;
      row.paymentReference = undefined;
      row.paymentDate = undefined;
    } else {
      row.paymentProvider = input.provider;
      row.paymentReference = input.reference;
      row.paymentDate = input.paymentDate;
      row.paymentPayerPhone = undefined;
    }
    row.declaredAt = new Date(); row.note = undefined;
    row.revision += 1; await row.save({ session });
    await audit(request, "PAYMENT_DECLARED", invoiceId, String(row.tenantId), { amountGnf: input.amountGnf, method: input.method }, session);
  });
}
saasRouter.post("/invoices/:id/declare", requireAdmin, handle(async (request, response) => {
  await declarePayment(request, false);
  response.json({ success: true, data: null });
}));

const platform = Router();
platform.use(requireOperator);
saasRouter.use("/platform", platform);
platform.use("/crm", crmOperatorRouter);
platform.use("/alerts", saasAlertsRouter);
// Global corporate planning is stricter than ordinary delegated commercial access.
const requireOwner: RequestHandler = (request, _response, next) => request.tenant?.saasInternal === true ? next() : next(forbid("Réservé au compte propriétaire de la plateforme."));
platform.use("/maintenance", requireOwner, maintenanceOwnerRouter);
platform.use("/module-access", requireOwner, saasModuleAccessRouter);
platform.use("/contracts", requireOwner, contractOwnerRouter);
platform.use("/access", requireOwner, saasAccessRouter);
platform.use("/contract-renewals", requireOwner, contractRenewalsRouter);
platform.use("/security", requireOwner, saasSecurityRouter);
platform.use("/configuration", requireOwner, platformSettingsRouter);
platform.use("/compliance", requireOwner, complianceOwnerRouter);
platform.use("/storage", requireOwner, storageOwnerRouter);
platform.use("/storage-extensions", requireOwner, storageExtensionOwnerRouter);
saasRouter.use("/storage-extensions", requireAdmin, storageExtensionCustomerRouter);
saasRouter.use("/privacy", privacyCustomerRouter);
saasRouter.use("/terms", platformTermsRouter);
saasRouter.use("/contracts", requireAdmin, contractCustomerRouter);
saasRouter.use("/service", serviceCustomerRouter);
platform.get("/supervision", requireOwner, handle(async (_request, response) => {
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await getSupervisionOverview() });
}));
platform.get("/supervision/companies", requireOwner, handle(async (request, response) => {
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await getSupervisionCompanies(supervisionCompanyQuery.parse(request.query)) });
}));
platform.get("/supervision/resources", requireOwner, handle(async (request, response) => {
  const query = resourceUsageQuery.parse(request.query);
  await hydrateResourceUsage();
  const data = resourceUsageMonitor.read(query);
  const quotas = await quotaMeasurements(data.items.filter(row => !row.internal).map(row => row.id)).catch(() => null);
  response.set("Cache-Control", "private, no-store").json({ success: true, data: { ...data, quotasAvailable: quotas !== null, items: data.items.map(row => ({ ...row, quota: quotas?.get(row.id) ?? null })) } });
}));
platform.post("/supervision/resources/refresh", requireOwner, handle(async (request, response) => {
  z.object({}).strict().parse(request.body ?? {});
  await hydrateResourceUsage();
  const started = resourceUsageMonitor.refresh();
  response.set("Cache-Control", "private, no-store").status(started ? 202 : 200).json({ success: true, data: { started } });
}));
platform.get("/supervision/profitability", requireOwner, handle(async (request, response) => {
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await getProfitability(profitabilityQuery.parse(request.query)) });
}));
platform.patch("/supervision/profitability/settings", requireOwner, requireTrustedMutationOrigin, handle(async (request, response) => {
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await saveProfitabilitySettings(profitabilitySettingsInput.parse(request.body), auth(request).userId) });
}));
platform.get("/supervision/backups", requireOwner, handle(async (request, response) => {
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await getSupervisionBackups(supervisionCompanyQuery.parse(request.query)) });
}));
platform.get("/supervision/incidents", requireOwner, handle(async (request, response) => {
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await getSupervisionIncidents(supervisionIncidentQuery.parse(request.query)) });
}));
platform.get("/supervision/journal", requireOwner, handle(async (request, response) => {
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await getSupervisionJournal(supervisionJournalQuery.parse(request.query)) });
}));
platform.get("/strategy", requireOwner, handle(async (_request, response) => {
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await getStrategyOverview() });
}));
platform.get("/strategy/risks", requireOwner, handle(async (request, response) => {
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await getStrategyRisks(strategyRiskQuerySchema.parse(request.query)) });
}));
platform.get("/strategy/settings", requireOwner, handle(async (request, response) => {
  const now = new Date(), month = strategySettingsQuerySchema.parse(request.query).month ?? strategyMonth(now);
  if (!editableStrategyMonth(month, now)) throw new AppError("Choisissez le mois courant ou l'un des 12 prochains mois.", 400, "SAAS_STRATEGY_MONTH");
  response.set("Cache-Control", "private, no-store").json({ success: true, data: await getStrategySettings(month) });
}));
platform.patch("/strategy/settings", requireOwner, handle(async (request, response) => {
  const settings = await updateStrategySettings(strategySettingsSchema.parse(request.body), auth(request).userId);
  response.set("Cache-Control", "private, no-store").json({ success: true, data: settings });
}));
saasRouter.use("/support/tickets", requireAdmin, crmCustomerRouter);
platform.get("/finance", handle(async (request, response) => {
  const input = financeQuerySchema.parse(request.query);
  const now = new Date();
  const year = input.year ?? now.getUTCFullYear();
  if (year > now.getUTCFullYear()) throw new AppError("L'année ne peut pas être future.", 400, "SAAS_FINANCE_YEAR");
  response.setHeader("Cache-Control", "private, no-store");
  response.json({ success: true, data: await getFinanceOverview(year, now) });
}));
platform.get("/finance/ledger", handle(async (request, response) => {
  const input = financeLedgerSchema.parse(request.query);
  const now = new Date();
  const year = input.year ?? now.getUTCFullYear();
  if (year > now.getUTCFullYear()) throw new AppError("L'année ne peut pas être future.", 400, "SAAS_FINANCE_YEAR");
  response.setHeader("Cache-Control", "private, no-store");
  response.json({ success: true, data: await getFinanceLedger({ ...input, year }, now) });
}));
platform.get("/finance/ledger/export", handle(async (request, response) => {
  const input = financeLedgerSchema.parse(request.query);
  const now = new Date(); const year = input.year ?? now.getUTCFullYear();
  if (year > now.getUTCFullYear()) throw new AppError("L'année ne peut pas être future.", 400, "SAAS_FINANCE_YEAR");
  response.setHeader("Cache-Control", "no-store");
  response.json({ success: true, data: await getFinanceLedger({ ...input, year }, now, true) });
}));
platform.get("/finance/costs", handle(async (request, response) => {
  const input = costListQuery.parse(request.query);
  const now = new Date();
  if (input.year > now.getUTCFullYear()) throw new AppError("L'année ne peut pas être future.", 400, "SAAS_FINANCE_YEAR");
  response.json({ success: true, data: await listOperatingCosts(input, now) });
}));
platform.get("/finance/costs/export", handle(async (request, response) => {
  const input = costListQuery.parse(request.query); const now = new Date();
  if (input.year > now.getUTCFullYear()) throw new AppError("L'année ne peut pas être future.", 400, "SAAS_FINANCE_YEAR");
  response.setHeader("Cache-Control", "no-store");
  response.json({ success: true, data: await listOperatingCosts(input, now, true) });
}));
platform.post("/finance/costs", handle(async (request, response) => {
  const result = await createOperatingCost(costInput.parse(request.body), auth(request).userId);
  response.status(201).json({ success: true, data: result });
}));
platform.patch("/finance/costs/:id", handle(async (request, response) => {
  const result = await editOperatingCost(id.parse(request.params.id), costEdit.parse(request.body), auth(request).userId);
  response.json({ success: true, data: result });
}));
platform.post("/finance/costs/:id/void", handle(async (request, response) => {
  const result = await voidOperatingCost(id.parse(request.params.id), costVoid.parse(request.body), auth(request).userId);
  response.json({ success: true, data: result });
}));
platform.get("/overview", handle(async (_request, response) => {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const protectedTenants = [...new Set(operatorAccounts().map(account => account.split(":")[0]!))].map(value => new Types.ObjectId(value));
  const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const nextYear = new Date(Date.UTC(now.getUTCFullYear() + 1, 0, 1));
  const timedRenewal = [ { $in: ["$saasLicense.kind", ["TRIAL", "PAID"]] }, { $ne: ["$saasLicense.suspended", true] }, { $gt: ["$saasLicense.endsAt", now] } ];
  const [licenses, billing, annual] = await Promise.all([
    TenantModel.aggregate<{ _id: LicenseStatus; count: number; dueSoon: number; due24h?: number; awaiting?: number; vipPaused?: number }>([
      { $match: { _id: { $nin: protectedTenants }, saasInternal: { $ne: true }, saasRegistrationDeletedAt: null } },
      { $group: { _id: { $switch: { branches: [
        { case: { $eq: [{ $ifNull: ["$saasLicense", null] }, null] }, then: "LEGACY" },
        { case: { $eq: ["$saasLicense.suspended", true] }, then: "SUSPENDED" },
        { case: { $eq: ["$saasLicense.kind", "VIP"] }, then: "VIP" },
        { case: { $gt: ["$saasLicense.endsAt", now] }, then: { $cond: [{ $eq: ["$saasLicense.kind", "TRIAL"] }, "TRIAL", "ACTIVE"] } },
        { case: { $gt: [{ $add: ["$saasLicense.endsAt", { $multiply: [{ $ifNull: ["$saasLicense.graceDays", 0] }, 86_400_000] }] }, now] }, then: "GRACE" },
      ], default: "EXPIRED" } }, count: { $sum: 1 },
      dueSoon: { $sum: { $cond: [{ $and: [...timedRenewal, { $lte: ["$saasLicense.endsAt", new Date(now.getTime() + RENEWAL_WINDOW_DAYS * DAY_MS)] }] }, 1, 0] } },
      due24h: { $sum: { $cond: [{ $and: [...timedRenewal, { $lte: ["$saasLicense.endsAt", new Date(now.getTime() + DAY_MS)] }] }, 1, 0] } },
      awaiting: { $sum: { $cond: [{ $and: [{ $eq: ["$saasLicense.kind", "TRIAL"] }, { $ne: ["$saasLicense.suspended", true] },
        { $eq: [{ $ifNull: ["$saasLicense.planId", null] }, null] }, { $eq: ["$saasLicense.maxUsers", 1] }, { $eq: ["$saasLicense.graceDays", 0] },
        { $eq: ["$saasLicense.startsAt", "$saasLicense.endsAt"] }] }, 1, 0] } },
      vipPaused: { $sum: { $cond: [{ $and: [{ $eq: ["$saasLicense.kind", "VIP"] }, { $eq: ["$saasLicense.suspended", true] }] }, 1, 0] } } } },
    ]).exec(),
    SaasBillingModel.aggregate<{ _id: Billing["status"]; count: number; amount: number }>([
      { $match: { tenantId: { $nin: protectedTenants }, $or: [
        { open: true, status: { $in: ["PENDING", "DECLARED"] } },
        { status: "PAID", paidAt: { $gte: monthStart, $lt: nextMonth } },
      ] } },
      { $group: { _id: "$status", count: { $sum: 1 }, amount: { $sum: "$amountGnf" } } },
    ]).exec(),
    SaasBillingModel.aggregate<{ _id: number; amount: number }>([
      { $match: { tenantId: { $nin: protectedTenants }, status: "PAID", paidAt: { $gte: yearStart, $lt: nextYear } } },
      { $group: { _id: { $month: "$paidAt" }, amount: { $sum: "$amountGnf" } } },
    ]).exec(),
  ]);
  const counts: Record<LicenseStatus, number> = { LEGACY: 0, TRIAL: 0, ACTIVE: 0, VIP: 0, GRACE: 0, EXPIRED: 0, SUSPENDED: 0 };
  for (const row of licenses) counts[row._id] = row.count;
  const pending = billing.find(row => row._id === "PENDING");
  const declared = billing.find(row => row._id === "DECLARED");
  const paid = billing.find(row => row._id === "PAID");
  response.json({ success: true, data: { counts, total: licenses.reduce((total, row) => total + row.count, 0),
    renewalsDueCount: licenses.reduce((total, row) => total + (row.dueSoon ?? 0), 0),
    renewalsImminentCount: licenses.reduce((total, row) => total + (row.due24h ?? 0), 0),
    awaitingCount: licenses.reduce((total, row) => total + (row.awaiting ?? 0), 0),
    vipPausedCount: licenses.reduce((total, row) => total + (row.vipPaused ?? 0), 0),
    openAmountGnf: (pending?.amount ?? 0) + (declared?.amount ?? 0), declaredCount: declared?.count ?? 0,
    confirmedMonthGnf: paid?.amount ?? 0, monthStart, ...annualEncashments(annual, now) } });
}));
platform.get("/invoices/:id/receipt", handle(async (request, response) => {
  await sendReceipt(request, response, true);
}));
platform.get("/invoices/:id/document", handle(async (request, response) => {
  await sendReceipt(request, response, true, false);
}));
platform.get("/plans", handle(async (_request, response) => {
  const rows = await SaasPlanModel.find().sort({ active: -1, monthlyPriceGnf: 1 }).limit(100).lean().exec();
  response.json({ success: true, data: rows.map(planView) });
}));
platform.get("/commercial-policy", handle(async (_request, response) => {
  response.json({ success: true, data: await getCommercialPolicy() });
}));
platform.patch("/commercial-policy", handle(async (request, response) => {
  const input = settingsSchema.parse(request.body);
  const result = await mongoose.connection.transaction(async session => {
    const current = await getCommercialPolicy(session);
    if (current.revision !== input.revision) throw conflict("Les paramètres commerciaux ont changé. Actualisez la page.");
    const row = await SaasCommercialSettingsModel.findOneAndUpdate(
      { _id: COMMERCIAL_SETTINGS_ID, revision: input.revision },
      { $set: input.rules, $inc: { revision: 1 } },
      { upsert: input.revision === 0, session, returnDocument: "after", runValidators: true },
    ).exec();
    if (!row) throw conflict("Les paramètres commerciaux ont changé.");
    await audit(request, "COMMERCIAL_POLICY_UPDATED", COMMERCIAL_SETTINGS_ID, undefined, { ...input.rules, revision: row.revision }, session);
    return { ...input.rules, revision: row.revision, taxRateBps: current.taxRateBps };
  });
  response.json({ success: true, data: result });
}));
platform.post("/plans", handle(async (request, response) => {
  const input = createSaasPlanSchema.parse(request.body);
  const result = await mongoose.connection.transaction(async session => {
    const rows = await SaasPlanModel.create([{ ...input, updatedBy: auth(request).userId }], { session });
    const row = rows[0]!;
    await audit(request, "PLAN_CREATED", row.id, undefined, { name: input.name, monthlyPriceGnf: input.monthlyPriceGnf, maxUsers: input.maxUsers }, session);
    return planView(row);
  });
  response.status(201).json({ success: true, data: result });
}));
platform.patch("/plans/:id", handle(async (request, response) => {
  const planId = id.parse(request.params.id);
  const input = updateSaasPlanSchema.parse(request.body);
  const result = await mongoose.connection.transaction(async session => {
    const row = await SaasPlanModel.findByIdAndUpdate(planId, { $set: { ...input, updatedBy: auth(request).userId } },
      { returnDocument: "after", runValidators: true, session }).exec();
    if (!row) throw notFound();
    await audit(request, "PLAN_UPDATED", planId, undefined, input, session);
    return planView(row);
  });
  response.json({ success: true, data: result });
}));
platform.get("/clients", handle(async (request, response) => {
  const query = z.object({ q: z.string().trim().max(80).optional(), page: z.coerce.number().int().min(1).max(1000).default(1),
    followup: z.enum(commercialFollowups).default("all") }).parse(request.query);
  const escaped = query.q?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter: Record<string, unknown> = escaped ? { $or: [{ name: { $regex: escaped, $options: "i" } }, { slug: { $regex: escaped, $options: "i" } }] } : {};
  if (query.followup === "deleted_registrations" && request.tenant?.saasInternal !== true) throw forbid();
  filter.saasRegistrationDeletedAt = query.followup === "deleted_registrations" ? { $ne: null } : null;
  const now = new Date();
  if (query.followup !== "all") {
    filter._id = { $nin: operatorAccounts().map(account => new Types.ObjectId(account.split(":")[0]!)) };
    filter.saasInternal = { $ne: true };
    Object.assign(filter, commercialLicenseFilter(query.followup, now));
  }
  const offset = (query.page - 1) * 25;
  const fields = "name legalName slug status contactEmail contactPhone saasLicense saasInternal saasAccessBlocked saasRegistrationDeletedAt";
  type ClientRow = Pick<Tenant, "name" | "legalName" | "slug" | "status" | "contactEmail" | "contactPhone" | "saasLicense" | "saasInternal" | "saasAccessBlocked" | "saasRegistrationDeletedAt"> & { _id: Types.ObjectId };
  let clients: ClientRow[], total: number;
  if (query.followup === "pending" || query.followup === "declared") {
    const paymentStatus = query.followup === "pending" ? "PENDING" : "DECLARED";
    const [result] = await TenantModel.aggregate<{ items: ClientRow[]; total: { count: number }[] }>([
      { $match: filter },
      { $lookup: { from: SaasBillingModel.collection.name, localField: "_id", foreignField: "tenantId",
        pipeline: [{ $match: { open: true, status: paymentStatus } }, { $project: { _id: 1 } }, { $limit: 1 }], as: "openBilling" } },
      { $match: { "openBilling.0": { $exists: true } } },
      { $facet: { items: [{ $sort: { name: 1, _id: 1 } }, { $skip: offset }, { $limit: 25 },
        { $project: { name: 1, legalName: 1, slug: 1, status: 1, contactEmail: 1, contactPhone: 1, saasLicense: 1, saasInternal: 1, saasAccessBlocked: 1 } }],
        total: [{ $count: "count" }] } },
    ]).exec();
    clients = result?.items ?? []; total = result?.total[0]?.count ?? 0;
  } else {
    [clients, total] = await Promise.all([
      TenantModel.find(filter).select(fields).sort({ name: 1, _id: 1 }).skip(offset).limit(25).lean().exec(),
      TenantModel.countDocuments(filter).exec(),
    ]);
  }
  const totals = await UserModel.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { tenantId: { $in: clients.map(client => client._id) }, isActive: true } },
    { $group: { _id: "$tenantId", count: { $sum: 1 } } },
  ]).exec();
  const counts = new Map(totals.map(row => [String(row._id), row.count]));
  response.json({ success: true, data: { total, page: query.page, limit: 25, items: clients.map(client => ({
    id: String(client._id), name: client.name, legalName: client.legalName, slug: client.slug, status: client.status,
    contactEmail: client.contactEmail, contactPhone: client.contactPhone, manageable: !client.saasInternal && mayManageClient(String(client._id)),
    platformBlocked: client.saasAccessBlocked === true,
    registrationDeletedAt: client.saasRegistrationDeletedAt ?? null,
    license: licenseView(client.saasLicense), activeUsers: counts.get(String(client._id)) ?? 0,
  })) } });
}));
platform.get("/clients/:id", handle(async (request, response) => {
  const value = clientId(request);
  const client = await TenantModel.findById(value).select("name legalName slug contactEmail contactPhone address taxIdentifier registrationNumber status saasLicense saasInternal saasRevision saasAccessBlocked saasRegistrationDeletedAt").exec();
  if (!client) throw notFound();
  requireCommercialTenant(client);
  if (client.saasRegistrationDeletedAt && request.tenant?.saasInternal !== true) throw notFound();
  const registrationDeletion = request.tenant?.saasInternal === true && isUnusedRegistration(client) ? await registrationDeletionPreview(value) : null;
  const history = await SaasEventModel.find({ tenantId: value }).sort({ createdAt: -1 }).limit(50).lean().exec();
  const [policy, firstEligible] = await Promise.all([getCommercialPolicy(), firstSubscription(value, client.saasLicense)]);
  response.json({ success: true, data: { id: value, name: client.name, legalName: client.legalName, slug: client.slug, contactEmail: client.contactEmail,
    contactPhone: client.contactPhone, address: client.address, taxIdentifier: client.taxIdentifier, registrationNumber: client.registrationNumber,
    policy, firstEligible, status: client.status, revision: client.saasRevision ?? 0, license: licenseView(client.saasLicense),
    registrationDeletedAt: client.saasRegistrationDeletedAt ?? null, registrationDeletion,
    canPurgeRegistration: request.tenant?.saasInternal === true && isPurgeableRegistration(client),
    activeUsers: await activeUsers(value), invoices: await invoicesFor(value),
    events: history.filter(row => request.tenant?.saasInternal === true || !["PLATFORM_COMPANY_ACCESS_CHANGED", "PLATFORM_USER_ACCESS_CHANGED", "CLIENT_ADMIN_PASSWORD_RESET", "CONTRACT_FOLLOWUP_CHANGED"].includes(row.action)).map(row => ({ id: String(row._id), action: row.action, createdAt: row.createdAt, details: row.details })) } });
}));
// Removal is intentionally logical: preserve consent evidence and any commercial history.
platform.post("/clients/:id/delete-registration", requireOwner, requireTrustedMutationOrigin, handle(async (request, response) => {
  const value = clientId(request), input = registrationDeletionSchema.parse(request.body);
  const result = await mongoose.connection.transaction(async session => {
    const tenant = await TenantModel.findById(value).session(session).exec();
    if (!tenant) throw notFound();
    requireCommercialTenant(tenant);
    if (!isUnusedRegistration(tenant) || (tenant.saasRevision ?? 0) !== input.revision)
      throw conflict("Cette inscription n'est plus en attente d'une première souscription. Actualisez la fiche.");
    const preview = await registrationDeletionPreview(value, session);
    if (!preview.allowed) throw conflict(preview.reason!);
    const now = new Date(), actor = new Types.ObjectId(auth(request).userId);
    // Issuing a new subscription also writes the tenant. Declaring a payment
    // writes the invoice. Both operations conflict with this transaction.
    tenant.status = "ARCHIVED";
    tenant.saasRegistrationDeletedAt = now;
    tenant.saasAccessBlocked = true;
    tenant.saasAccessRevision = (tenant.saasAccessRevision ?? 0) + 1;
    tenant.saasRevision = (tenant.saasRevision ?? 0) + 1;
    if (tenant.saasLicense) tenant.saasLicense.suspended = true;
    await tenant.save({ session });
    const pending = await SaasBillingModel.find({ tenantId: value, status: "PENDING", open: true }).session(session).exec();
    for (const invoice of pending) {
      invoice.status = "CANCELLED"; invoice.open = false; invoice.cancelledAt = now; invoice.cancelledBy = actor;
      invoice.note = input.reason; invoice.revision += 1;
      await invoice.save({ session });
      await audit(request, "BILLING_CANCELLED", String(invoice._id), value, { reference: invoice.reference, reason: input.reason }, session);
    }
    const revoked = await AuthSessionModel.updateMany({ tenantId: value, revokedAt: null }, { $set: { revokedAt: now } }, { session }).exec();
    await audit(request, "REGISTRATION_DELETED", value, value, { reason: input.reason, cancelledInvoices: pending.length, revokedSessions: revoked.modifiedCount ?? 0 }, session);
    return { registrationDeletedAt: now, cancelledInvoices: pending.length };
  });
  response.json({ success: true, data: result });
}));
// Permanent deletion is a second, deliberately separate owner-only operation.
platform.post("/clients/:id/purge-registration", requireOwner, requireTrustedMutationOrigin, handle(async (request, response) => {
  const value = clientId(request), input = registrationPurgeSchema.parse(request.body);
  const deletedRecords = await mongoose.connection.transaction(async session => {
    const tenant = await TenantModel.findById(value).session(session).exec();
    if (!tenant) throw notFound();
    requireCommercialTenant(tenant);
    if (!isPurgeableRegistration(tenant) || (tenant.saasRevision ?? 0) !== input.revision)
      throw conflict("Seule une inscription sans abonnement déjà archivée peut être supprimée définitivement. Actualisez la fiche.");
    if (input.confirmationSlug !== tenant.slug) throw conflict("L'identifiant de confirmation ne correspond pas à cette inscription.");
    if (tenant.branding?.logoUrl) throw conflict("Un logo est associé à cette inscription. La suppression définitive n'est pas disponible.");
    const preview = await registrationDeletionPreview(value, session);
    if (!preview.allowed) throw conflict(preview.reason!);
    const count = await purgeArchivedRegistrationData(value, session);
    await recordRegistrationPurge(auth(request).userId, count, session);
    return count;
  });
  resourceUsageMonitor.forgetTenant(value);
  response.json({ success: true, data: { deletedRecords } });
}));
platform.get("/clients/:id/archived-invoices", requireOwner, handle(async (request, response) => {
  const value = clientId(request);
  const tenant = await TenantModel.findById(value).select("saasInternal").lean().exec();
  if (!tenant) throw notFound();
  requireCommercialTenant(tenant);
  response.json({ success: true, data: await invoicesFor(value, true) });
}));
// Test payments live in their own collection and never participate in billing,
// seat limits, first-subscription discounts, notifications or financial exports.
async function simulationClient(request: Request) {
  const value = clientId(request);
  const tenant = await TenantModel.findById(value).select("saasInternal saasRegistrationDeletedAt").lean().exec();
  if (!tenant) throw notFound();
  requireCommercialTenant(tenant);
  if (tenant.saasRegistrationDeletedAt) throw conflict("Cette inscription est archivée.");
  return value;
}
function simulationView(row: PaymentSimulation & { _id: unknown }) {
  return { id: String(row._id), reference: row.reference, planName: row.planName, months: row.months, maxUsers: row.maxUsers,
    firstSubscription: row.firstSubscription, method: row.method, amounts: row.amounts, status: row.status,
    revision: row.revision, createdAt: row.createdAt, updatedAt: row.updatedAt, archivedAt: row.archivedAt, history: row.history.map(entry => ({ action: entry.action, at: entry.at, reason: entry.reason })) };
}
platform.get("/clients/:id/payment-simulations", requireOwner, handle(async (request, response) => {
  const value = await simulationClient(request);
  const input = simulationListSchema.parse(request.query);
  const filter = { tenantId: value, archivedAt: input.archived === "1" ? { $ne: null } : null };
  const limit = 15;
  const [rows, total] = await Promise.all([
    SaasPaymentSimulationModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((input.page - 1) * limit).limit(limit).lean().exec(),
    SaasPaymentSimulationModel.countDocuments(filter).exec(),
  ]);
  response.json({ success: true, data: { items: rows.map(simulationView), total, page: input.page, limit } });
}));
platform.post("/clients/:id/payment-simulations", requireOwner, handle(async (request, response) => {
  const value = await simulationClient(request);
  const input = simulationCreateSchema.parse(request.body);
  const [plan, policy] = await Promise.all([SaasPlanModel.findOne({ _id: input.planId, active: true }).lean().exec(), getCommercialPolicy()]);
  if (!plan) throw notFound();
  const amounts = calculateSubscription(plan.monthlyPriceGnf, input.months, policy, input.firstSubscription, input.discountGnf, input.discountReason);
  if (!amounts || amounts.amountGnf !== input.expectedTotalGnf) throw conflict("Le tarif de simulation a changé ou le rabais est invalide. Actualisez l'aperçu.");
  const key = new Types.ObjectId(), now = new Date(), actorUserId = new Types.ObjectId(auth(request).userId);
  const row = await SaasPaymentSimulationModel.create({ _id: key, tenantId: value, reference: `TEST-${String(key).toUpperCase()}`,
    createdBy: actorUserId, planId: input.planId, planName: plan.name, maxUsers: plan.maxUsers, monthlyPriceGnf: plan.monthlyPriceGnf,
    months: input.months, firstSubscription: input.firstSubscription, method: input.method, amounts, status: "PENDING", revision: 0,
    history: [{ action: "create", actorUserId, at: now }] });
  response.status(201).json({ success: true, data: simulationView(row) });
}));
platform.post("/clients/:id/payment-simulations/:simulationId", requireOwner, handle(async (request, response) => {
  const value = await simulationClient(request);
  const key = id.parse(request.params.simulationId), input = simulationActionSchema.parse(request.body);
  const row = await SaasPaymentSimulationModel.findOne({ _id: key, tenantId: value }).lean().exec();
  if (!row) throw notFound();
  const nextStatus = nextSimulationState(row.status, Boolean(row.archivedAt), input.action);
  if (row.revision !== input.revision || !nextStatus) throw conflict("La simulation a changé ou cette action n'est plus disponible.");
  const now = new Date();
  const updated = await SaasPaymentSimulationModel.findOneAndUpdate({ _id: key, tenantId: value, revision: input.revision }, {
    $set: { status: nextStatus, ...(input.action === "archive" ? { archivedAt: now } : {}) },
    ...(input.action === "restore" ? { $unset: { archivedAt: 1 } } : {}),
    $inc: { revision: 1 },
    $push: { history: { $each: [{ action: input.action, actorUserId: new Types.ObjectId(auth(request).userId), at: now, ...(input.reason ? { reason: input.reason } : {}) }], $slice: -50 } },
  }, { returnDocument: "after", runValidators: true }).exec();
  if (!updated) throw conflict("La simulation a changé. Actualisez la liste.");
  response.json({ success: true, data: simulationView(updated) });
}));
platform.get("/clients/:id/contract-history", requireOwner, handle(async (request, response) => {
  const value = await simulationClient(request);
  const { page } = z.object({ page: z.coerce.number().int().min(1).max(1000).default(1) }).strict().parse(request.query);
  const filter = { tenantId: value, action: { $in: ["LICENSE_PLAN_CHANGED", "LICENSE_TRIAL", "LICENSE_SUSPEND", "LICENSE_RESUME", "VIP_GRANT", "VIP_CAPACITY", "VIP_PAUSE", "VIP_RESUME", "VIP_END", "PAYMENT_CONFIRMED", "PAYMENT_TEST_VOIDED"] } };
  const limit = 15;
  const [rows, total] = await Promise.all([
    SaasEventModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean().exec(),
    SaasEventModel.countDocuments(filter).exec(),
  ]);
  response.json({ success: true, data: { items: rows.map(row => ({ id: String(row._id), action: row.action, createdAt: row.createdAt, details: row.details })), total, page, limit } });
}));
platform.post("/clients/:id/license", handle(async (request, response) => {
  const value = clientId(request);
  const input = actionSchema.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const tenant = await TenantModel.findById(value).session(session).exec();
    if (!tenant) throw notFound();
    requireCommercialTenant(tenant);
    if (tenant.saasRegistrationDeletedAt) throw conflict("Cette inscription a été supprimée.");
    if (tenant.saasLicense?.kind === "VIP") throw conflict("Le statut VIP est géré uniquement par le propriétaire depuis la rubrique Accès VIP.");
    if (input.action === "trial") {
      if (!canStartTrial(tenant.saasLicense)) throw conflict("Une licence ou un essai existe déjà ; aucun nouvel essai ne peut être accordé.");
      if (await activeUsers(value, session) > input.maxUsers) throw conflict("Le nombre de comptes actifs dépasse la capacité choisie.");
      tenant.saasLicense = trialLicense(input.days, input.maxUsers);
    } else {
      if (!tenant.saasLicense) throw conflict("Cette entreprise n'a pas encore de licence commerciale.");
      tenant.saasLicense.suspended = input.action === "suspend";
    }
    tenant.saasRevision = (tenant.saasRevision ?? 0) + 1;
    await tenant.save({ session });
    await audit(request, `LICENSE_${input.action.toUpperCase()}`, value, value, input, session);
  });
  response.json({ success: true, data: null });
}));
async function vipExitFor(value: string, current: VipSaasLicense, now: Date, session?: ClientSession): Promise<VipExit> {
  // Only the verified commercial ledger and the grant's own audit event can
  // restore an earlier timed entitlement. The simulation collection is absent.
  const grant = await SaasEventModel.findOne({ tenantId: value, action: "VIP_GRANT" }).sort({ createdAt: -1, _id: -1 }).lean().session(session ?? null).exec();
  const confirmed = await SaasBillingModel.findOne({ tenantId: value, status: "PAID", paidAt: { $lte: current.startsAt } })
    .sort({ paidAt: -1, _id: -1 }).select("planId planName maxUsers periodStart periodEnd reference").lean().session(session ?? null).exec();
  const prior = grant && grantMatchesVip(current, grant.details, grant.createdAt) ? grant.details.previous : undefined;
  return resolveVipExit(current, prior, confirmed, now);
}
platform.get("/clients/:id/vip-exit-preview", requireOwner, handle(async (request, response) => {
  const value = clientId(request);
  const tenant = await TenantModel.findOne({ _id: value, status: "ACTIVE" }).select("saasLicense saasRevision saasInternal").lean().exec();
  if (!tenant) throw notFound();
  requireCommercialTenant(tenant);
  if (tenant.saasLicense?.kind !== "VIP") throw conflict("Cette entreprise ne possède pas de licence VIP.");
  const now = new Date();
  const [result, used, pending] = await Promise.all([vipExitFor(value, tenant.saasLicense, now), activeUsers(value), SaasBillingModel.exists({ tenantId: value, open: true }).exec()]);
  response.json({ success: true, data: { mode: result.mode, license: licenseView(result.license), paymentReference: result.paymentReference,
    revision: tenant.saasRevision ?? 0, activeUsers: used, capacityConflict: vipExitCapacityConflict(result.license, used, now), openInvoice: Boolean(pending) } });
}));
// VIP is an explicit free entitlement, not an untracked legacy account or an
// invoice with a zero amount. Only the platform owner can administer it.
platform.post("/clients/:id/vip", requireOwner, handle(async (request, response) => {
  const value = clientId(request);
  const input = vipActionSchema.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const tenant = await TenantModel.findOne({ _id: value, status: "ACTIVE" }).session(session).exec();
    if (!tenant) throw notFound();
    requireCommercialTenant(tenant);
    if ((tenant.saasRevision ?? 0) !== input.revision) throw conflict("La licence ou les comptes actifs ont changé. Actualisez la fiche avant de confirmer.");
    const current = tenant.saasLicense;
    const previous = snapshotLicense(current);
    let exit: VipExit | undefined;
    if (input.action === "grant" || input.action === "capacity") {
      if (input.action === "grant" && current?.kind === "VIP") throw conflict("Cette entreprise possède déjà une licence VIP.");
      if (input.action === "capacity" && current?.kind !== "VIP") throw conflict("Cette entreprise ne possède pas de licence VIP.");
      if (input.action === "grant" && await SaasBillingModel.exists({ tenantId: value, open: true }).session(session)) {
        throw conflict("Un appel de paiement est en cours. Traitez-le avant d'accorder l'accès VIP.");
      }
      const used = await activeUsers(value, session);
      if (used > input.maxUsers) throw conflict(`La capacité doit couvrir les ${used} comptes actifs de l'entreprise.`);
      if (input.action === "grant") {
        // Preserve a prior administrative suspension; the owner may explicitly resume.
        tenant.saasLicense = vipLicense(input.maxUsers, current?.suspended ?? false);
      } else if (current?.kind === "VIP") {
        if (current.maxUsers === input.maxUsers) throw conflict("Cette capacité est déjà appliquée.");
        current.maxUsers = input.maxUsers;
      }
    } else if (input.action === "end") {
      if (current?.kind !== "VIP") throw conflict("Cette entreprise ne possède pas de licence VIP.");
      if (await SaasBillingModel.exists({ tenantId: value, open: true }).session(session)) throw conflict("Traitez l'appel de paiement en cours avant de terminer l'accès VIP.");
      const now = new Date();
      exit = await vipExitFor(value, current, now, session);
      const used = await activeUsers(value, session);
      if (vipExitCapacityConflict(exit.license, used, now)) throw conflict(`La licence à restaurer autorise ${exit.license.maxUsers} comptes, contre ${used} comptes actifs. Ajustez d'abord les comptes actifs.`);
      tenant.saasLicense = exit.license;
    } else {
      if (current?.kind !== "VIP") throw conflict("Cette entreprise ne possède pas de licence VIP.");
      const suspended = input.action === "pause";
      if (current.suspended === suspended) throw conflict(suspended ? "L'accès VIP est déjà en pause." : "L'accès VIP est déjà actif.");
      current.suspended = suspended;
    }
    tenant.saasRevision = (tenant.saasRevision ?? 0) + 1;
    await tenant.save({ session });
    const next = tenant.saasLicense!;
    await audit(request, `VIP_${input.action.toUpperCase()}`, value, value, { previous, next: snapshotLicense(next),
      ...(input.action === "grant" ? { vipStartedAt: next.startsAt } : {}),
      ...(exit ? { restorationMode: exit.mode, ...(exit.paymentReference ? { paymentReference: exit.paymentReference } : {}) } : {}),
      reason: input.reason, billingMode: exit ? "VIP_EXIT_NO_BILLING" : "COMPLIMENTARY_NO_BILLING" }, session);
  });
  response.json({ success: true, data: null });
}));
// An administrative adjustment is not a payment, renewal or refund. Only the
// internal owner can change the entitlement during an already paid term.
platform.post("/clients/:id/plan-change", requireOwner, handle(async (request, response) => {
  const value = clientId(request);
  const input = planChangeSchema.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const tenant = await TenantModel.findOne({ _id: value, status: "ACTIVE" }).session(session).exec();
    if (!tenant) throw notFound();
    requireCommercialTenant(tenant);
    if ((tenant.saasRevision ?? 0) !== input.revision) throw conflict("La licence ou les comptes actifs ont changé. Actualisez la fiche avant de confirmer.");
    const current = tenant.saasLicense;
    const now = new Date();
    if (!current || current.kind !== "PAID" || new Date(current.endsAt) <= now) {
      throw conflict("Aucune période payée en cours. Utilisez le contrat commercial pour souscrire ou renouveler.");
    }
    const plan = await SaasPlanModel.findOne({ _id: input.planId, active: true }).session(session).exec();
    if (!plan) throw conflict("Cette offre n'est plus disponible. Actualisez le catalogue.");
    const nextPlanId = String(plan._id);
    if (plan.name !== input.expectedPlanName || plan.maxUsers !== input.expectedMaxUsers || plan.monthlyPriceGnf !== input.expectedMonthlyPriceGnf) {
      throw conflict("L'offre a changé. Actualisez la fiche avant de confirmer.");
    }
    if (current.planId === nextPlanId && current.maxUsers === plan.maxUsers && current.planName === plan.name) {
      throw conflict("Cette offre et cette capacité sont déjà appliquées.");
    }
    if (await SaasBillingModel.exists({ tenantId: value, open: true }).session(session)) {
      throw conflict("Un appel de paiement est en cours. Traitez-le avant de modifier l'offre de cette entreprise.");
    }
    const used = await activeUsers(value, session);
    if (used > plan.maxUsers) throw conflict(`Cette offre autorise ${plan.maxUsers} comptes, mais ${used} sont actifs. Choisissez une capacité suffisante.`);

    const previous = { planId: current.planId ?? null, planName: current.planName, maxUsers: current.maxUsers };
    // Preserve start/end dates, grace period, suspension, and all invoices.
    current.planId = nextPlanId;
    current.planName = plan.name;
    current.maxUsers = plan.maxUsers;
    tenant.saasRevision = (tenant.saasRevision ?? 0) + 1;
    await tenant.save({ session });
    await audit(request, "LICENSE_PLAN_CHANGED", value, value, {
      previous, next: { planId: nextPlanId, planName: plan.name, maxUsers: plan.maxUsers, monthlyPriceGnf: plan.monthlyPriceGnf },
      effectiveAt: now, periodEnd: current.endsAt, activeUsers: used, reason: input.reason, billingMode: "NO_RETROACTIVE_BILLING",
    }, session);
  });
  response.json({ success: true, data: null });
}));
async function issueSubscription(request: Request, value: string, input: z.infer<typeof issueSchema>) {
  await mongoose.connection.transaction(async session => {
    const tenant = await TenantModel.findOne({ _id: value, status: "ACTIVE" }).session(session).exec();
    const plan = await SaasPlanModel.findOne({ _id: input.planId, active: true }).session(session).exec();
    if (!tenant || !plan) throw notFound();
    requireCommercialTenant(tenant);
    if (tenant.saasLicense?.kind === "VIP") throw conflict("Cette entreprise bénéficie d'un accès VIP gratuit ; aucun abonnement ne doit être facturé.");
    if (await SaasBillingModel.exists({ tenantId: value, open: true }).session(session)) throw conflict("Un appel de paiement est déjà en cours pour cette entreprise.");
    if (!paidTerm(tenant.saasLicense, input.planId, input.months) ||
      (tenant.saasLicense?.kind === "PAID" && new Date(tenant.saasLicense.endsAt) > new Date() && tenant.saasLicense.maxUsers !== plan.maxUsers)) {
      throw conflict("Un changement d'offre ou de capacité sera possible à la fin de la période payée.");
    }
    if (await activeUsers(value, session) > plan.maxUsers) throw conflict("Cette offre ne couvre pas les comptes actifs de l'entreprise.");
    const invoiceId = new Types.ObjectId();
    const policy = await getCommercialPolicy(session);
    const { billing: issuer } = await getPlatformSettings(session);
    const firstEligible = await firstSubscription(value, tenant.saasLicense, session);
    const amounts = calculateSubscription(plan.monthlyPriceGnf, input.months, policy, firstEligible, input.discountGnf, input.discountReason);
    if (!amounts) throw conflict("Le cumul des rabais doit laisser un montant HT positif et le rabais manuel doit être justifié.");
    if (input.expectedTotalGnf !== undefined && input.expectedTotalGnf !== amounts.amountGnf) throw conflict("Le tarif a changé. Actualisez la page avant de souscrire.");
    // Serialize invoice issuance with a concurrent owner adjustment, payment
    // confirmation or seat change. A stale old-plan invoice must not be opened.
    tenant.saasRevision = (tenant.saasRevision ?? 0) + 1;
    await tenant.save({ session });
    await SaasBillingModel.create([{ _id: invoiceId, tenantId: value, reference: `RH-${invoiceId.toString().toUpperCase()}`,
      planId: input.planId, planName: plan.name, monthlyPriceGnf: plan.monthlyPriceGnf, maxUsers: plan.maxUsers, months: input.months,
      receiptClientName: (tenant.legalName || tenant.name).slice(0, 180), receiptClientTaxId: tenant.taxIdentifier, receiptClientRegistration: tenant.registrationNumber,
      receiptClientAddress: tenant.address, receiptIssuer: issuer.issuer,
      receiptIssuerTaxId: issuer.taxId, receiptIssuerAddress: issuer.address,
      ...amounts, status: "PENDING", open: true, revision: 0 }], { session });
    await audit(request, "BILLING_ISSUED", String(invoiceId), value, { ...amounts, planName: plan.name, months: input.months }, session);
  });
}
platform.post("/clients/:id/invoices", handle(async (request, response) => {
  await issueSubscription(request, clientId(request), issueSchema.parse(request.body));
  response.status(201).json({ success: true, data: null });
}));
platform.post("/invoices/:id/declare", handle(async (request, response) => {
  await declarePayment(request, true);
  response.json({ success: true, data: null });
}));
platform.post("/invoices/:id/confirm", handle(async (request, response) => {
  const invoiceId = id.parse(request.params.id);
  const input = paymentConfirmationSchema.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const row = await SaasBillingModel.findById(invoiceId).session(session).exec();
    if (!row || !mayManageClient(String(row.tenantId))) throw notFound();
    if (row.status !== "DECLARED" || row.revision !== input.revision || !row.paymentMethod || !row.paymentProvider) {
      throw conflict("La déclaration a changé ou n'est pas prête à être confirmée.");
    }
    // A phone number is never proof of payment or a transaction identifier.
    // The operator records the actual reference and date observed in the provider's ledger.
    const reference = row.paymentPayerPhone ? input.reference : row.paymentReference;
    const paymentDate = row.paymentPayerPhone ? input.paymentDate : row.paymentDate;
    if (!reference || !paymentDate) throw conflict("Renseignez la référence réelle et la date du règlement vérifié.");
    if (row.paymentPayerPhone && normalizeGuineanMobile(reference) === row.paymentPayerPhone)
      throw conflict("La référence de transaction doit être distincte du numéro payeur.");
    const tenant = await TenantModel.findOne({ _id: row.tenantId, status: "ACTIVE" }).session(session).exec();
    if (!tenant) throw notFound();
    requireCommercialTenant(tenant);
    if (tenant.saasLicense?.kind === "VIP") throw conflict("Une licence VIP gratuite ne peut pas être renouvelée par un paiement.");
    const now = new Date();
    const term = paidTerm(tenant.saasLicense, row.planId, row.months, now);
    if (!term || (tenant.saasLicense?.kind === "PAID" && new Date(tenant.saasLicense.endsAt) > now && tenant.saasLicense.maxUsers !== row.maxUsers)) {
      throw conflict("L'offre actuelle doit expirer avant de changer d'offre ou de capacité.");
    }
    if (await activeUsers(String(row.tenantId), session) > row.maxUsers) throw conflict("La licence ne couvre pas les comptes actifs ; choisissez une capacité suffisante.");
    const key = paymentKey(row.paymentMethod, row.paymentProvider, reference);
    await reserveSaasPaymentReference(key, "SUBSCRIPTION", row._id, session);
    row.licenseBeforePayment = snapshotLicense(tenant.saasLicense);
    tenant.saasLicense = { kind: "PAID", planId: row.planId, planName: row.planName, maxUsers: row.maxUsers,
      startsAt: tenant.saasLicense?.kind === "PAID" && new Date(tenant.saasLicense.endsAt) > now ? tenant.saasLicense.startsAt : term.startsAt,
      endsAt: term.endsAt, graceDays: 7, suspended: tenant.saasLicense?.suspended ?? false };
    tenant.saasRevision = (tenant.saasRevision ?? 0) + 1;
    await tenant.save({ session });
    row.status = "PAID"; row.open = false; row.paidAt = now; row.paymentKey = key;
    row.paymentReference = reference; row.paymentDate = paymentDate;
    row.receiptClientName ??= (tenant.legalName || tenant.name).slice(0, 180);
    row.receiptIssuer ??= receiptIssuerName();
    row.periodStart = term.startsAt; row.periodEnd = term.endsAt; row.revision += 1;
    await row.save({ session });
    await audit(request, "PAYMENT_CONFIRMED", invoiceId, String(row.tenantId), { amountGnf: row.amountGnf, periodEnd: term.endsAt,
      reference: row.reference, planName: row.planName, months: row.months, previous: row.licenseBeforePayment, next: snapshotLicense(tenant.saasLicense) }, session);
  });
  response.json({ success: true, data: null });
}));
// A confirmed test is voided, never hard-deleted or treated as a refund.
platform.post("/invoices/:id/void-test", requireOwner, handle(async (request, response) => {
  const invoiceId = id.parse(request.params.id);
  const input = voidTestPaymentSchema.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const row = await SaasBillingModel.findById(invoiceId).session(session).exec();
    if (!row || !mayManageClient(String(row.tenantId))) throw notFound();
    if (row.status !== "PAID" || row.open || row.archivedAt || row.revision !== input.revision) throw conflict("Ce paiement n'est plus confirmé ou a déjà changé.");
    const value = String(row.tenantId);
    const tenant = await TenantModel.findById(value).session(session).exec();
    if (!tenant) throw notFound();
    requireCommercialTenant(tenant);
    if (await SaasBillingModel.exists({ tenantId: row.tenantId, open: true }).session(session)) {
      throw conflict("Traitez d'abord l'appel de paiement ouvert de cette entreprise.");
    }
    const newest = await SaasBillingModel.findOne({ tenantId: row.tenantId, status: "PAID" }).sort({ paidAt: -1, _id: -1 }).session(session).exec();
    if (!newest || String(newest._id) !== String(row._id)) throw conflict("Un paiement confirmé plus récent existe. Annulez d'abord les paiements de test plus récents, sans toucher aux règlements réels.");
    const previous = row.licenseBeforePayment === undefined ? await SaasBillingModel.findOne({ tenantId: row.tenantId, status: "PAID", _id: { $ne: row._id } })
      .sort({ paidAt: -1, _id: -1 }).session(session).exec() : null;
    const rollback = rollbackTestPayment(tenant.saasLicense, row, previous);
    if (!rollback) throw conflict("La licence a été modifiée depuis ce règlement ou sa période ne peut pas être restaurée sûrement. Aucune donnée n'a été changée.");
    if (rollback.mode !== "UNCHANGED" && rollback.license && !licenseBlocksAccess(rollback.license) &&
        await activeUsers(value, session) > rollback.license.maxUsers) throw conflict("La licence précédente ne couvre pas les comptes actuellement actifs. Réduisez les comptes actifs avant cette annulation.");
    const before = snapshotLicense(tenant.saasLicense);
    if (rollback.mode !== "UNCHANGED") tenant.saasLicense = rollback.license;
    tenant.saasRevision = (tenant.saasRevision ?? 0) + 1;
    await tenant.save({ session });
    row.status = "CANCELLED"; row.open = false; row.note = input.reason; row.cancelledAt = new Date();
    row.cancelledBy = new Types.ObjectId(auth(request).userId); row.revision += 1;
    // Keep the reference, period and payment key to prevent reuse of a
    // previously confirmed provider transaction.
    await row.save({ session });
    await audit(request, "PAYMENT_TEST_VOIDED", invoiceId, value, { reason: input.reason, reference: row.reference,
      amountGnf: row.amountGnf, noRealPayment: true, rollbackMode: rollback.mode, before, after: snapshotLicense(tenant.saasLicense) }, session);
  });
  response.json({ success: true, data: null });
}));
for (const operation of ["archive", "restore"] as const) {
  platform.post(`/invoices/:id/${operation}`, requireOwner, handle(async (request, response) => {
    const invoiceId = id.parse(request.params.id);
    const input = reasonSchema.parse(request.body);
    await mongoose.connection.transaction(async session => {
      const row = await SaasBillingModel.findById(invoiceId).session(session).exec();
      if (!row || !mayManageClient(String(row.tenantId))) throw notFound();
      if (row.status !== "CANCELLED" || row.open || row.revision !== input.revision || Boolean(row.archivedAt) !== (operation === "restore")) {
        throw conflict("Seul un appel annulé peut être retiré de la liste ou restauré. Actualisez la fiche.");
      }
      row.archivedAt = operation === "archive" ? new Date() : undefined;
      row.archivedBy = operation === "archive" ? new Types.ObjectId(auth(request).userId) : undefined;
      row.revision += 1;
      await row.save({ session });
      await audit(request, operation === "archive" ? "BILLING_ARCHIVED" : "BILLING_RESTORED", invoiceId, String(row.tenantId),
        { reason: input.reason, reference: row.reference, amountGnf: row.amountGnf }, session);
    });
    response.json({ success: true, data: null });
  }));
}
for (const action of ["reject", "cancel"] as const) {
  platform.post(`/invoices/:id/${action}`, handle(async (request, response) => {
    const invoiceId = id.parse(request.params.id);
    const input = reasonSchema.parse(request.body);
    await mongoose.connection.transaction(async session => {
      const row = await SaasBillingModel.findById(invoiceId).session(session).exec();
      if (!row || !mayManageClient(String(row.tenantId))) throw notFound();
      if (row.revision !== input.revision || !row.open || (action === "reject" && row.status !== "DECLARED")) throw conflict("L'appel de paiement a changé.");
      row.status = action === "reject" ? "PENDING" : "CANCELLED"; row.open = action === "reject";
      row.note = input.reason; row.revision += 1;
      if (action === "cancel") { row.cancelledAt = new Date(); row.cancelledBy = new Types.ObjectId(auth(request).userId); }
      if (action === "reject") {
        row.paymentMethod = undefined; row.paymentProvider = undefined; row.paymentReference = undefined;
        row.paymentDate = undefined; row.declaredAt = undefined; row.paymentPayerPhone = undefined;
      }
      await row.save({ session });
      await audit(request, action === "reject" ? "PAYMENT_REJECTED" : "BILLING_CANCELLED", invoiceId, String(row.tenantId), { reason: input.reason }, session);
    });
    response.json({ success: true, data: null });
  }));
}
