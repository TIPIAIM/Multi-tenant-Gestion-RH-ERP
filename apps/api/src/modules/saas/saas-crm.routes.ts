import { Router, type Request, type RequestHandler } from "express";
import mongoose, { Types, type ClientSession, type QueryFilter } from "mongoose";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { UserModel } from "../users/user.model.js";
import { SaasAlertReceiptModel } from "./saas-alerts.models.js";
import { assignmentAllowed, assignmentSchema, incomingFields, MAX_SUPPORT_FILES_PER_TICKET, MAX_SUPPORT_FILE_SIZE, messageFields, supportReadSchema, ticketUnread, unreadExpression } from "./saas-support.policy.js";
import { saveSupportFiles, withSupportPayload } from "./saas-support.io.js";
import { withStorageAdmission } from "./saas-storage-admission.js";
import { databaseFileDemand } from "./saas-storage-admission.policy.js";
import type { Tenant } from "../tenants/tenant.types.js";
import { SaasBillingModel } from "./saas.models.js";
import { isSaasOperator, licenseStatus, isAwaitingSubscription, mayManageClient, operatorAccounts } from "./saas-policy.js";
import { DAY_MS, RENEWAL_WINDOW_DAYS } from "./saas-commercial.js";
import { SaasRelationshipModel, SaasRelationshipActivityModel, SaasSupportTicketModel, SaasSupportMessageModel, SaasSupportAttachmentModel, type Relationship, type RelationshipActivity, type SupportTicket } from "./saas-crm.models.js";
import { canRateTicket, createActivitySchema, createRelationshipSchema, createTicketSchema, crmId, followUpFilter, linkRelationshipSchema, literalSearch, pageSchema, rateTicketSchema, relationshipTransition, relationshipsQuerySchema, replyTicketSchema, ticketReplyStatus, ticketStatusAllowed, ticketsQuerySchema, updateRelationshipSchema, updateTicketSchema } from "./saas-crm.policy.js";

