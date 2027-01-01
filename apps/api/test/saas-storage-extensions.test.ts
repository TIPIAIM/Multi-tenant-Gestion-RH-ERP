import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import mongoose, { Types, type ClientSession } from "mongoose";

Object.assign(process.env, {
  NODE_ENV: "development", WEB_URL: "http://localhost:5173",
  MONGODB_URI: "mongodb://127.0.0.1:27017/isolated_storage_extension_tests",
  JWT_ACCESS_SECRET: "storage-extension-test-access-secret-only",
  JWT_REFRESH_SECRET: "storage-extension-test-refresh-secret-only",
  JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h",
  SAAS_ENABLE_SELF_SERVICE: "true",
});
mongoose.set("bufferCommands", false);
const { storageExtensionOwnerRouter, storageExtensionCustomerRouter } = await import("../src/modules/saas/saas-storage-extensions.routes.js");
const { StorageExtensionOfferModel, StorageExtensionOrderModel, SaasPaymentReferenceModel } = await import("../src/modules/saas/saas-storage-extensions.model.js");
const { extensionAmounts, extensionActive, extensionPeriod, extensionOfferSchema, extensionGrantSchema, canExtendQuota, combineExtensionQuota } = await import("../src/modules/saas/saas-storage-extensions.policy.js");
const { StorageQuotaModel, companyQuotaRows } = await import("../src/modules/saas/saas-storage-quota.js");
const { SaasPlatformSettingsModel } = await import("../src/modules/saas/saas-platform-settings.model.js");
const { SaasBillingModel, SaasEventModel } = await import("../src/modules/saas/saas.models.js");
const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
const oid = () => new Types.ObjectId();
const owner = oid(), ownerUser = oid(), a = oid(), b = oid(), vip = oid(), plan = oid();
const now = new Date();
const paidLicense = { kind: "PAID", planId: String(plan), planName: "Professionnel", endsAt: new Date(+now+86400000*90), suspended: false, graceDays: 0 };
const customers = [
  { _id: owner, name: "Interne", saasInternal: true, status: "ACTIVE", saasLicense: null },
  { _id: a, name: "Alpha", legalName: "Alpha SARL", status: "ACTIVE", saasLicense: paidLicense },
  { _id: b, name: "Beta", status: "ACTIVE", saasLicense: paidLicense },
  { _id: vip, name: "VIP", status: "ACTIVE", saasLicense: { kind: "VIP", planName: "VIP", endsAt: null, suspended: false } },
];
type Row = Record<string, any>;
const query = <T>(value: T) => {
  const q = { session: () => q, lean: () => q, select: () => q, sort: () => q, skip: () => q, limit: () => q, exec: async () => value, then: <R>(fn: (value: T) => R) => Promise.resolve(value).then(fn) };
  return q;
};
function match(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, value]) => {
    if (key === "$or") return value.some((part: Row) => match(row, part));
    if (value && typeof value === "object" && !(value instanceof Types.ObjectId) && !(value instanceof Date)) {
      if ("$in" in value) return value.$in.some((item: unknown) => String(item) === String(row[key]));
      if ("$nin" in value) return !value.$nin.some((item: unknown) => String(item) === String(row[key]));
      if ("$ne" in value) return row[key] !== value.$ne;
      if ("$regex" in value) return new RegExp(value.$regex, value.$options).test(String(row[key] ?? ""));
    }
    return String(row[key]) === String(value);
  });
}

