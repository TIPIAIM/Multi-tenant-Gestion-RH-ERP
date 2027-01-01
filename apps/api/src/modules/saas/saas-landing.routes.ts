import { Router, type RequestHandler } from "express";
import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { AppError } from "../../core/errors/app-error.js";
import { isTrustedRequestOrigin } from "../../config/web-origin.js";
import { createAttemptLimiter } from "../auth/auth-attempts.js";
import { SaasPlanModel } from "./saas.models.js";
import { SaasRelationshipActivityModel, SaasRelationshipModel } from "./saas-crm.models.js";
import { getPlatformSettings } from "./saas-platform-settings.model.js";
import { TAX_RATE_BPS } from "./saas-pricing.js";
import { operatorAccounts } from "./saas-policy.js";

const text = (max: number) => z.string().trim().max(max).refine(value => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value));
export const inquiryTopics = { DEMO: "Demande de présentation", INFORMATION: "Demande d’informations", SUPPORT: "Besoin d’assistance" } as const;
export const landingInquirySchema = z.object({
  company: text(180).refine(value => value.length >= 2),
  name: text(120).refine(value => value.length >= 2),
  email: z.email().trim().max(180).transform(value => value.toLowerCase()),
  phone: text(40).default(""),
  topic: z.enum(["DEMO", "INFORMATION", "SUPPORT"]),
  message: text(1000).refine(value => value.length >= 10),
  consent: z.literal(true),
  website: z.string().max(0).default(""),
}).strict();

const topics = inquiryTopics;
const limit = createAttemptLimiter(15 * 60_000, 10_000);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  try { await fn(req, res, next); } catch (error) { next(error); }
};

export const saasLandingRouter = Router();

// Marketing data is global and deliberately projected; no client, billing,
// internal operator, draft policy or payment-account data is returned here.
saasLandingRouter.get("/landing", handle(async (_req, res) => {
  const [settings, plans] = await Promise.all([
    getPlatformSettings(),
    SaasPlanModel.find({ active: true }).select("name description monthlyPriceGnf maxUsers").sort({ monthlyPriceGnf: 1, _id: 1 }).limit(100).lean().exec(),
  ]);
  const managed = operatorAccounts().length > 0;
  res.json({ success: true, data: {
    brand: { displayName: settings.brand.displayName, mark: settings.brand.mark, supportContact: settings.brand.supportContact },
    plans: plans.map(plan => ({ id: String(plan._id), name: plan.name, description: plan.description, monthlyPriceGnf: plan.monthlyPriceGnf, maxUsers: plan.maxUsers })),
    taxRateBps: TAX_RATE_BPS, trialAvailable: managed && process.env.SAAS_ENABLE_NEW_TRIALS === "true", contactEnabled: managed,
    terms: settings.terms, privacy: settings.privacy,
  } });
}));

saasLandingRouter.post("/contact", handle(async (req, res) => {
  if (!isTrustedRequestOrigin(req)) throw new AppError("Origine de la demande non autorisée.", 403, "PUBLIC_CONTACT_ORIGIN");
  if (!operatorAccounts().length) throw new AppError("Le formulaire de contact est actuellement indisponible.", 503, "PUBLIC_CONTACT_UNAVAILABLE");
  // IP and service limits apply even to malformed attempts; email limit applies
  // to valid submissions. This is bounded, per-process protection, not a CAPTCHA.
  const wait = limit([{ key: `ip:${digest(req.ip || "unknown")}`, limit: 6 }, { key: "global", limit: 120 }]);
  if (wait) { res.set("Retry-After", String(wait)); throw new AppError("Trop de demandes. Veuillez patienter avant de réessayer.", 429, "PUBLIC_CONTACT_RATE_LIMITED"); }
  const input = landingInquirySchema.parse(req.body);
  const emailWait = limit([{ key: `email:${digest(input.email)}`, limit: 3 }]);
  if (emailWait) { res.set("Retry-After", String(emailWait)); throw new AppError("Trop de demandes. Veuillez patienter avant de réessayer.", 429, "PUBLIC_CONTACT_RATE_LIMITED"); }
  const now = new Date();
  await mongoose.connection.transaction(async session => {
    // A visitor is not an authenticated actor and never receives a tenant,
    // role, licence or access to any existing CRM record.
    const [row] = await SaasRelationshipModel.create([{ companyName: input.company, contactName: input.name, email: input.email, phone: input.phone,
      source: "WEB", stage: "NEW", relation: "NORMAL", publicSubmission: true, nextFollowUpAt: now, lastActivityAt: now, revision: 0 }], { session });
    if (!row) throw new AppError("La demande n’a pas pu être enregistrée.", 503, "PUBLIC_CONTACT_UNAVAILABLE");
    await SaasRelationshipActivityModel.create([{ relationshipId: row._id, kind: "CREATED", publicSubmission: true,
      description: `${topics[input.topic]} — formulaire public\n${input.message}` }], { session });
  });
  res.status(201).json({ success: true, data: { received: true } });
}));
