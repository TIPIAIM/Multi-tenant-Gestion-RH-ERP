import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import mongoose, { Types, type ClientSession, type PipelineStage } from "mongoose";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";
import { SaasContractModel } from "../src/modules/saas/saas-contracts.model.js";
import { SaasContractFollowupModel } from "../src/modules/saas/saas-contract-renewals.model.js";
import { SaasEventModel } from "../src/modules/saas/saas.models.js";
import { followupSchema, renewalPeriodFilter, renewalQuerySchema, renewalWindows } from "../src/modules/saas/saas-contract-renewals.policy.js";
import { alertCandidatePipeline } from "../src/modules/saas/saas-alerts.service.js";

Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/contract_renewal_mock_only", JWT_ACCESS_SECRET: "contract-renewal-test-access-key-only", JWT_REFRESH_SECRET: "contract-renewal-test-refresh-key-only", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h" });
const { contractRenewalPipeline, contractRenewalsRouter } = await import("../src/modules/saas/saas-contract-renewals.routes.js");
const oid = (v: string) => new Types.ObjectId(v.repeat(24));
const ownerTenant = oid("1"), ownerUser = oid("2"), clientTenant = oid("3"), document = oid("4");
const now = new Date("2026-12-31T20:00:00Z");

test("Renewal calendar uses UTC boundaries and strict dates, filters and relance transitions", () => {
  const windows = renewalWindows(now,"2026-12");
  assert.deepEqual(windows,{ today:"2026-12-31", horizon:"2027-01-30", week:"2027-01-07", monthStart:"2026-12-01", monthEnd:"2027-01-01" });
  assert.deepEqual(renewalPeriodFilter("DUE",windows),{endsOn:{$gte:"2026-12-31",$lte:"2027-01-30"}});
  assert.deepEqual(renewalPeriodFilter("MONTH",windows),{endsOn:{$gte:"2026-12-01",$lt:"2027-01-01"}});
  assert.equal(renewalQuerySchema.safeParse({month:"2027-13"}).success,false);
  assert.equal(renewalQuerySchema.safeParse({day:"2027-02-29"}).success,false);
  assert.equal(renewalQuerySchema.safeParse({tenantId:String(clientTenant)}).success,false);
  assert.equal(followupSchema.safeParse({revision:0,status:"RESOLVED",nextOn:"2027-01-01",note:"Clôturé"}).success,false);
  assert.equal(followupSchema.safeParse({revision:0,status:"CONTACTED",nextOn:"2027-01-01",note:"Client contacté"}).success,true);
});
test("Renewal center and internal alerts are scoped, projected, calendar-bounded, paginated and owner-only by construction", () => {
  const pipeline = contractRenewalPipeline(renewalQuerySchema.parse({month:"2026-12",page:"2",period:"MONTH",q:"a.*"}),[ownerTenant],now);
  assert.deepEqual((pipeline[0] as PipelineStage.Match).$match.status,"PUBLISHED");
  assert.deepEqual((pipeline[0] as PipelineStage.Match).$match.tenantId,{$nin:[ownerTenant]});
  const joins = pipeline.filter(stage => "$lookup" in stage) as PipelineStage.Lookup[];
  assert.equal(joins[0]?.$lookup.from,TenantModel.collection.name);
  assert.match(JSON.stringify(joins[0]),/saasInternal/);
  assert.match(JSON.stringify(joins[1]),/\$\$tenant/);
  const facet = (pipeline.at(-1) as PipelineStage.Facet).$facet;
  assert.ok(facet.items?.some(stage => "$skip" in stage && stage.$skip === 20));
  assert.ok(facet.items?.some(stage => "$limit" in stage && stage.$limit === 20));
  assert.equal(JSON.stringify(pipeline).includes('"clauses"'),false);
  assert.equal(alertCandidatePipeline(now,[ownerTenant]).some(stage => "$unionWith" in stage && typeof stage.$unionWith !== "string" && stage.$unionWith.coll === SaasContractModel.collection.name),false);
  const contractAlerts = alertCandidatePipeline(now,[ownerTenant],true).find(stage => "$unionWith" in stage && typeof stage.$unionWith !== "string" && stage.$unionWith.coll === SaasContractModel.collection.name) as PipelineStage.UnionWith;
  assert.ok(contractAlerts); assert.match(JSON.stringify(contractAlerts),/CONTRACT_7/); assert.match(JSON.stringify(contractAlerts),/PUBLISHED/); assert.match(JSON.stringify(contractAlerts),/contracts/);
});