test("extension amounts, terms, validation and effective quota boundaries", () => {
  assert.deepEqual(extensionAmounts(100000), { priceHtGnf: 100000, taxRateBps: 1800, vatGnf: 18000, amountGnf: 118000 });
  assert.equal(extensionPeriod(new Date("2027-01-31T12:00:00Z"), 1).endsAt.toISOString(), "2027-02-28T12:00:00.000Z");
  assert.equal(extensionActive({ status: "DECLARED", startsAt: now, endsAt: new Date(+now+1) }, now), false);
  assert.equal(extensionActive({ status: "PAID", startsAt: new Date(+now-1), endsAt: now }, now), false);
  assert.equal(extensionActive({ status: "GRANTED", startsAt: now, endsAt: new Date(+now+1) }, now), true);
  assert.equal(canExtendQuota({ mongoMiB: null, cloudMiB: 100 }, { mongoMiB: 10, cloudMiB: 0 }), false);
  assert.deepEqual(combineExtensionQuota({ mongoMiB: 100, cloudMiB: null }, { mongoMiB: 10, cloudMiB: 20 }), { mongoMiB: 110, cloudMiB: null });
  assert.equal(extensionOfferSchema.safeParse({ name:"Test",description:"",mongoMiB:0,cloudMiB:0,months:1,priceHtGnf:100,active:true }).success, false);
  assert.equal(extensionGrantSchema.safeParse({ tenantId:String(a),mongoMiB:10,cloudMiB:0,months:1,reason:"Test gratuit",confirmFree:false }).success, false);
});