const limit = 25;
const missing = () => new AppError("Élément introuvable.", 404, "SAAS_CRM_NOT_FOUND");
const conflict = (message = "Cet élément a été modifié. Actualisez la page avant de réessayer.") => new AppError(message, 409, "SAAS_CRM_CONFLICT");
const denied = () => new AppError("Accès au service non autorisé.", 403, "SAAS_CRM_FORBIDDEN");
const handle = (fn: RequestHandler): RequestHandler => async (request, response, next) => {
  response.setHeader("Cache-Control", "private, no-store");
  try { await fn(request, response, next); } catch (error) {
    next((error as { code?: number })?.code === 11000 ? conflict("Cette entreprise est déjà associée à un dossier commercial.") : error);
  }
};
const oid = (value: string) => new Types.ObjectId(value);
const actor = (req: Request) => oid(req.auth!.userId);
const paramId = (req: Request) => oid(crmId.parse(req.params.id));
async function excludedTenants() {
  const internal = await TenantModel.distinct("_id", { saasInternal: true }).exec();
  return [...new Set([...internal.map(String), ...operatorAccounts().map(a => a.split(":")[0]!)])].map(oid);
}
async function ownerScope() { return { tenantId: { $nin: await excludedTenants() } }; }
function supportClient(req: Request) {
  const tenant = req.tenant;
  if (!tenant || req.auth?.role !== "TENANT_ADMIN" || !operatorAccounts().length || tenant.saasInternal ||
      !mayManageClient(String(tenant._id)) || String(tenant._id) !== req.auth.tenantId) throw denied();
  return oid(String(tenant._id));
}
async function ticketScope(req: Request, owner: boolean) { return owner ? ownerScope() : { tenantId: supportClient(req) }; }
async function commercialTenant(value: Types.ObjectId, session?: ClientSession) {
  if (!mayManageClient(String(value))) throw missing();
  const tenant = await TenantModel.findOne({ _id: value, status: "ACTIVE", saasInternal: { $ne: true } }).session(session ?? null).exec();
  if (!tenant || tenant.saasInternal) throw missing();
  return tenant;
}
function relationshipView(row: Relationship & { _id: unknown }, tenant?: Pick<Tenant, "name" | "status" | "saasLicense">) {
  return { id: String(row._id), companyName: row.companyName, contactName: row.contactName ?? "", email: row.email ?? "", phone: row.phone ?? "",
    source: row.source, stage: row.stage, tenantId: row.tenantId ? String(row.tenantId) : null, relation: row.relation,
    relationReason: row.relationReason ?? "", lostReason: row.lostReason ?? "", nextFollowUpAt: row.nextFollowUpAt ?? null,
    lastActivityAt: row.lastActivityAt, createdAt: row.createdAt, updatedAt: row.updatedAt, revision: row.revision,
    linkedTenant: tenant ? { name: tenant.name, status: tenant.status, licenseStatus: licenseStatus(tenant.saasLicense),
      awaitingSubscription: isAwaitingSubscription(tenant.saasLicense), planName: tenant.saasLicense?.planName ?? null,
      endsAt: tenant.saasLicense?.endsAt ?? null } : null };
}
function ticketView(row: SupportTicket & { _id: unknown }, owner: boolean) {
  return { id: String(row._id), tenantId: String(row.tenantId), companyName: row.companyName, reference: row.reference, subject: row.subject,
    category: row.category, priority: row.priority, status: row.status, revision: row.revision, lastMessageAt: row.lastMessageAt,
    createdAt: row.createdAt, resolvedAt: row.resolvedAt ?? null, rating: row.rating ?? null, feedback: row.feedback ?? "", ratedAt: row.ratedAt ?? null,
    unread: ticketUnread(row, owner), assigned: Boolean(row.assigneeKey), firstReplyAt: row.firstReplyAt ?? null, attachmentCount: row.attachmentCount ?? 0,
    ...(owner ? { assigneeKey: row.assigneeKey ?? null, assigneeName: row.assigneeName ?? null, assignedAt: row.assignedAt ?? null } : {}) };
}
async function activity(req: Request, relationshipId: Types.ObjectId, kind: RelationshipActivity["kind"], description: string, session: ClientSession) {
  await SaasRelationshipActivityModel.create([{ relationshipId, kind, description, actorId: actor(req) }], { session });
}
function searchFilter(q: string, fields: string[]) {
  return q ? { $or: fields.map(field => ({ [field]: { $regex: literalSearch(q), $options: "i" } })) } : {};
}