test("Owner renewal followup is private, revision-controlled and never rewrites published contracts", async t => {
  const previous = process.env.SAAS_OPERATOR_ACCOUNTS; process.env.SAAS_OPERATOR_ACCOUNTS = `${ownerTenant}:${ownerUser}`;
  t.after(() => { if (previous === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = previous; });
  const q = <T,>(value:T) => {const chain = {session:()=>chain,lean:()=>chain,select:()=>chain,exec:async()=>value};return chain;};
  let published = true, row: Record<string, unknown> | null = null; const events: Record<string,unknown>[] = [];
  t.mock.method(SaasContractModel,"findOne",(filter:Record<string,unknown>) => q(published && String(filter._id)===String(document) && filter.status==="PUBLISHED"?{_id:document,tenantId:clientTenant,reference:"CTR-EXAMPLE"}:null));
  t.mock.method(TenantModel,"findOne",(filter:Record<string,unknown>)=>q(String(filter._id)===String(clientTenant)?{_id:clientTenant,saasInternal:false}:null));
  t.mock.method(SaasContractFollowupModel,"findOne",(filter:Record<string,unknown>)=>{assert.equal(String(filter.tenantId),String(clientTenant));assert.equal(String(filter.contractId),String(document));return q(row);});
  t.mock.method(SaasContractFollowupModel,"create",async (values:Record<string,unknown>[])=>{row={...values[0]};return values;});
  t.mock.method(SaasContractFollowupModel,"updateOne",(filter:Record<string,unknown>,update:{$set:Record<string,unknown>;$inc:{revision:number}})=>{if(!row||row.revision!==filter.revision)return q({modifiedCount:0});row={...row,...update.$set,revision:Number(row.revision)+update.$inc.revision};return q({modifiedCount:1});});
  t.mock.method(SaasEventModel,"create",async (values:Record<string,unknown>[])=>{events.push(...values);return values;});
  t.mock.method(SaasContractModel,"updateOne",()=>{throw Error("Unexpected contract rewrite");});
  t.mock.method(mongoose.connection,"transaction",async (callback:(session:ClientSession)=>Promise<unknown>)=>callback({} as ClientSession));
  const app=express();app.use(express.json());app.use((req,_res,next)=>{const isOwner=req.get("x-test-owner")==="yes";Object.assign(req,{tenant:{_id:ownerTenant,saasInternal:isOwner},auth:{tenantId:String(ownerTenant),userId:String(ownerUser),role:"TENANT_ADMIN"}});next();});app.use("/renewals",contractRenewalsRouter);
  app.use((error:{statusCode?:number},_req:express.Request,res:express.Response,_next:express.NextFunction)=>res.status(error.statusCode??500).json({error:String(error)}));
  const server=app.listen(0,"127.0.0.1");t.after(()=>server.close());await once(server,"listening");const addr=server.address();assert.ok(addr&&typeof addr!=="string");
  const call=(data:unknown,owner=true)=>fetch(`http://127.0.0.1:${addr.port}/renewals/${document}/followup`,{method:"POST",headers:{"content-type":"application/json","x-test-owner":owner?"yes":"no"},body:JSON.stringify(data)});
  const value={revision:0,status:"CONTACTED",nextOn:"2027-01-02",note:"Entreprise contactée"};
  assert.equal((await call(value,false)).status,403);assert.equal((await call(value)).status,200);assert.equal((await call(value)).status,409);
  assert.equal((await call({...value,revision:1,status:"RESOLVED",nextOn:null})).status,200);
  published=false;assert.equal((await call({...value,revision:2})).status,404);assert.equal(events.length,2);
});
