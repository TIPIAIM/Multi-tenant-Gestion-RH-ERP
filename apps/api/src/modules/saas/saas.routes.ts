import { Router, type Request, type RequestHandler } from "express";
import mongoose, { Types, type ClientSession } from "mongoose";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { UserModel } from "../users/user.model.js";
import { SaasBillingModel, SaasEventModel, SaasPlanModel, type Billing } from "./saas.models.js";
import { isSaasOperator, licenseBlocksAccess, licenseStatus, mayManageClient, operatorAccounts, paidTerm, paymentKey, trialLicense, type LicenseStatus, type SaasLicense } from "./saas-policy.js";

const id = z.string().regex(/^[a-f\d]{24}$/i);
const price = z.number().int().min(1).max(1_000_000_000);
const seats = z.number().int().min(1).max(50_000);
const planSchema = z.object({ name: z.string().trim().min(2).max(80), description: z.string().trim().max(300).default(""),
  monthlyPriceGnf: price, maxUsers: seats, active: z.boolean().default(true) }).strict();
const declaration = z.object({ revision: z.number().int().min(0),
  method: z.enum(["MOBILE_MONEY", "BANK_TRANSFER", "CASH", "CHEQUE", "OTHER"]),
  provider: z.string().trim().min(2).max(80), reference: z.string().trim().min(3).max(120),
  amountGnf: z.number().int().min(1).max(12_000_000_000),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && date.getTime() <= Date.now();
  }, "Date de paiement invalide.").transform(value => new Date(`${value}T00:00:00.000Z`)),
}).strict();
const revisionSchema = z.object({ revision: z.number().int().min(0) }).strict();
const reasonSchema = revisionSchema.extend({ reason: z.string().trim().min(3).max(250) }).strict();
const issueSchema = z.object({ planId: id, months: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]) }).strict();
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("trial"), days: z.number().int().min(1).max(90), maxUsers: seats }).strict(),
  z.object({ action: z.enum(["suspend", "resume"]), reason: z.string().trim().min(3).max(250) }).strict(),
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
  return { status: licenseStatus(license), blocked: licenseBlocksAccess(license), planName: license?.planName ?? "Accès historique",
    maxUsers: license?.maxUsers ?? null, startsAt: license?.startsAt ?? null, endsAt: license?.endsAt ?? null,
    graceEndsAt: license ? new Date(new Date(license.endsAt).getTime() + license.graceDays * 86_400_000) : null };
}
async function activeUsers(value: string, session?: ClientSession) {
  return UserModel.countDocuments({ tenantId: value, isActive: true }).session(session ?? null).exec();
}
async function audit(request: Request, action: string, targetId: string, client: string | undefined, details: Record<string, unknown>, session: ClientSession) {
  await SaasEventModel.create([{ tenantId: client, actorUserId: auth(request).userId, action, targetId, details }], { session });
}
function invoiceView(invoice: Billing & { _id: unknown }) {
  const { _id, reference, planName, months, amountGnf, maxUsers, status, revision, createdAt,
    paymentMethod, paymentProvider, paymentReference, paymentDate, paidAt, periodStart, periodEnd, note } = invoice;
  return { id: String(_id), reference, planName, months, amountGnf, maxUsers, status, revision, createdAt,
    paymentMethod, paymentProvider, paymentReference, paymentDate, paidAt, periodStart, periodEnd, note };
}
async function invoicesFor(value: string) {
  const rows = await SaasBillingModel.find({ tenantId: value }).sort({ createdAt: -1 }).limit(100).lean().exec();
  return rows.map(row => invoiceView(row));
}
function planView(plan: { _id: unknown; name: string; description: string; monthlyPriceGnf: number; maxUsers: number; active: boolean }) {
  return { id: String(plan._id), name: plan.name, description: plan.description, monthlyPriceGnf: plan.monthlyPriceGnf,
    maxUsers: plan.maxUsers, active: plan.active };
}