export const crmOperatorRouter = Router();
crmOperatorRouter.use((req, _res, next) => isSaasOperator(req.auth) ? next() : next(denied()));
crmOperatorRouter.get("/overview", handle(async (_req, res) => {
  const now = new Date(), excluded = await excludedTenants(), scope = { tenantId: { $nin: excluded } };
  const [stages, due, upcoming, tickets, paid, renewals, linkedPaying] = await Promise.all([
    SaasRelationshipModel.aggregate<{ _id: Relationship["stage"]; count: number; risk: number; nonRenewal: number }>([
      { $match: scope }, { $group: { _id: "$stage", count: { $sum: 1 }, risk: { $sum: { $cond: [{ $eq: ["$relation", "AT_RISK"] }, 1, 0] } },
        nonRenewal: { $sum: { $cond: [{ $eq: ["$relation", "NON_RENEWAL"] }, 1, 0] } } } },
    ]).exec(),
    SaasRelationshipModel.countDocuments({ ...scope, ...followUpFilter("DUE", now) }).exec(),
    SaasRelationshipModel.countDocuments({ ...scope, ...followUpFilter("UPCOMING", now) }).exec(),
    SaasSupportTicketModel.aggregate<{ _id: SupportTicket["status"]; count: number; rated: number; ratingSum: number }>([
      { $match: scope }, { $group: { _id: "$status", count: { $sum: 1 }, rated: { $sum: { $cond: [{ $isNumber: "$rating" }, 1, 0] } }, ratingSum: { $sum: { $ifNull: ["$rating", 0] } } } },
    ]).exec(),
    SaasBillingModel.aggregate<{ count: number; repeat: number }>([
      { $match: { ...scope, status: "PAID", paidAt: { $lte: now } } }, { $group: { _id: "$tenantId", payments: { $sum: 1 } } },
      { $group: { _id: null, count: { $sum: 1 }, repeat: { $sum: { $cond: [{ $gt: ["$payments", 1] }, 1, 0] } } } },
    ]).exec(),
    TenantModel.countDocuments({ _id: { $nin: excluded }, status: "ACTIVE", saasInternal: { $ne: true }, "saasLicense.kind": "PAID", "saasLicense.suspended": { $ne: true },
      "saasLicense.endsAt": { $gt: now, $lte: new Date(now.getTime() + RENEWAL_WINDOW_DAYS * DAY_MS) } }).exec(),
    SaasRelationshipModel.aggregate<{ count: number }>([
      { $match: { ...scope, stage: "LINKED" } },
      { $lookup: { from: TenantModel.collection.name, localField: "tenantId", foreignField: "_id", as: "tenant" } },
      { $unwind: "$tenant" },
      { $match: { "tenant.status": "ACTIVE", "tenant.saasInternal": { $ne: true }, "tenant.saasLicense.kind": "PAID", "tenant.saasLicense.suspended": { $ne: true }, "tenant.saasLicense.endsAt": { $gt: now } } },
      { $count: "count" },
    ]).exec(),
  ]);
  const rated = tickets.reduce((sum, row) => sum + row.rated, 0);
  res.json({ success: true, data: { stages: Object.fromEntries(stages.map(row => [row._id, row.count])), due, upcoming,
    atRisk: stages.reduce((sum, row) => sum + row.risk, 0), nonRenewal: stages.reduce((sum, row) => sum + row.nonRenewal, 0), linkedPaying: linkedPaying[0]?.count ?? 0,
    openTickets: tickets.filter(row => row._id !== "RESOLVED").reduce((sum, row) => sum + row.count, 0), resolvedTickets: tickets.find(row => row._id === "RESOLVED")?.count ?? 0,
    rated, satisfaction: rated ? Math.round(tickets.reduce((sum, row) => sum + row.ratingSum, 0) / rated * 10) / 10 : null,
    historicalPaying: paid[0]?.count ?? 0, repeatPaying: paid[0]?.repeat ?? 0, renewals } });
}));
crmOperatorRouter.get("/tenant-options", handle(async (req, res) => {
  const { q } = z.object({ q: z.string().trim().max(80).default("") }).strict().parse(req.query);
  const excluded = await excludedTenants();
  const tenants = await TenantModel.find({ _id: { $nin: excluded }, status: "ACTIVE", saasInternal: { $ne: true }, ...searchFilter(q, ["name", "legalName", "slug"]) })
    .select("name slug contactEmail contactPhone saasLicense").sort({ name: 1, _id: 1 }).limit(25).lean().exec();
  const linked = await SaasRelationshipModel.find({ tenantId: { $in: tenants.map(row => row._id) } }).select("tenantId").lean().exec();
  const existing = new Set(linked.map(row => String(row.tenantId)));
  res.json({ success: true, data: tenants.map(row => ({ id: String(row._id), name: row.name, slug: row.slug, contactEmail: row.contactEmail ?? "", contactPhone: row.contactPhone ?? "",
    status: licenseStatus(row.saasLicense), awaitingSubscription: isAwaitingSubscription(row.saasLicense), linked: existing.has(String(row._id)) })) });
}));
crmOperatorRouter.get("/relationships", handle(async (req, res) => {
  const input = relationshipsQuerySchema.parse(req.query); const scope = await ownerScope();
  const filter = { ...scope, ...searchFilter(input.q, ["companyName", "contactName", "email", "phone"]),
    $and: [...(input.stage === "ALL" ? [] : [{ stage: input.stage }]), followUpFilter(input.followup)] };
  const [rows, total] = await Promise.all([SaasRelationshipModel.find(filter).sort({ updatedAt: -1, _id: -1 }).skip((input.page - 1) * limit).limit(limit).lean().exec(), SaasRelationshipModel.countDocuments(filter).exec()]);
  const tenantIds = rows.flatMap(row => row.tenantId ? [row.tenantId] : []);
  const tenants = tenantIds.length ? await TenantModel.find({ _id: { $in: tenantIds }, saasInternal: { $ne: true } }).select("name status saasLicense").lean().exec() : [];
  const byId = new Map(tenants.map(row => [String(row._id), row]));
  res.json({ success: true, data: { items: rows.map(row => relationshipView(row, byId.get(String(row.tenantId)))), total, page: input.page, limit } });
}));
crmOperatorRouter.get("/relationships/:id", handle(async (req, res) => {
  const row = await SaasRelationshipModel.findOne({ _id: paramId(req), ...await ownerScope() }).lean().exec();
  if (!row) throw missing();
  const tenant = row.tenantId ? await TenantModel.findOne({ _id: row.tenantId, saasInternal: { $ne: true } }).select("name status saasLicense").lean().exec() : null;
  res.json({ success: true, data: relationshipView(row, tenant ?? undefined) });
}));
crmOperatorRouter.post("/relationships", handle(async (req, res) => {
  const { tenantId, ...input } = createRelationshipSchema.parse(req.body);
  const result = await mongoose.connection.transaction(async session => {
    const tenant = tenantId ? await commercialTenant(oid(tenantId), session) : null;
    const [row] = await SaasRelationshipModel.create([{ ...input, ...(tenant ? { companyName: tenant.name, tenantId: tenant._id, email: input.email || tenant.contactEmail || "", phone: input.phone || tenant.contactPhone || "" } : {}),
      stage: tenant ? "LINKED" : "NEW", relation: "NORMAL", revision: 0, lastActivityAt: new Date(), createdBy: actor(req) }], { session });
    if (!row) throw missing();
    await activity(req, row._id, "CREATED", tenant ? "Dossier client associé à une entreprise existante." : "Prospect enregistré.", session);
    return String(row._id);
  });
  res.status(201).json({ success: true, data: { id: result } });
}));
crmOperatorRouter.patch("/relationships/:id", handle(async (req, res) => {
  const _id = paramId(req), { revision, ...input } = updateRelationshipSchema.parse(req.body), scope = await ownerScope();
  await mongoose.connection.transaction(async session => {
    const current = await SaasRelationshipModel.findOne({ _id, ...scope }).session(session).exec();
    if (!current) throw missing();
    if (current.revision !== revision) throw conflict();
    const reason = relationshipTransition(current, { ...input, revision }); if (reason) throw conflict(reason);
    const changed = await SaasRelationshipModel.findOneAndUpdate({ _id, ...scope, revision }, { $set: { ...input,
      nextFollowUpAt: input.stage === "LOST" ? null : input.nextFollowUpAt, relationReason: input.relation === "NORMAL" ? "" : input.relationReason,
      ...(current.relation !== input.relation ? { relationChangedAt: new Date() } : {}),
      lostReason: input.stage === "LOST" ? input.lostReason : "", lastActivityAt: new Date() }, $inc: { revision: 1 } }, { session, returnDocument: "after", runValidators: true }).exec();
    if (!changed) throw conflict();
    const description = current.stage !== input.stage ? "Étape : " + current.stage + " → " + input.stage + "." : current.relation !== input.relation ? "Statut relation client : " + current.relation + " → " + input.relation + "." : "Coordonnées ou suivi commercial mis à jour.";
    await activity(req, _id, "UPDATED", description, session);
  });
  res.json({ success: true, data: null });
}));
crmOperatorRouter.post("/relationships/:id/link", handle(async (req, res) => {
  const _id = paramId(req), { tenantId, revision } = linkRelationshipSchema.parse(req.body), scope = await ownerScope();
  await mongoose.connection.transaction(async session => {
    const current = await SaasRelationshipModel.findOne({ _id, ...scope }).session(session).exec();
    if (!current) throw missing();
    if (current.revision !== revision || current.tenantId || current.stage === "LOST") throw conflict("Le prospect doit être ouvert et non encore associé.");
    const tenant = await commercialTenant(oid(tenantId), session);
    const changed = await SaasRelationshipModel.findOneAndUpdate({ _id, revision, tenantId: { $exists: false } },
      { $set: { tenantId: tenant._id, stage: "LINKED", lastActivityAt: new Date() }, $inc: { revision: 1 } }, { session, returnDocument: "after", runValidators: true }).exec();
    if (!changed) throw conflict();
    await activity(req, _id, "LINKED", "Association à " + tenant.name + ". La licence n'a pas été modifiée.", session);
  });
  res.json({ success: true, data: null });
}));
crmOperatorRouter.get("/relationships/:id/activities", handle(async (req, res) => {
  const _id = paramId(req), { page } = pageSchema.parse(req.query);
  if (!(await SaasRelationshipModel.exists({ _id, ...await ownerScope() }).exec())) throw missing();
  const [rows, total] = await Promise.all([SaasRelationshipActivityModel.find({ relationshipId: _id }).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean().exec(), SaasRelationshipActivityModel.countDocuments({ relationshipId: _id }).exec()]);
  res.json({ success: true, data: { items: rows.map(row => ({ id: String(row._id), kind: row.kind, description: row.description, createdAt: row.createdAt })), total, page, limit } });
}));
crmOperatorRouter.post("/relationships/:id/activities", handle(async (req, res) => {
  const _id = paramId(req), input = createActivitySchema.parse(req.body), scope = await ownerScope();
  await mongoose.connection.transaction(async session => {
    const current = await SaasRelationshipModel.findOne({ _id, ...scope }).session(session).exec();
    if (!current) throw missing();
    const changed = await SaasRelationshipModel.findOneAndUpdate({ _id, ...scope, revision: input.revision }, { $set: { lastActivityAt: new Date() }, $inc: { revision: 1 } }, { session, returnDocument: "after" }).exec();
    if (!changed) throw conflict();
    await activity(req, _id, input.kind, input.description, session);
  });
  res.status(201).json({ success: true, data: null });
}));

