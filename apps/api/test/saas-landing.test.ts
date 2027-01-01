import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import mongoose, { Types, type ClientSession } from "mongoose";
import { SaasPlanModel } from "../src/modules/saas/saas.models.js";
import { SaasRelationshipActivityModel, SaasRelationshipModel } from "../src/modules/saas/saas-crm.models.js";
import { SaasPlatformSettingsModel } from "../src/modules/saas/saas-platform-settings.model.js";

Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/public_landing_mock_only", JWT_ACCESS_SECRET: "landing-test-access-key-only-123456", JWT_REFRESH_SECRET: "landing-test-refresh-key-only-123456", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h" });
const { landingInquirySchema, saasLandingRouter } = await import("../src/modules/saas/saas-landing.routes.js");
const { errorMiddleware } = await import("../src/middlewares/error.middleware.js");
const valid = { company: "Société fictive", name: "Visiteur fictif", email: "prospect@example.test", phone: "", topic: "DEMO", message: "Nous souhaitons une présentation du produit.", consent: true, website: "" };
const query = (value: unknown) => { const q = { select: () => q, session: () => q, lean: () => q, sort: () => q, limit: () => q, exec: async () => value }; return q; };

test("public inquiry only accepts explicit consent, bounded text and no role or tenant injection", () => {
  assert.equal(landingInquirySchema.safeParse(valid).success, true);
  for (const input of [{ ...valid, consent: false }, { ...valid, topic: "ADMIN" }, { ...valid, tenantId: "1" }, { ...valid, createdBy: "1" }, { ...valid, website: "spam" }, { ...valid, message: "x" }, { ...valid, message: "x".repeat(1001) }, { ...valid, email: "invalid" }]) assert.equal(landingInquirySchema.safeParse(input).success, false);
});

test("CRM public provenance does not invent an authenticated actor; manual records still require one", () => {
  const base = { companyName: valid.company, contactName: valid.name, email: valid.email, source: "WEB", stage: "NEW", relation: "NORMAL", lastActivityAt: new Date(), revision: 0 };
  assert.equal(new SaasRelationshipModel({ ...base, publicSubmission: true }).validateSync(), undefined);
  assert.ok(new SaasRelationshipModel(base).validateSync()?.errors.createdBy);
  const activity = { relationshipId: new Types.ObjectId(), kind: "CREATED", description: valid.message };
  assert.equal(new SaasRelationshipActivityModel({ ...activity, publicSubmission: true }).validateSync(), undefined);
  assert.ok(new SaasRelationshipActivityModel(activity).validateSync()?.errors.actorId);
});

test("public HTTP catalogue exposes only active marketing fields and contact creates a scoped CRM prospect", async t => {
  const original = process.env.SAAS_OPERATOR_ACCOUNTS;
  const originalTrial = process.env.SAAS_ENABLE_NEW_TRIALS;
  process.env.SAAS_OPERATOR_ACCOUNTS = `${new Types.ObjectId()}:${new Types.ObjectId()}`;
  process.env.SAAS_ENABLE_NEW_TRIALS = "true";
  t.after(() => { if (original === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = original; if (originalTrial === undefined) delete process.env.SAAS_ENABLE_NEW_TRIALS; else process.env.SAAS_ENABLE_NEW_TRIALS = originalTrial; });
  const planId = new Types.ObjectId(), prospectId = new Types.ObjectId(), session = {} as ClientSession;
  const terms = { title: "Conditions fictives", body: "Texte de test suffisamment long pour une publication de conditions.", version: 1, publishedAt: "2026-12-01T00:00:00.000Z" };
  t.mock.method(SaasPlatformSettingsModel, "findById", () => query({ revision: 1, overrides: { brand: { displayName: "RH Démo", mark: "RH", welcomeMessage: "test", supportContact: "contact@example.test" }, terms, billing: { issuer: "Démonstration", taxId: "test-interne", address: "Adresse test", paymentInstructions: "secret-instructions" } } }));
  t.mock.method(SaasPlanModel, "find", (filter: unknown) => { assert.deepEqual(filter,{ active: true }); return query([{ _id: planId, name: "Essentiel", description: "Offre fictive", monthlyPriceGnf: 200000, maxUsers: 8, updatedBy: "internal-actor", active: true }]); });
  const relationships: Record<string, unknown>[] = [], activities: Record<string, unknown>[] = [];
  t.mock.method(mongoose.connection,"transaction",async (callback: (s: ClientSession) => Promise<unknown>) => callback(session));
  t.mock.method(SaasRelationshipModel,"create",async (rows: Record<string, unknown>[], opts: { session: ClientSession }) => { assert.equal(opts.session,session); relationships.push(...rows); return [{ _id: prospectId }]; });
  t.mock.method(SaasRelationshipActivityModel,"create",async (rows: Record<string, unknown>[], opts: { session: ClientSession }) => { assert.equal(opts.session,session); activities.push(...rows); return rows; });
  const app = express(); app.use(express.json()); app.use("/saas/public",saasLandingRouter); app.use(errorMiddleware);
  const server = app.listen(0,"127.0.0.1"); t.after(()=>server.close()); await once(server,"listening"); const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/saas/public`;
  const publicResponse = await fetch(`${base}/landing`); assert.equal(publicResponse.status,200); assert.equal(publicResponse.headers.get("cache-control"),"no-store");
  const raw = await publicResponse.json() as { data: Record<string, unknown> };
  assert.deepEqual(raw.data.brand, {displayName:"RH Démo",mark:"RH",supportContact:"contact@example.test"});
  assert.deepEqual(raw.data.plans,[{id:String(planId),name:"Essentiel",description:"Offre fictive",monthlyPriceGnf:200000,maxUsers:8}]);
  assert.equal(raw.data.trialAvailable,true); assert.equal(raw.data.contactEnabled,true); assert.deepEqual(raw.data.terms,terms); assert.ok(!JSON.stringify(raw).includes("secret-instructions"));
  const post = (body: unknown, origin?: string) => fetch(`${base}/contact`, { method:"POST",headers:{"content-type":"application/json",...(origin?{origin}:{})},body:JSON.stringify(body) });
  assert.equal((await post(valid,"https://untrusted.example.test")).status,403);
  assert.equal((await post({...valid,consent:false})).status,400);
  assert.equal((await post({...valid,website:"bot"})).status,400); assert.equal(relationships.length,0);
  const sent = await post(valid); assert.equal(sent.status,201); assert.deepEqual(await sent.json(), {success:true,data:{received:true}});
  assert.equal(relationships[0]?.companyName,valid.company); assert.equal(relationships[0]?.email,valid.email); assert.equal(relationships[0]?.source,"WEB"); assert.equal(relationships[0]?.stage,"NEW"); assert.equal(relationships[0]?.publicSubmission,true); assert.equal(relationships[0]?.tenantId,undefined); assert.equal(relationships[0]?.createdBy,undefined);
  assert.equal(String(activities[0]?.relationshipId),String(prospectId)); assert.equal(activities[0]?.kind,"CREATED"); assert.equal(activities[0]?.actorId,undefined); assert.match(String(activities[0]?.description),/Nous souhaitons/);
  assert.equal((await post(valid)).status,201); assert.equal((await post(valid)).status,201);
  const throttled = await post(valid); assert.equal(throttled.status,429); assert.ok(throttled.headers.get("retry-after")); assert.equal(relationships.length,3);
  delete process.env.SAAS_OPERATOR_ACCOUNTS; assert.equal((await post(valid)).status,503);
});
