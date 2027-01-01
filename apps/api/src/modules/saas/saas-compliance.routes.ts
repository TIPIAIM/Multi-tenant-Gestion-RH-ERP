import { Router, type Request, type RequestHandler } from "express";
import mongoose, { Types, type ClientSession, type QueryFilter } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { UserModel } from "../users/user.model.js";
import { isSaasOperator } from "./saas-policy.js";
import { SaasEventModel } from "./saas.models.js";
import { getPlatformSettings, updatePlatformSettings } from "./saas-platform-settings.model.js";
import { configurationUpdateSchema } from "./saas-platform-settings.policy.js";
import { SaasComplianceEvidenceModel, SaasCompliancePreferenceModel, SaasPrivacyRequestModel, type ComplianceEvidence, type PrivacyRequest } from "./saas-compliance.model.js";
import { acknowledgmentSchema, canManageRequest, canRequesterTransition, commercialPreferenceSchema, complianceId, compliancePageSchema, createPrivacyRequestSchema, documentEvidence, evidenceMatches, openStates, privacyAuditActions, requestQuerySchema, requesterTransitionSchema, requestTransitionSchema, retentionReviewSchema, reviewCutoff, type RequestScope, type RequestState } from "./saas-compliance.policy.js";

const LIMIT = 20;
const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => { try { await fn(req, res, next); } catch (error) { next(error); } };
const denied = () => new AppError("Accès à cet espace de confidentialité non autorisé.", 403, "SAAS_PRIVACY_FORBIDDEN");
const missing = () => new AppError("Demande introuvable.", 404, "SAAS_PRIVACY_NOT_FOUND");
const conflict = (message = "Les informations ont changé. Actualisez la page.") => new AppError(message, 409, "SAAS_PRIVACY_CONFLICT");
const duplicate = (error: unknown) => (error as { code?: number })?.code === 11000;
const identity = (req: Request) => ({ tenantId: new Types.ObjectId(req.auth!.tenantId), userId: new Types.ObjectId(req.auth!.userId) });
const requestId = (req: Request) => new Types.ObjectId(complianceId.parse(req.params.id));
const noStore: RequestHandler = (req, res, next) => { res.setHeader("Cache-Control", "private, no-store"); if (!req.auth || !req.tenant || String(req.tenant._id) !== req.auth.tenantId) return next(denied()); next(); };
const audit = async (req: Request, action: string, targetId: string, details: Record<string, unknown>, session?: ClientSession, targetTenantId = req.auth!.tenantId) => {
  await SaasEventModel.create([{ tenantId: targetTenantId, actorUserId: req.auth!.userId, action, targetId, details }], session ? { session } : {});
};
const evidenceView = (row: ComplianceEvidence & { _id: unknown }) => ({ id: String(row._id), kind: row.kind, version: row.version ?? null, digest: row.digest ?? null, preferenceRevision: row.preferenceRevision ?? null, createdAt: row.createdAt });
const requestView = (row: PrivacyRequest & { _id: unknown }, detail = false) => ({
  id: String(row._id), scope: row.scope, kind: row.kind, status: row.status, revision: row.revision, requesterName: row.requesterName, tenantName: row.tenantName, createdAt: row.createdAt, updatedAt: row.updatedAt, closedAt: row.closedAt ?? null, lastReviewAt: row.lastReviewAt ?? null, reviewCount: row.reviewCount ?? 0,
  ...(detail ? { history: (row.history ?? []).map(event => ({ status: event.status, by: event.by, at: event.at, message: event.message })) } : {}),
});
type RequestFilter = { tenantId?: Types.ObjectId; userId?: Types.ObjectId; scope?: RequestScope };
async function listRequests(req: Request, scope: RequestFilter) {
  const input = requestQuerySchema.parse(req.query);
  const settings = input.review === "1" ? await getPlatformSettings() : null;
  const cutoff = settings ? reviewCutoff(settings.retention.closedRequestReviewDays) : null;
  const filter = { ...scope, ...(input.status === "ALL" ? {} : { status: input.status }), ...(cutoff ? { open: false, $or: [{ lastReviewAt: null, closedAt: { $lte: cutoff } }, { lastReviewAt: { $type: "date" as const, $lte: cutoff } }] } : {}) } satisfies QueryFilter<PrivacyRequest>;
  const [rows, total] = await Promise.all([SaasPrivacyRequestModel.find(filter).select("-history").sort({ updatedAt: -1, _id: -1 }).skip((input.page - 1) * LIMIT).limit(LIMIT).lean().exec(), SaasPrivacyRequestModel.countDocuments(filter).exec()]);
  return { items: rows.map(row => requestView(row)), page: input.page, limit: LIMIT, total };
}
async function detailRequest(req: Request, scope: RequestFilter) {
  const row = await SaasPrivacyRequestModel.findOne({ _id: requestId(req), ...scope }).lean().exec();
  if (!row) throw missing();
  return requestView(row, true);
}
async function transition(req: Request, scope: RequestFilter, by: "REQUESTER" | "REVIEWER") {
  const reviewer = by === "REVIEWER" ? requestTransitionSchema.parse(req.body) : null;
  const requester = by === "REQUESTER" ? requesterTransitionSchema.parse(req.body) : null;
  const expected = reviewer?.revision ?? requester!.revision;
  const _id = requestId(req);
  return mongoose.connection.transaction(async session => {
    const row = await SaasPrivacyRequestModel.findOne({ _id, ...scope }).session(session).lean().exec();
    if (!row) throw missing();
    if (row.revision !== expected) throw conflict();
    if (reviewer ? !canManageRequest(row.status, reviewer.status) : !canRequesterTransition(row.status, requester!.action)) throw conflict("Cette transition n'est pas disponible.");
    const status: RequestState = reviewer?.status ?? (requester!.action === "cancel" ? "CANCELLED" : "IN_REVIEW");
    const message = reviewer?.message ?? (requester?.action === "respond" ? requester.message : "");
    const open = openStates.includes(status), now = new Date();
    if (open && row.history.length >= 28) throw conflict("Ce dossier doit être clôturé ou annulé avant une nouvelle demande.");
    const changed = await SaasPrivacyRequestModel.findOneAndUpdate({ _id, ...scope, revision: expected, status: row.status }, { $set: { status, open, closedAt: open ? null : now }, $inc: { revision: 1 }, $push: { history: { status, by, actorId: identity(req).userId, at: now, message } } }, { session, returnDocument: "after", runValidators: true }).lean().exec();
    if (!changed) throw conflict();
    await audit(req, "PRIVACY_REQUEST_UPDATED", String(_id), { scope: row.scope, status, by, revision: changed.revision }, session, String(row.tenantId));
    return requestView(changed, true);
  });
}
async function retentionReview(req: Request, scope: RequestFilter) {
  const input = retentionReviewSchema.parse(req.body), _id = requestId(req);
  return mongoose.connection.transaction(async session => {
    const row = await SaasPrivacyRequestModel.findOne({ _id, ...scope, open: false }).session(session).lean().exec();
    if (!row) throw missing();
    if (row.revision !== input.revision) throw conflict();
    const { retention } = await getPlatformSettings(session);
    const baseline = row.lastReviewAt ?? row.closedAt;
    if (!baseline || baseline > reviewCutoff(retention.closedRequestReviewDays)) throw conflict("Le dossier n'est pas encore à réexaminer.");
    const changed = await SaasPrivacyRequestModel.findOneAndUpdate({ _id, ...scope, open: false, revision: row.revision }, { $set: { lastReviewAt: new Date() }, $inc: { reviewCount: 1, revision: 1 } }, { session, returnDocument: "after", runValidators: true }).lean().exec();
    if (!changed) throw conflict();
    await audit(req, "PRIVACY_RETENTION_REVIEWED", String(_id), { scope: row.scope, revision: changed.revision }, session, String(row.tenantId));
    return requestView(changed, true);
  });
}
export const privacyCustomerRouter = Router();
privacyCustomerRouter.use(noStore);
privacyCustomerRouter.get("/me", handle(async (req, res) => {
  const who = identity(req), config = await getPlatformSettings();
  const terms = documentEvidence(config.terms, "TERMS"), privacy = documentEvidence(config.privacy, "PRIVACY");
  const [acceptance, acknowledgment, preference] = await Promise.all([
    terms ? SaasComplianceEvidenceModel.findOne({ ...who, kind: "TERMS_ACCEPTED", version: terms.version, digest: terms.digest }).select("createdAt").lean().exec() : null,
    privacy ? SaasComplianceEvidenceModel.findOne({ ...who, kind: "PRIVACY_ACKNOWLEDGED", version: privacy.version, digest: privacy.digest }).select("createdAt").lean().exec() : null,
    SaasCompliancePreferenceModel.findOne(who).select("enabled revision").lean().exec(),
  ]);
  res.json({ success: true, data: { terms, privacy, acceptedAt: acceptance?.createdAt ?? null, acknowledgedAt: acknowledgment?.createdAt ?? null, preference: { enabled: preference?.enabled ?? false, revision: preference?.revision ?? 0 }, workspaceReviewer: req.auth!.role === "TENANT_ADMIN" } });
}));
privacyCustomerRouter.post("/acknowledgments", handle(async (req, res) => {
  const input = acknowledgmentSchema.parse(req.body), who = identity(req), kind = input.document === "TERMS" ? "TERMS_ACCEPTED" : "PRIVACY_ACKNOWLEDGED";
  try {
    await mongoose.connection.transaction(async session => {
      const config = await getPlatformSettings(session), doc = documentEvidence(input.document === "TERMS" ? config.terms : config.privacy, input.document);
      if (!evidenceMatches(doc, input)) throw conflict("Une autre version a été publiée. Consultez-la avant de confirmer.");
      const filter = { ...who, kind, version: input.version, digest: input.digest } satisfies QueryFilter<ComplianceEvidence>;
      const result = await SaasComplianceEvidenceModel.updateOne(filter, { $setOnInsert: { ...filter, digest: input.digest, createdAt: new Date() } }, { upsert: true, session, timestamps: false }).exec();
      if (result.upsertedCount) await audit(req, input.document === "TERMS" ? "PRIVACY_TERMS_ACCEPTED" : "PRIVACY_POLICY_ACKNOWLEDGED", String(who.userId), { scope: "ACCOUNT", version: input.version, digest: input.digest }, session);
    });
  } catch (error) {
    if (!duplicate(error)) throw error;
    if (!await SaasComplianceEvidenceModel.exists({ ...who, kind, version: input.version, digest: input.digest }).exec()) throw conflict("La preuve enregistrée ne correspond pas à la version affichée.");
  }
  res.json({ success: true, data: null });
}));
privacyCustomerRouter.patch("/preference", handle(async (req, res) => {
  const input = commercialPreferenceSchema.parse(req.body), who = identity(req);
  try {
    await mongoose.connection.transaction(async session => {
      const current = await SaasCompliancePreferenceModel.findOne(who).session(session).lean().exec();
      if ((current?.revision ?? 0) !== input.revision) throw conflict();
      if ((current?.enabled ?? false) === input.enabled) return;
      const revision = input.revision + 1;
      const row = await SaasCompliancePreferenceModel.findOneAndUpdate({ ...who, revision: input.revision }, { $set: { enabled: input.enabled, revision } }, { upsert: !current, session, returnDocument: "after", runValidators: true }).exec();
      if (!row) throw conflict();
      await SaasComplianceEvidenceModel.create([{ ...who, kind: input.enabled ? "COMMERCIAL_OPT_IN" : "COMMERCIAL_OPT_OUT", preferenceRevision: revision }], { session });
      await audit(req, "PRIVACY_COMMERCIAL_PREFERENCE", String(who.userId), { scope: "ACCOUNT", enabled: input.enabled, revision }, session);
    });
  } catch (error) { if (duplicate(error)) throw conflict(); throw error; }
  res.json({ success: true, data: null });
}));
privacyCustomerRouter.get("/evidence", handle(async (req, res) => {
  const { page } = compliancePageSchema.parse(req.query), who = identity(req);
  const [rows, total] = await Promise.all([SaasComplianceEvidenceModel.find(who).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * LIMIT).limit(LIMIT).lean().exec(), SaasComplianceEvidenceModel.countDocuments(who).exec()]);
  res.json({ success: true, data: { items: rows.map(evidenceView), page, limit: LIMIT, total } });
}));
privacyCustomerRouter.get("/requests", handle(async (req, res) => res.json({ success: true, data: await listRequests(req, identity(req)) })));
privacyCustomerRouter.get("/requests/:id", handle(async (req, res) => res.json({ success: true, data: await detailRequest(req, identity(req)) })));
privacyCustomerRouter.post("/requests", handle(async (req, res) => {
  const input = createPrivacyRequestSchema.parse(req.body), who = identity(req);
  const recent = await SaasPrivacyRequestModel.countDocuments({ ...who, createdAt: { $gte: new Date(Date.now() - 86400000) } }).exec();
  if (recent >= 15) throw new AppError("Le nombre de demandes récentes est trop élevé. Consultez le suivi des demandes existantes.", 429, "SAAS_PRIVACY_REQUEST_LIMIT");
  try {
    const id = await mongoose.connection.transaction(async session => {
      const [row] = await SaasPrivacyRequestModel.create([{ ...who, requesterName: String(req.auth!.fullName ?? "").slice(0, 160), tenantName: String(req.tenant!.name).slice(0, 180), scope: input.scope, kind: input.kind, status: "SUBMITTED", open: true, revision: 0, history: [{ status: "SUBMITTED", by: "REQUESTER", actorId: who.userId, at: new Date(), message: input.message }] }], { session });
      if (!row) throw missing();
      await audit(req, "PRIVACY_REQUEST_CREATED", String(row._id), { scope: input.scope, kind: input.kind }, session);
      return String(row._id);
    });
    res.status(201).json({ success: true, data: { id } });
  } catch (error) { if (duplicate(error)) throw conflict("Une demande de ce type est déjà ouverte. Consultez son suivi."); throw error; }
}));
privacyCustomerRouter.patch("/requests/:id", handle(async (req, res) => res.json({ success: true, data: await transition(req, identity(req), "REQUESTER") })));
privacyCustomerRouter.post("/export", handle(async (req, res) => {
  const who = identity(req);
  const [user, evidence, evidenceTotal, requests, requestTotal, preference] = await Promise.all([
    UserModel.findOne({ _id: who.userId, tenantId: who.tenantId }).select("fullName email role isActive emailVerifiedAt lastLoginAt createdAt").lean().exec(),
    SaasComplianceEvidenceModel.find(who).sort({ createdAt: -1, _id: -1 }).limit(250).lean().exec(), SaasComplianceEvidenceModel.countDocuments(who).exec(),
    SaasPrivacyRequestModel.find(who).sort({ createdAt: -1, _id: -1 }).limit(50).lean().exec(), SaasPrivacyRequestModel.countDocuments(who).exec(),
    SaasCompliancePreferenceModel.findOne(who).select("enabled revision").lean().exec(),
  ]);
  if (!user) throw missing();
  await audit(req, "PRIVACY_ACCOUNT_EXPORTED", String(who.userId), { scope: "ACCOUNT", evidenceCount: evidence.length, requestCount: requests.length });
  res.attachment("mes-donnees-compte.json").json({ scope: "ACCOUNT_ONLY", generatedAt: new Date().toISOString(), account: { fullName: user.fullName, email: user.email, role: user.role, isActive: user.isActive, emailVerifiedAt: user.emailVerifiedAt, lastLoginAt: user.lastLoginAt, createdAt: user.createdAt }, commercialPreference: preference?.enabled ?? false, evidence: evidence.map(evidenceView), requests: requests.map(row => requestView(row, true)), limits: { evidenceTotal, requestTotal, truncated: evidenceTotal > evidence.length || requestTotal > requests.length } });
}));
// Employer records remain within the employer's tenant. Platform operators have a separate account-only queue.
const managerGuard: RequestHandler = (req, _res, next) => req.auth?.role === "TENANT_ADMIN" ? next() : next(denied());
privacyCustomerRouter.get("/workspace/requests", managerGuard, handle(async (req, res) => res.json({ success: true, data: await listRequests(req, { tenantId: identity(req).tenantId, scope: "WORKSPACE" }) })));
privacyCustomerRouter.get("/workspace/requests/:id", managerGuard, handle(async (req, res) => res.json({ success: true, data: await detailRequest(req, { tenantId: identity(req).tenantId, scope: "WORKSPACE" }) })));
privacyCustomerRouter.patch("/workspace/requests/:id", managerGuard, handle(async (req, res) => res.json({ success: true, data: await transition(req, { tenantId: identity(req).tenantId, scope: "WORKSPACE" }, "REVIEWER") })));
privacyCustomerRouter.post("/workspace/requests/:id/retention-review", managerGuard, handle(async (req, res) => res.json({ success: true, data: await retentionReview(req, { tenantId: identity(req).tenantId, scope: "WORKSPACE" }) })));