export const saasRouter = Router();
saasRouter.use(requireAuth, tenantContextMiddleware);
saasRouter.get("/me", handle(async (request, response) => {
  const admin = auth(request).role === "TENANT_ADMIN";
  const operator = isSaasOperator(auth(request));
  response.json({ success: true, data: { operator, owner: operator && request.tenant!.saasInternal === true, admin,
    tenant: { id: tenantId(request), name: request.tenant!.name },
    license: licenseView(request.tenant!.saasLicense),
    activeUsers: admin ? await activeUsers(tenantId(request)) : null,
    supportContact: (process.env.SAAS_SUPPORT_CONTACT ?? "").trim().slice(0, 200),
    paymentInstructions: admin ? (process.env.SAAS_PAYMENT_INSTRUCTIONS ?? "").trim().slice(0, 1200) : "" } });
}));
saasRouter.get("/invoices", requireAdmin, handle(async (request, response) => {
  response.json({ success: true, data: await invoicesFor(tenantId(request)) });
}));

async function declarePayment(request: Request, platform: boolean) {
  const invoiceId = id.parse(request.params.id);
  const input = declaration.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const row = await SaasBillingModel.findOne({ _id: invoiceId, ...(platform ? {} : { tenantId: tenantId(request) }) }).session(session).exec();
    if (!row) throw notFound();
    if (platform && !mayManageClient(String(row.tenantId))) throw forbid();
    if (row.status !== "PENDING" || row.revision !== input.revision) throw conflict("L'appel de paiement a déjà changé ; actualisez la page.");
    if (row.amountGnf !== input.amountGnf) throw conflict("Le montant doit correspondre exactement au montant de l'appel de paiement.");
    row.status = "DECLARED";
    row.paymentMethod = input.method; row.paymentProvider = input.provider; row.paymentReference = input.reference;
    row.paymentDate = input.paymentDate; row.declaredAt = new Date(); row.note = undefined;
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
platform.get("/overview", handle(async (_request, response) => {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const protectedTenants = [...new Set(operatorAccounts().map(account => account.split(":")[0]!))].map(value => new Types.ObjectId(value));
  const [licenses, billing] = await Promise.all([
    TenantModel.aggregate<{ _id: LicenseStatus; count: number }>([
      { $match: { _id: { $nin: protectedTenants }, saasInternal: { $ne: true } } },
      { $group: { _id: { $switch: { branches: [
        { case: { $eq: [{ $ifNull: ["$saasLicense", null] }, null] }, then: "LEGACY" },
        { case: { $eq: ["$saasLicense.suspended", true] }, then: "SUSPENDED" },
        { case: { $gt: ["$saasLicense.endsAt", now] }, then: { $cond: [{ $eq: ["$saasLicense.kind", "TRIAL"] }, "TRIAL", "ACTIVE"] } },
        { case: { $gt: [{ $add: ["$saasLicense.endsAt", { $multiply: [{ $ifNull: ["$saasLicense.graceDays", 0] }, 86_400_000] }] }, now] }, then: "GRACE" },
      ], default: "EXPIRED" } }, count: { $sum: 1 } } },
    ]).exec(),
    SaasBillingModel.aggregate<{ _id: Billing["status"]; count: number; amount: number }>([
      { $match: { tenantId: { $nin: protectedTenants }, $or: [
        { open: true, status: { $in: ["PENDING", "DECLARED"] } },
        { status: "PAID", paidAt: { $gte: monthStart, $lt: nextMonth } },
      ] } },
      { $group: { _id: "$status", count: { $sum: 1 }, amount: { $sum: "$amountGnf" } } },
    ]).exec(),
  ]);
  const counts: Record<LicenseStatus, number> = { LEGACY: 0, TRIAL: 0, ACTIVE: 0, GRACE: 0, EXPIRED: 0, SUSPENDED: 0 };
  for (const row of licenses) counts[row._id] = row.count;
  const pending = billing.find(row => row._id === "PENDING");
  const declared = billing.find(row => row._id === "DECLARED");
  const paid = billing.find(row => row._id === "PAID");
  response.json({ success: true, data: { counts, total: licenses.reduce((total, row) => total + row.count, 0),
    openAmountGnf: (pending?.amount ?? 0) + (declared?.amount ?? 0), declaredCount: declared?.count ?? 0,
    confirmedMonthGnf: paid?.amount ?? 0, monthStart } });
}));
platform.get("/plans", handle(async (_request, response) => {
  const rows = await SaasPlanModel.find().sort({ active: -1, monthlyPriceGnf: 1 }).limit(100).lean().exec();
  response.json({ success: true, data: rows.map(planView) });
}));
platform.post("/plans", handle(async (request, response) => {
  const input = planSchema.parse(request.body);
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
  const input = planSchema.partial().parse(request.body);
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
  const query = z.object({ q: z.string().trim().max(80).optional(), page: z.coerce.number().int().min(1).max(1000).default(1) }).parse(request.query);
  const escaped = query.q?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter = escaped ? { $or: [{ name: { $regex: escaped, $options: "i" } }, { slug: { $regex: escaped, $options: "i" } }] } : {};
  const [clients, total] = await Promise.all([
    TenantModel.find(filter).select("name legalName slug status contactEmail contactPhone saasLicense saasInternal").sort({ name: 1, _id: 1 }).skip((query.page - 1) * 25).limit(25).lean().exec(),
    TenantModel.countDocuments(filter).exec(),
  ]);
  const totals = await UserModel.aggregate<{ _id: Types.ObjectId; count: number }>([
    { $match: { tenantId: { $in: clients.map(client => client._id) }, isActive: true } },
    { $group: { _id: "$tenantId", count: { $sum: 1 } } },
  ]).exec();
  const counts = new Map(totals.map(row => [String(row._id), row.count]));
  response.json({ success: true, data: { total, page: query.page, limit: 25, items: clients.map(client => ({
    id: String(client._id), name: client.name, legalName: client.legalName, slug: client.slug, status: client.status,
    contactEmail: client.contactEmail, contactPhone: client.contactPhone, manageable: !client.saasInternal && mayManageClient(String(client._id)),
    license: licenseView(client.saasLicense), activeUsers: counts.get(String(client._id)) ?? 0,
  })) } });
}));
platform.get("/clients/:id", handle(async (request, response) => {
  const value = clientId(request);
  const client = await TenantModel.findById(value).select("name status saasLicense saasInternal").exec();
  if (!client) throw notFound();
  requireCommercialTenant(client);
  const history = await SaasEventModel.find({ tenantId: value }).sort({ createdAt: -1 }).limit(50).lean().exec();
  response.json({ success: true, data: { id: value, name: client.name, status: client.status, license: licenseView(client.saasLicense),
    activeUsers: await activeUsers(value), invoices: await invoicesFor(value),
    events: history.map(row => ({ id: String(row._id), action: row.action, createdAt: row.createdAt, details: row.details })) } });
}));
platform.post("/clients/:id/license", handle(async (request, response) => {
  const value = clientId(request);
  const input = actionSchema.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const tenant = await TenantModel.findById(value).session(session).exec();
    if (!tenant) throw notFound();
    requireCommercialTenant(tenant);
    if (input.action === "trial") {
      if (tenant.saasLicense) throw conflict("Une licence existe déjà ; aucun nouvel essai ne peut être accordé.");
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
platform.post("/clients/:id/invoices", handle(async (request, response) => {
  const value = clientId(request);
  const input = issueSchema.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const tenant = await TenantModel.findOne({ _id: value, status: "ACTIVE" }).session(session).exec();
    const plan = await SaasPlanModel.findOne({ _id: input.planId, active: true }).session(session).exec();
    if (!tenant || !plan) throw notFound();
    requireCommercialTenant(tenant);
    if (await SaasBillingModel.exists({ tenantId: value, open: true }).session(session)) throw conflict("Un appel de paiement est déjà en cours pour cette entreprise.");
    if (!paidTerm(tenant.saasLicense, input.planId, input.months) ||
      (tenant.saasLicense?.kind === "PAID" && new Date(tenant.saasLicense.endsAt) > new Date() && tenant.saasLicense.maxUsers !== plan.maxUsers)) {
      throw conflict("Un changement d'offre ou de capacité sera possible à la fin de la période payée.");
    }
    if (await activeUsers(value, session) > plan.maxUsers) throw conflict("Cette offre ne couvre pas les comptes actifs de l'entreprise.");
    const invoiceId = new Types.ObjectId();
    const amountGnf = plan.monthlyPriceGnf * input.months;
    await SaasBillingModel.create([{ _id: invoiceId, tenantId: value, reference: `RH-${invoiceId.toString().toUpperCase()}`,
      planId: input.planId, planName: plan.name, monthlyPriceGnf: plan.monthlyPriceGnf, maxUsers: plan.maxUsers, months: input.months,
      amountGnf, status: "PENDING", open: true, revision: 0 }], { session });
    await audit(request, "BILLING_ISSUED", String(invoiceId), value, { amountGnf, planName: plan.name, months: input.months }, session);
  });
  response.status(201).json({ success: true, data: null });
}));
platform.post("/invoices/:id/declare", handle(async (request, response) => {
  await declarePayment(request, true);
  response.json({ success: true, data: null });
}));
platform.post("/invoices/:id/confirm", handle(async (request, response) => {
  const invoiceId = id.parse(request.params.id);
  const input = revisionSchema.parse(request.body);
  await mongoose.connection.transaction(async session => {
    const row = await SaasBillingModel.findById(invoiceId).session(session).exec();
    if (!row || !mayManageClient(String(row.tenantId))) throw notFound();
    if (row.status !== "DECLARED" || row.revision !== input.revision || !row.paymentMethod || !row.paymentProvider || !row.paymentReference) {
      throw conflict("La déclaration a changé ou n'est pas prête à être confirmée.");
    }
    const tenant = await TenantModel.findOne({ _id: row.tenantId, status: "ACTIVE" }).session(session).exec();
    if (!tenant) throw notFound();
    requireCommercialTenant(tenant);
    const now = new Date();
    const term = paidTerm(tenant.saasLicense, row.planId, row.months, now);
    if (!term || (tenant.saasLicense?.kind === "PAID" && new Date(tenant.saasLicense.endsAt) > now && tenant.saasLicense.maxUsers !== row.maxUsers)) {
      throw conflict("L'offre actuelle doit expirer avant de changer d'offre ou de capacité.");
    }
    if (await activeUsers(String(row.tenantId), session) > row.maxUsers) throw conflict("La licence ne couvre pas les comptes actifs ; choisissez une capacité suffisante.");
    const key = paymentKey(row.paymentMethod, row.paymentProvider, row.paymentReference);
    if (await SaasBillingModel.exists({ paymentKey: key }).session(session)) throw conflict("Cette référence de paiement a déjà été confirmée.");
    tenant.saasLicense = { kind: "PAID", planId: row.planId, planName: row.planName, maxUsers: row.maxUsers,
      startsAt: tenant.saasLicense?.kind === "PAID" && new Date(tenant.saasLicense.endsAt) > now ? tenant.saasLicense.startsAt : term.startsAt,
      endsAt: term.endsAt, graceDays: 7, suspended: tenant.saasLicense?.suspended ?? false };
    tenant.saasRevision = (tenant.saasRevision ?? 0) + 1;
    await tenant.save({ session });
    row.status = "PAID"; row.open = false; row.paidAt = now; row.paymentKey = key;
    row.periodStart = term.startsAt; row.periodEnd = term.endsAt; row.revision += 1;
    await row.save({ session });
    await audit(request, "PAYMENT_CONFIRMED", invoiceId, String(row.tenantId), { amountGnf: row.amountGnf, periodEnd: term.endsAt }, session);
  });
  response.json({ success: true, data: null });
}));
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
      if (action === "reject") {
        row.paymentMethod = undefined; row.paymentProvider = undefined; row.paymentReference = undefined;
        row.paymentDate = undefined; row.declaredAt = undefined;
      }
      await row.save({ session });
      await audit(request, action === "reject" ? "PAYMENT_REJECTED" : "BILLING_CANCELLED", invoiceId, String(row.tenantId), { reason: input.reason }, session);
    });
    response.json({ success: true, data: null });
  }));
}