test("storage extension HTTP journey: owner pricing, tenant-scoped checkout, manual settlement, PDF, free VIP, expiration", async t => {
  process.env.SAAS_OPERATOR_ACCOUNTS = String(owner)+":"+String(ownerUser);
  const offers: Row[] = [], orders: Row[] = [], events: Row[] = [], references = new Set<string>();
  const fakeSession = {} as ClientSession;
  t.mock.method(mongoose.connection,"transaction", async (fn: (session: ClientSession)=>Promise<unknown>) => fn(fakeSession));
  t.mock.method(SaasPlatformSettingsModel,"findById", () => query(null));
  t.mock.method(TenantModel,"findOne",(filter: Row)=>query(customers.find(row=>match(row,filter))??null));
  t.mock.method(TenantModel,"find",(filter: Row)=>query(customers.filter(row=>match(row,filter))));
  t.mock.method(TenantModel,"distinct",()=>query([owner]));
  t.mock.method(StorageQuotaModel,"find",()=>query([
    { scope:"PLAN",targetId:plan,mongoMiB:100,cloudMiB:1024,inherit:false,revision:0 },
    { scope:"TENANT",targetId:vip,mongoMiB:100,cloudMiB:500,inherit:false,revision:0 },
  ]));
  t.mock.method(SaasEventModel,"create",async (rows: Row[], opts: Row)=>{ assert.equal(opts.session,fakeSession);events.push(...rows);return rows; });
  t.mock.method(StorageExtensionOfferModel,"create",async (rows: Row[])=>rows.map(row=>{ const value={...row,_id:oid()};offers.push(value);return value; }));
  t.mock.method(StorageExtensionOfferModel,"find",(filter: Row = {})=>query(offers.filter(row=>match(row,filter))));
  t.mock.method(StorageExtensionOfferModel,"findOne",(filter: Row)=>query(offers.find(row=>match(row,filter))??null));
  t.mock.method(StorageExtensionOfferModel,"findOneAndUpdate",async (filter: Row, update: Row)=>{
    const row=offers.find(v=>match(v,filter)); if(!row)return null; Object.assign(row,update.$set);row.revision+=update.$inc.revision;return row;
  });
  t.mock.method(StorageExtensionOrderModel,"create",async (rows: Row[])=>rows.map(input=>{
    if(input.open && orders.some(row=>row.open && String(row.tenantId)===String(input.tenantId)&&String(row.offerId)===String(input.offerId))) throw Object.assign(new Error("duplicate"),{code:11000});
    const row={...input,createdAt:new Date(),save:async(opts:Row)=>{assert.equal(opts.session,fakeSession);}}; orders.push(row);return row;
  }));
  t.mock.method(StorageExtensionOrderModel,"find",(filter: Row)=>query(orders.filter(row=>match(row,filter))));
  t.mock.method(StorageExtensionOrderModel,"findOne",(filter: Row)=>query(orders.find(row=>match(row,filter))??null));
  t.mock.method(StorageExtensionOrderModel,"countDocuments",(filter: Row)=>query(orders.filter(row=>match(row,filter)).length));
  t.mock.method(StorageExtensionOrderModel,"exists",(filter: Row)=>query(orders.find(row=>match(row,filter))??null));
  t.mock.method(SaasBillingModel,"exists",()=>query(null));
  t.mock.method(SaasPaymentReferenceModel,"create",async (rows: Row[])=>{for(const row of rows){if(references.has(row._id))throw Object.assign(new Error("used"),{code:11000});references.add(row._id);}return rows;});
  t.mock.method(StorageExtensionOrderModel,"aggregate",(pipeline: Row[])=>{
    const stage=pipeline[0]!.$match;
    if(pipeline[1]?.$facet) {
      assert.ok(stage.tenantId.$nin.map(String).includes(String(owner)));
      const paid=orders.filter(row=>row.status==="PAID");
      const pending=orders.filter(row=>["PENDING","DECLARED"].includes(row.status));
      const sum=(rows:Row[],key:string)=>rows.reduce((total,row)=>total+row[key],0);
      return query([{paid:[{count:paid.length,amountGnf:sum(paid,"amountGnf"),priceHtGnf:sum(paid,"priceHtGnf"),vatGnf:sum(paid,"vatGnf")}],pending:[{count:pending.length,amountGnf:sum(pending,"amountGnf")}],active:[]}]);
    }
    const ids=stage.tenantId.$in.map(String);
    const grouped=new Map<string,Row>();
    for(const row of orders.filter(row=>ids.includes(String(row.tenantId))&&extensionActive(row))){
      const id=String(row.tenantId), current=grouped.get(id)??{_id:new Types.ObjectId(id),mongoMiB:0,cloudMiB:0};current.mongoMiB+=row.mongoMiB;current.cloudMiB+=row.cloudMiB;grouped.set(id,current);
    }
    return query([...grouped.values()]);
  });
  const app=express();app.use(express.json());app.use((req,_res,next)=>{
    const who=req.get("x-test-user"), tenant=customers[who==="owner"?0:who==="b"?2:who==="vip"?3:1]!;
    Object.assign(req,{tenant,auth:{tenantId:String(tenant._id),userId:String(who==="owner"?ownerUser:tenant._id),role:who==="agent"?"AGENT":"TENANT_ADMIN"}}); next();
  });app.use("/owner",storageExtensionOwnerRouter);app.use("/client",storageExtensionCustomerRouter);
  app.use((error: { statusCode?: number; message?: string },_req:express.Request,res:express.Response,_next:express.NextFunction)=>{res.status(error.statusCode??400).json({message:error.message});});
  const server=app.listen(0,"127.0.0.1");await once(server,"listening");t.after(()=>server.close());
  const address=server.address();assert.ok(address&&typeof address!=="string");
  async function request(path:string,who:string,method="GET",body?:unknown,expected=200){
    const response=await fetch("http://127.0.0.1:"+address.port+path,{method,headers:{"x-test-user":who,"content-type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
    if(response.headers.get("content-type")?.includes("pdf")){assert.equal(response.status,expected);return Buffer.from(await response.arrayBuffer());}
    const result=await response.json() as {data?:any;message?:string};assert.equal(response.status,expected,method+" "+path+" "+JSON.stringify(result));return result.data;
  }
  const draft={name:"Extension 1 Gio",description:"Fichiers",mongoMiB:10,cloudMiB:1024,months:3,priceHtGnf:100000,active:true};
  await request("/owner/offers","a","POST",draft,403);
  await request("/client/catalogue","agent","GET",undefined,403);
  const offer=await request("/owner/offers","owner","POST",draft,201);
  assert.equal(offer.amountGnf,118000);
  assert.equal((await request("/client/catalogue","a")).offers.length,1);
  assert.equal((await request("/client/catalogue","vip")).offers.length,0);
  await request("/client/orders","vip","POST",{offerId:offer.id,revision:0},403);
  const order=await request("/client/orders","a","POST",{offerId:offer.id,revision:0},201);
  assert.equal(order.active,false);
  await request("/client/orders","a","POST",{offerId:offer.id,revision:0},409);
  assert.equal((await request("/client/orders","b")).items.length,0);
  assert.equal((await request("/client/orders?q=Alpha","b")).items.length,0);
  assert.equal((await request("/owner/orders?q=Alpha","owner")).items.length,1);
  assert.equal((await request("/owner/orders?q="+encodeURIComponent(".*"),"owner")).items.length,0);
  await request("/client/orders/"+order.id+"/document","b","GET",undefined,404);
  const proforma=await request("/client/orders/"+order.id+"/document","a");assert.equal(proforma.subarray(0,4).toString(),"%PDF");
  // Legacy order snapshots are immutable when the owner changes the catalogue.
  await request("/owner/offers/"+offer.id,"owner","PATCH",{revision:0,offer:{...draft,priceHtGnf:200000}});
  assert.equal((await request("/client/orders","a")).items[0].amountGnf,118000);
  assert.equal((await companyQuotaRows([String(a)])).get(String(a))!.effective.cloudMiB,1024);
  const payment={revision:0,method:"MOBILE_MONEY",provider:"Orange Money",reference:"TEST-PAYMENT",paymentDate:now.toISOString().slice(0,10),amountGnf:118000};
  await request("/client/orders/"+order.id+"/declare","b","POST",payment,409);
  await request("/client/orders/"+order.id+"/declare","a","POST",{...payment,amountGnf:100000},409);
  const declared=await request("/client/orders/"+order.id+"/declare","a","POST",payment);
  assert.equal(declared.active,false);assert.equal(declared.status,"DECLARED");
  assert.equal((await companyQuotaRows([String(a)])).get(String(a))!.effective.cloudMiB,1024);
  const confirm={revision:1,reference:payment.reference,paymentDate:payment.paymentDate,amountGnf:118000,verified:true};
  await request("/owner/orders/"+order.id+"/confirm","a","POST",confirm,403);
  await request("/owner/orders/"+order.id+"/confirm","owner","POST",{...confirm,verified:false},400);
  const activated=await request("/owner/orders/"+order.id+"/confirm","owner","POST",confirm);
  assert.equal(activated.status,"PAID");assert.equal(activated.active,true);assert.equal(references.size,1);
  await request("/owner/orders/"+order.id+"/confirm","owner","POST",confirm,409);
  const quotas=await companyQuotaRows([String(a),String(b)]);
  assert.equal(quotas.get(String(a))!.effective.mongoMiB,110);assert.equal(quotas.get(String(a))!.effective.cloudMiB,2048);assert.equal(quotas.get(String(b))!.effective.cloudMiB,1024);
  const invoice=await request("/client/orders/"+order.id+"/document","a");assert.equal(invoice.subarray(0,4).toString(),"%PDF");
  const duplicate=await request("/client/orders","b","POST",{offerId:offer.id,revision:1},201);
  assert.equal(duplicate.amountGnf,236000);
  await request("/client/orders/"+duplicate.id+"/declare","b","POST",{...payment,amountGnf:236000});
  await request("/owner/orders/"+duplicate.id+"/confirm","owner","POST",{...confirm,amountGnf:236000},409);
  assert.equal((await companyQuotaRows([String(b)])).get(String(b))!.effective.cloudMiB,1024);
  await request("/owner/orders/"+duplicate.id+"/cancel","owner","POST",{revision:1,reason:"Référence déjà utilisée"});
  const grant=await request("/owner/grants","owner","POST",{tenantId:String(vip),mongoMiB:0,cloudMiB:100,months:2,reason:"Geste commercial VIP",confirmFree:true},201);
  assert.equal(grant.amountGnf,0);assert.equal(grant.active,true);
  assert.equal((await companyQuotaRows([String(vip)])).get(String(vip))!.effective.cloudMiB,600);
  const summary=await request("/owner/summary?year="+now.getUTCFullYear(),"owner");
  assert.equal(summary.paid.amountGnf,118000);assert.equal(summary.paid.vatGnf,18000);assert.equal(summary.paid.count,1);
  await request("/owner/summary","a","GET",undefined,403);
  orders.find(row=>String(row._id)===order.id)!.endsAt=new Date(+now-1);
  assert.equal((await companyQuotaRows([String(a)])).get(String(a))!.effective.cloudMiB,1024);
  assert.ok(events.some(event=>event.action==="STORAGE_EXTENSION_PAYMENT_CONFIRMED"));assert.ok(events.some(event=>event.action==="STORAGE_EXTENSION_GRANTED"));
});