export const complianceOwnerRouter = Router();
complianceOwnerRouter.use(noStore, (req, _res, next) => isSaasOperator(req.auth) && req.tenant?.saasInternal === true ? next() : next(denied()));
complianceOwnerRouter.get("/settings", handle(async (_req, res) => {
  const { revision, terms, privacy, retention } = await getPlatformSettings();
  res.json({ success: true, data: { revision, terms, privacy, retention } });
}));
complianceOwnerRouter.patch("/settings", handle(async (req, res) => {
  const input = configurationUpdateSchema.parse(req.body);
  if (input.section !== "privacy" && input.section !== "retention") throw denied();
  const { revision, terms, privacy, retention } = await updatePlatformSettings(input, req.auth!.userId);
  res.json({ success: true, data: { revision, terms, privacy, retention } });
}));
complianceOwnerRouter.get("/requests", handle(async (req, res) => res.json({ success: true, data: await listRequests(req, { scope: "ACCOUNT" }) })));
complianceOwnerRouter.get("/requests/:id", handle(async (req, res) => res.json({ success: true, data: await detailRequest(req, { scope: "ACCOUNT" }) })));
complianceOwnerRouter.patch("/requests/:id", handle(async (req, res) => res.json({ success: true, data: await transition(req, { scope: "ACCOUNT" }, "REVIEWER") })));
complianceOwnerRouter.post("/requests/:id/retention-review", handle(async (req, res) => res.json({ success: true, data: await retentionReview(req, { scope: "ACCOUNT" }) })));
complianceOwnerRouter.get("/journal", handle(async (req, res) => {
  const { page } = compliancePageSchema.parse(req.query);
  const filter = { action: { $in: privacyAuditActions }, $or: [{ "details.scope": "ACCOUNT" }, { action: { $in: ["PLATFORM_TERMS_PUBLISHED", "PLATFORM_PRIVACY_PUBLISHED", "PLATFORM_RETENTION_UPDATED"] } }] };
  const [rows, total] = await Promise.all([SaasEventModel.find(filter).select("action actorUserId tenantId createdAt details.scope details.version details.revision details.status details.digest").sort({ createdAt: -1, _id: -1 }).skip((page - 1) * LIMIT).limit(LIMIT).lean().exec(), SaasEventModel.countDocuments(filter).exec()]);
  res.json({ success: true, data: { items: rows.map(row => ({ id: String(row._id), action: row.action, actorUserId: String(row.actorUserId), tenantId: row.tenantId ? String(row.tenantId) : null, createdAt: row.createdAt, details: row.details })), total, page, limit: LIMIT } });
}));