function supportRoutes(owner: boolean) {
  const router = Router();
  if (!owner) router.use((req, _res, next) => { try { supportClient(req); next(); } catch (error) { next(error); } });
  router.get("/summary", handle(async (req, res) => {
    const scope = await ticketScope(req, owner), unread = unreadExpression(owner);
    const count = (expr: unknown) => ({ $sum: { $cond: [expr, 1, 0] } });
    const duration = (field: string, extra: unknown[] = []) => ({ $avg: { $cond: [{ $and: [{ $eq: [{ $type: `$${field}` }, "date"] }, { $gte: [`$${field}`, "$createdAt"] }, ...extra] }, { $subtract: [`$${field}`, "$createdAt"] }, null] } });
    const [summary] = await SaasSupportTicketModel.aggregate<{ open: number; pending: number; high: number; unread: number; unassigned: number; resolved: number; rated: number; satisfaction: number | null; firstReplyMs: number | null; resolutionMs: number | null; firstReplySamples: number }>([{ $match: scope }, { $group: { _id: null, open: count({ $eq: ["$status", "OPEN"] }), pending: count({ $ne: ["$status", "RESOLVED"] }), high: count({ $eq: ["$priority", "HIGH"] }), unread: count(unread), unassigned: count({ $and: [{ $eq: [{ $ifNull: ["$assigneeKey", null] }, null] }, { $ne: ["$status", "RESOLVED"] }] }), resolved: count({ $eq: ["$status", "RESOLVED"] }), rated: count({ $isNumber: "$rating" }), satisfaction: { $avg: "$rating" }, firstReplyMs: duration("firstReplyAt"), firstReplySamples: count({ $and: [{ $eq: [{ $type: "$firstReplyAt" }, "date"] }, { $gte: ["$firstReplyAt", "$createdAt"] }] }), resolutionMs: duration("resolvedAt", [{ $eq: ["$status", "RESOLVED"] }]) } }]).option({ maxTimeMS: 5000 }).exec();
    res.json({ success: true, data: { open: summary?.open ?? 0, pending: summary?.pending ?? 0, high: summary?.high ?? 0, unread: summary?.unread ?? 0, unassigned: summary?.unassigned ?? 0, resolved: summary?.resolved ?? 0, rated: summary?.rated ?? 0, satisfaction: summary?.satisfaction ?? null, firstReplyMs: summary?.firstReplyMs ?? null, resolutionMs: summary?.resolutionMs ?? null, firstReplySamples: summary?.firstReplySamples ?? 0 } });
  }));
  if (owner) router.get("/assignees", handle(async (req, res) => {
    const self = `${req.auth!.tenantId}:${req.auth!.userId}`.toLowerCase();
    const keys = (req.tenant?.saasInternal ? operatorAccounts() : [self]).slice(0, 100);
    if (!keys.length) { res.json({ success: true, data: { items: [], canReassign: req.tenant?.saasInternal === true } }); return; }
    const users = await UserModel.find({ $or: keys.map(key => { const [tenantId, id] = key.split(":"); return { tenantId, _id: id }; }), role: "TENANT_ADMIN", isActive: true, saasAccessBlocked: { $ne: true } }).select("tenantId fullName").lean().exec();
    res.json({ success: true, data: { items: users.map(user => ({ key: `${user.tenantId}:${user._id}`, name: user.fullName })), canReassign: req.tenant?.saasInternal === true } });
  }));
  router.get("/", handle(async (req, res) => {
    const input = ticketsQuerySchema.parse(req.query), scope = await ticketScope(req, owner);
    const self = `${req.auth!.tenantId}:${req.auth!.userId}`.toLowerCase();
    const filter = { ...scope, ...(input.status === "ALL" ? {} : { status: input.status }), ...(input.priority === "ALL" ? {} : { priority: input.priority }), ...(input.unread === "1" ? { $expr: unreadExpression(owner) } : {}), ...(owner && input.assignment === "MINE" ? { assigneeKey: self } : owner && input.assignment === "UNASSIGNED" ? { assigneeKey: null, $and: [{ status: { $ne: "RESOLVED" as const } }] } : {}), ...searchFilter(input.q, owner ? ["reference", "subject", "companyName"] : ["reference", "subject"]) } satisfies QueryFilter<SupportTicket>;
    const [rows, total] = await Promise.all([SaasSupportTicketModel.find(filter).sort({ lastMessageAt: -1, _id: -1 }).skip((input.page - 1) * limit).limit(limit).lean().exec(), SaasSupportTicketModel.countDocuments(filter).exec()]);
    res.json({ success: true, data: { items: rows.map(row => ticketView(row, owner)), total, page: input.page, limit } });
  }));
  router.get("/:id", handle(async (req, res) => {
    const row = await SaasSupportTicketModel.findOne({ _id: paramId(req), ...await ticketScope(req, owner) }).lean().exec();
    if (!row) throw missing();
    res.json({ success: true, data: ticketView(row, owner) });
  }));
  router.get("/:id/messages", handle(async (req, res) => {
    const _id = paramId(req), { page } = pageSchema.parse(req.query);
    const row = await SaasSupportTicketModel.findOne({ _id, ...await ticketScope(req, owner) }).select("tenantId").lean().exec();
    if (!row) throw missing();
    const filter = { ticketId: _id, tenantId: row.tenantId };
    const [messages, total] = await Promise.all([SaasSupportMessageModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean().exec(), SaasSupportMessageModel.countDocuments(filter).exec()]);
    res.json({ success: true, data: { items: messages.map(row => ({ id: String(row._id), author: row.author, body: row.body, createdAt: row.createdAt, attachments: (row.attachments ?? []).map(file => ({ id: String(file.id), name: file.name, mime: file.mime, size: file.size })) })), total, page, limit, seenMessageId: page === 1 ? String(messages.find(message => message.author === (owner ? "CUSTOMER" : "SUPPORT"))?._id ?? "") || null : null } });
  }));
  router.post("/:id/read", handle(async (req, res) => {
    const _id = paramId(req), { messageId } = supportReadSchema.parse(req.body), scope = await ticketScope(req, owner);
    const row = await SaasSupportTicketModel.findOne({ _id, ...scope }).select("tenantId").lean().exec();
    if (!row) throw missing();
    const message = await SaasSupportMessageModel.findOne({ _id: oid(messageId), tenantId: row.tenantId, ticketId: _id, author: owner ? "CUSTOMER" : "SUPPORT" }).select("_id").lean().exec();
    if (!message) throw missing();
    const { incoming, read } = messageFields(owner);
    // A later reply must not be marked read by a stale browser.
    await SaasSupportTicketModel.updateOne({ _id, tenantId: row.tenantId, [incoming]: message._id, [read]: { $ne: message._id } }, { $set: { [read]: message._id } }, { timestamps: false }).exec();
    if (owner) {
      const filter = { recipientTenantId: oid(req.auth!.tenantId), recipientUserId: actor(req), eventKey: `SUPPORT:${_id}:${message._id}` };
      try { await SaasAlertReceiptModel.updateOne(filter, { $setOnInsert: { ...filter, readAt: new Date() } }, { upsert: true }).exec(); } catch (error) { if ((error as { code?: number }).code !== 11000) throw error; }
    }
    res.json({ success: true, data: null });
  }));
  router.get("/:id/attachments/:attachmentId", handle(async (req, res) => {
    const _id = paramId(req), attachmentId = oid(crmId.parse(req.params.attachmentId));
    const row = await SaasSupportTicketModel.findOne({ _id, ...await ticketScope(req, owner) }).select("tenantId").lean().exec();
    if (!row) throw missing();
    const attachment = await SaasSupportAttachmentModel.findOne({ _id: attachmentId, tenantId: row.tenantId, ticketId: _id }).select("+content").exec();
    if (!attachment) throw missing();
    res.attachment(attachment.name); res.setHeader("Content-Type", "application/octet-stream"); res.setHeader("X-Content-Type-Options", "nosniff"); res.send(attachment.content);
  }));
  router.post("/:id/messages", handle(async (req, res) => {
    await withSupportPayload(req, res, async (payload, files) => {
    const _id = paramId(req), input = replyTicketSchema.parse(payload), scope = await ticketScope(req, owner), messageId = new Types.ObjectId();
    const target = files.length ? await SaasSupportTicketModel.findOne({ _id, ...scope }).select("tenantId").lean().exec() : null;
    if (files.length && !target) throw missing();
    const write = () => mongoose.connection.transaction(async session => {
      const ticket = await SaasSupportTicketModel.findOne({ _id, ...scope }).session(session).exec();
      if (!ticket) throw missing();
      const status = ticketReplyStatus(ticket, owner);
      if (!status) throw conflict("Ce ticket est résolu. Ouvrez un nouveau ticket si nécessaire.");
      if (ticket.revision !== input.revision) throw conflict();
      const fileBytes = files.reduce((sum, file) => sum + file.size, 0);
      if ((ticket.attachmentCount ?? 0) + files.length > MAX_SUPPORT_FILES_PER_TICKET || (ticket.attachmentBytes ?? 0) + fileBytes > MAX_SUPPORT_FILES_PER_TICKET * MAX_SUPPORT_FILE_SIZE) throw new AppError("Limite de pièces jointes de ce ticket atteinte (10 fichiers).", 400, "SAAS_SUPPORT_FILE_LIMIT");
      const now = new Date();
      const changed = await SaasSupportTicketModel.findOneAndUpdate({ _id, ...scope, revision: input.revision }, { $set: { status, lastMessageAt: now, ...incomingFields(owner, messageId, ticket, now) }, $inc: { revision: 1, ...(files.length ? { attachmentCount: files.length, attachmentBytes: fileBytes } : {}) } }, { session, returnDocument: "after" }).exec();
      if (!changed) throw conflict();
      const attachments = await saveSupportFiles(files, ticket.tenantId, _id, messageId, session);
      await SaasSupportMessageModel.create([{ _id: messageId, ticketId: _id, tenantId: ticket.tenantId, author: owner ? "SUPPORT" : "CUSTOMER", actorId: actor(req), body: input.body, attachments }], { session });
    });
    if (target) await withStorageAdmission(target.tenantId, databaseFileDemand(files.map(file => file.size)), write);
    else await write();
    res.status(201).json({ success: true, data: null });
    });
  }));
  if (owner) {
    router.post("/:id/assignment", handle(async (req, res) => {
      const _id = paramId(req), input = assignmentSchema.parse(req.body), scope = await ownerScope();
      const current = await SaasSupportTicketModel.findOne({ _id, ...scope }).lean().exec();
      if (!current) throw missing();
      const self = `${req.auth!.tenantId}:${req.auth!.userId}`.toLowerCase();
      if (!assignmentAllowed(current.assigneeKey, input.assigneeKey, self, req.tenant?.saasInternal === true)) throw denied();
      if (current.revision !== input.revision || current.status === "RESOLVED") throw conflict();
      let assigneeName: string | null = null;
      if (input.assigneeKey) {
        if (!operatorAccounts().includes(input.assigneeKey)) throw denied();
        const [tenantId, userId] = input.assigneeKey.split(":");
        const user = await UserModel.findOne({ _id: userId, tenantId, role: "TENANT_ADMIN", isActive: true, saasAccessBlocked: { $ne: true } }).select("fullName").lean().exec();
        const tenant = await TenantModel.findOne({ _id: tenantId, status: "ACTIVE", saasAccessBlocked: { $ne: true } }).select("_id").lean().exec();
        if (!user || !tenant) throw denied(); assigneeName = user.fullName;
      }
      const row = await SaasSupportTicketModel.findOneAndUpdate({ _id, ...scope, revision: input.revision }, { $set: { assigneeKey: input.assigneeKey, assigneeName: assigneeName ?? "", assignedAt: input.assigneeKey ? new Date() : null }, $inc: { revision: 1 } }, { returnDocument: "after", runValidators: true }).exec();
      if (!row) throw conflict(); res.json({ success: true, data: ticketView(row, true) });
    }));
    router.patch("/:id", handle(async (req, res) => {
      const _id = paramId(req), input = updateTicketSchema.parse(req.body), scope = await ownerScope();
      const current = await SaasSupportTicketModel.findOne({ _id, ...scope }).lean().exec();
      if (!current) throw missing();
      if (current.revision !== input.revision || !ticketStatusAllowed(current, input.status)) throw conflict("Le ticket a changé ou a déjà reçu une évaluation définitive.");
      const resolvedAt = input.status === "RESOLVED" ? current.resolvedAt ?? new Date() : null;
      const row = await SaasSupportTicketModel.findOneAndUpdate({ _id, ...scope, revision: input.revision }, { $set: { status: input.status, priority: input.priority, resolvedAt }, $inc: { revision: 1 } }, { returnDocument: "after", runValidators: true }).exec();
      if (!row) throw conflict();
      res.json({ success: true, data: ticketView(row, true) });
    }));
  } else {
    router.post("/", handle(async (req, res) => {
      await withSupportPayload(req, res, async (payload, files) => {
      const tenantId = supportClient(req), { body, ...input } = createTicketSchema.parse(payload), _id = new Types.ObjectId(), messageId = new Types.ObjectId();
      await withStorageAdmission(tenantId, databaseFileDemand(files.map(file => file.size)), () => mongoose.connection.transaction(async session => {
        await SaasSupportTicketModel.create([{ _id, tenantId, companyName: req.tenant!.name, reference: "SUP-" + String(_id).toUpperCase(), ...input,
          status: "OPEN", revision: 0, lastMessageAt: new Date(), createdBy: actor(req), trackingFromCreation: true, lastCustomerMessageId: messageId, attachmentCount: files.length, attachmentBytes: files.reduce((sum, file) => sum + file.size, 0) }], { session });
        const attachments = await saveSupportFiles(files, tenantId, _id, messageId, session);
        await SaasSupportMessageModel.create([{ _id: messageId, ticketId: _id, tenantId, author: "CUSTOMER", actorId: actor(req), body, attachments }], { session });
      }));
      res.status(201).json({ success: true, data: { id: String(_id) } });
      });
    }));
    router.post("/:id/rating", handle(async (req, res) => {
      const _id = paramId(req), tenantId = supportClient(req), input = rateTicketSchema.parse(req.body);
      const current = await SaasSupportTicketModel.findOne({ _id, tenantId }).lean().exec();
      if (!current) throw missing();
      if (current.revision !== input.revision || !canRateTicket(current)) throw conflict("Seul un ticket résolu et non évalué peut recevoir une note.");
      const row = await SaasSupportTicketModel.findOneAndUpdate({ _id, tenantId, revision: input.revision, status: "RESOLVED", rating: { $exists: false } }, { $set: { rating: input.rating, feedback: input.feedback, ratedAt: new Date() }, $inc: { revision: 1 } }, { returnDocument: "after", runValidators: true }).exec();
      if (!row) throw conflict();
      res.json({ success: true, data: ticketView(row, false) });
    }));
  }
  return router;
}
export const crmCustomerRouter = supportRoutes(false);
crmOperatorRouter.use("/tickets", supportRoutes(true));
