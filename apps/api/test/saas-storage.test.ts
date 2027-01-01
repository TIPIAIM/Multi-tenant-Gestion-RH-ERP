import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { Readable, Writable } from "node:stream";
import { assetKey, assertRemovable, actionInput, fileRevision, filesQuery, scopedAsset, sameAsset, sealPiece, unsealPiece, type CloudAsset } from "../src/modules/saas/saas-storage-vault.policy.js";

Object.assign(process.env, { NODE_ENV: "development", WEB_URL: "http://localhost:5173", MONGODB_URI: "mongodb://127.0.0.1:27017/storage_test_mock_only",
  JWT_ACCESS_SECRET: "storage-test-access-secret-only-not-production", JWT_REFRESH_SECRET: "storage-test-refresh-secret-only-not-production", JWT_ACCESS_EXPIRES_IN: "1h", JWT_REFRESH_EXPIRES_IN: "1h",
  CLOUDINARY_CLOUD_NAME: "mock-storage-only", CLOUDINARY_API_KEY: "mock-key", CLOUDINARY_API_SECRET: "mock-secret" });
const { quotaWrite, effectiveStorageQuota, quotaIndicator, writeQuota, StorageQuotaModel } = await import("../src/modules/saas/saas-storage-quota.js");
const { listCompanyFiles, StorageVaultModel, referenceFilter, recognizedPath, storageVaultIO, changeCompanyFile, downloadCompanyFile } = await import("../src/modules/saas/saas-storage-vault.service.js");
const { SaasSupportAttachmentModel } = await import("../src/modules/saas/saas-crm.models.js");
const { BackupArchive, BackupLease } = await import("../src/modules/backups/backup.model.js");
const { SaasEventModel, SaasPlanModel } = await import("../src/modules/saas/saas.models.js");
const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
const { v2: cloudinary } = await import("cloudinary");
const { Types, default: mongoose } = await import("mongoose");
const a = { id: "a".repeat(24), slug: "alpha", name: "Alpha" }, b = { id: "b".repeat(24), slug: "beta", name: "Beta" }, actor = "c".repeat(24);
const old = "2026-01-01T00:00:00.000Z", publicId = `fades-rh/${a.slug}/agents/one/document.pdf`;
const asset: CloudAsset = { key: assetKey("raw", "private", publicId), publicId, assetId: "fixture-asset", resourceType: "raw", delivery: "private", format: "pdf", version: 1, bytes: 12, name: "document.pdf", createdAt: old };
function query<T>(value: T) { return { select: () => query(value), sort: () => query(value), limit: () => query(value), lean: () => query(value), option: () => query(value), session: () => query(value), exec: async () => value }; }

test("storage quotas inherit the plan, allow VIP exceptions and never count unknown usage as zero", () => {
  assert.equal(quotaWrite.safeParse({ revision: 0, mongoMiB: -1, cloudMiB: 5 }).success, false);
  assert.equal(quotaWrite.safeParse({ revision: 0, mongoMiB: 100, cloudMiB: 100, tenantId: a.id }).success, false);
  const plan = { mongoMiB: 100, cloudMiB: 500 }, override = { mongoMiB: null, cloudMiB: 1000 };
  assert.deepEqual(effectiveStorageQuota(plan, { ...override, inherit: true }), { ...plan, source: "PLAN" });
  assert.deepEqual(effectiveStorageQuota(null, override), { ...override, source: "TENANT" });
  assert.deepEqual(effectiveStorageQuota(plan, { mongoMiB: null, cloudMiB: null, inherit: true, extraMongoMiB: 20, extraCloudMiB: 200 }), { mongoMiB: 120, cloudMiB: 700, source: "PLAN_PLUS" });
  assert.deepEqual(effectiveStorageQuota({ mongoMiB: null, cloudMiB: 500 }, { mongoMiB: null, cloudMiB: null, inherit: true, extraMongoMiB: 20, extraCloudMiB: 200 }), { mongoMiB: null, cloudMiB: 700, source: "PLAN_PLUS" });
  assert.deepEqual(effectiveStorageQuota(null, { mongoMiB: null, cloudMiB: null, inherit: true, extraMongoMiB: 20 }), { mongoMiB: null, cloudMiB: null, source: "NONE" });
  assert.equal(quotaWrite.safeParse({ revision: 0, mode: "EXTRA", extraMongoMiB: 0, extraCloudMiB: 0 }).success, false);
  assert.equal(quotaWrite.safeParse({ revision: 0, mode: "EXTRA", extraMongoMiB: 5, extraCloudMiB: 0, mongoMiB: 100 }).success, false);
  const now = Date.parse("2026-12-31T12:00:00Z"), asOf = new Date(now).toISOString(), mib = 1024 ** 2;
  for (const [value, level] of [[69, "NORMAL"], [70, "WARNING"], [85, "HIGH"], [95, "CRITICAL"], [100, "EXCEEDED"]] as const) {
    assert.equal(quotaIndicator(100, value * mib, "OK", asOf, now).level, level);
  }
  assert.equal(quotaIndicator(100, null, "NOT_MEASURED", null, now).percent, null);
  assert.equal(quotaIndicator(100, 96 * mib, "UNAVAILABLE", asOf, now).stale, true);
  assert.equal(quotaIndicator(100, 96 * mib, "OK", "invalid", now).stale, true);
  assert.equal(quotaIndicator(100, 96 * mib, "OK", new Date(now - 3600001).toISOString(), now).stale, true);
  assert.equal(quotaIndicator(null, 100 * mib, "OK", asOf, now).level, "UNLIMITED");
});

test("quota configuration is revision checked, audited and inheritance can be restored", async t => {
  const rows = new Map<string,Record<string,unknown>>(), events: Record<string,unknown>[] = [];
  const planId = "d".repeat(24), index = (filter:{scope:string;targetId:unknown}) => `${filter.scope}:${filter.targetId}`;
  t.mock.method(SaasPlanModel,"exists",async (filter:{_id:string})=>filter._id===planId?{_id:planId}:null);
  t.mock.method(TenantModel,"exists",async (filter:{_id:string;saasInternal?:unknown})=>{assert.ok(filter.saasInternal);return filter._id===a.id?{_id:a.id}:null;});
  t.mock.method(mongoose.connection,"transaction",async (fn:(session:unknown)=>Promise<unknown>)=>fn({}));
  t.mock.method(StorageQuotaModel,"findOne",(filter:{scope:string;targetId:unknown})=>query(rows.get(index(filter))??null));
  t.mock.method(StorageQuotaModel,"findOneAndUpdate",(filter:{scope:string;targetId:unknown},update:{$set:Record<string,unknown>})=>{const key=index(filter),next={...rows.get(key),...update.$set};rows.set(key,next);return query(next);});
  t.mock.method(SaasEventModel,"create",async (input:Record<string,unknown>[])=>{events.push(...input);return input;});
  const plan=await writeQuota("PLAN",planId,{revision:0,mongoMiB:50,cloudMiB:250},actor);assert.equal(plan.revision,1);
  await assert.rejects(writeQuota("PLAN",planId,{revision:0,mongoMiB:100,cloudMiB:100},actor),{code:"STORAGE_QUOTA_CHANGED"});
  const tenant=await writeQuota("TENANT",a.id,{revision:0,mongoMiB:null,cloudMiB:500},actor);assert.equal(tenant.inherit,false);
  const reset=await writeQuota("TENANT",a.id,{revision:1,inherit:true},actor);assert.equal(reset.inherit,true);assert.equal(reset.revision,2);
  await assert.rejects(writeQuota("TENANT",b.id,{revision:0,mongoMiB:100,cloudMiB:null},actor),{code:"STORAGE_QUOTA_NOT_FOUND"});
  assert.equal(events.length,3);assert.ok(events.every(e=>e.actorUserId===actor));assert.equal(events[1]?.tenantId,a.id);
});

test("supplements are additive for paid plans, revisioned and removable; VIP must use an explicit quota", async t => {
  const planId = "d".repeat(24), rows = new Map<string,Record<string,unknown>>(), events: Record<string,unknown>[] = [];
  const key = (filter:{scope:string;targetId:unknown}) => `${filter.scope}:${filter.targetId}`;
  t.mock.method(SaasPlanModel,"exists",async()=>({_id:planId}));
  t.mock.method(TenantModel,"exists",async()=>({_id:a.id}));
  t.mock.method(TenantModel,"findOne",(filter:{_id:string})=>query({ saasLicense: filter._id === a.id ? {kind:"PAID",planId} : {kind:"VIP"} }));
  t.mock.method(mongoose.connection,"transaction",async(fn:(session:unknown)=>Promise<unknown>)=>fn({}));
  t.mock.method(StorageQuotaModel,"findOne",(filter:{scope:string;targetId:unknown})=>query(rows.get(key(filter))??null));
  t.mock.method(StorageQuotaModel,"findOneAndUpdate",(filter:{scope:string;targetId:unknown},update:{$set:Record<string,unknown>})=>{const next={...rows.get(key(filter)),...update.$set};rows.set(key(filter),next);return query(next);});
  t.mock.method(SaasEventModel,"create",async(input:Record<string,unknown>[])=>{events.push(...input);return input;});
  const grant = { revision:0, mode:"EXTRA" as const, extraMongoMiB:20, extraCloudMiB:200 };
  await assert.rejects(writeQuota("PLAN",planId,grant,actor),{code:"STORAGE_QUOTA_INVALID"});
  await assert.rejects(writeQuota("TENANT",a.id,grant,actor),{code:"STORAGE_QUOTA_NO_BASE"});
  await writeQuota("PLAN",planId,{revision:0,mongoMiB:100,cloudMiB:500},actor);
  const received=await writeQuota("TENANT",a.id,grant,actor);assert.equal(received.extraMongoMiB,20);assert.equal(received.extraCloudMiB,200);assert.equal(received.inherit,true);
  await assert.rejects(writeQuota("TENANT",a.id,grant,actor),{code:"STORAGE_QUOTA_CHANGED"});
  await assert.rejects(writeQuota("TENANT",b.id,grant,actor),{code:"STORAGE_QUOTA_NO_BASE"});
  const vip=await writeQuota("TENANT",b.id,{revision:0,mongoMiB:100,cloudMiB:200},actor);assert.equal(vip.inherit,false);
  const removed=await writeQuota("TENANT",a.id,{revision:1,inherit:true},actor);assert.equal(removed.extraMongoMiB,0);assert.equal(removed.extraCloudMiB,0);
  assert.equal(events.length,4);assert.equal(events[1]?.tenantId,a.id);
});

test("vault copies are encrypted and authenticated to both company and piece", () => {
  const secret = randomBytes(32), input = Buffer.from("private data"), ciphertext = sealPiece(input, a.id, asset.key, secret);
  assert.equal(ciphertext.includes(input), false);
  assert.deepEqual(unsealPiece(ciphertext, a.id, asset.key, secret), input);
  assert.throws(() => unsealPiece(ciphertext, b.id, asset.key, secret));
  assert.throws(() => unsealPiece(ciphertext, a.id, "b".repeat(64), secret));
  const changed = Buffer.from(ciphertext); changed[changed.length - 1] ^= 1; assert.throws(() => unsealPiece(changed, a.id, asset.key, secret));
});

test("deletion requires archival, verified copy, explicit confirmation and no active reference", () => {
  const base = { archived: true, copied: true, referenced: false, createdAt: old, now: Date.parse("2026-12-31T12:00:00Z"), confirmation: "SUPPRIMER" };
  assert.doesNotThrow(() => assertRemovable(base));
  assert.throws(() => assertRemovable({ ...base, copied: false }), { code: "VAULT_BACKUP_REQUIRED" });
  assert.throws(() => assertRemovable({ ...base, referenced: true }), { code: "VAULT_REFERENCED" });
  assert.throws(() => assertRemovable({ ...base, confirmation: "RESTAURER" }), { code: "VAULT_CONFIRMATION" });
  assert.throws(() => assertRemovable({ ...base, createdAt: new Date(base.now).toISOString() }), { code: "VAULT_RECENT" });
  assert.equal(recognizedPath(asset), true); assert.equal(recognizedPath({ ...asset, resourceType: "image" }), false);
  assert.equal(scopedAsset(asset.publicId, a), true); assert.equal(scopedAsset(asset.publicId, b), false);
  assert.equal(scopedAsset("fades-rh/alpha2/other", a), false); assert.equal(sameAsset(asset, { ...asset, version: 2 }), false);
  const filter = referenceFilter(asset, ["storagePublicId"]); assert.ok(JSON.stringify(filter).includes("document\\\\.pdf"));
  assert.equal(actionInput.safeParse({ reason: "", confirmation: "SUPPRIMER" }).success, false);
  assert.equal(filesQuery.safeParse({ tenantId: a.id }).success, false);
});

test("company file inventory lists only selected namespaces and Mongo attachments, never storage identifiers", async t => {
  t.mock.method(StorageVaultModel, "find", (filter: { tenantId: unknown }) => { assert.ok([a.id,b.id].includes(String(filter.tenantId))); return query([]); });
  t.mock.method(SaasSupportAttachmentModel, "find", (filter: { tenantId: unknown }) => query(String(filter.tenantId) === a.id ? [{ _id: new Types.ObjectId("1".repeat(24)), name: "support.pdf", size: 120, createdAt: new Date(old) }] : []));
  t.mock.method(BackupArchive, "find", (filter: { tenantId: unknown }) => { assert.ok([a.id,b.id].includes(String(filter.tenantId))); return query([]); });
  t.mock.method(SaasEventModel, "create", async (input: { tenantId: string; actorUserId: string; action: string }) => { assert.ok([a.id,b.id].includes(input.tenantId)); assert.equal(input.actorUserId, actor); assert.equal(input.action, "STORAGE_FILE_LISTED"); return input; });
  t.mock.method(cloudinary.api, "resources", async (options: { prefix: string; resource_type: string }) => {
    assert.ok([`fades-rh/${a.slug}/`,`rh-platform/tenants/${a.id}/`,`fades-rh/${b.slug}/`,`rh-platform/tenants/${b.id}/`].includes(options.prefix));
    return { resources: options.prefix === `fades-rh/${a.slug}/` && options.resource_type === "raw" ? [{ public_id: asset.publicId, asset_id: asset.assetId, version: 1, bytes: asset.bytes, format: "pdf", created_at: old }] : [] };
  });
  const data = await listCompanyFiles(a, filesQuery.parse({}), actor);
  assert.equal(data.cloudComplete, true); assert.equal(data.items.length, 2); assert.equal(data.counts.support, 1);
  assert.ok(data.items.some(row => row.name === "document.pdf")); assert.equal(data.items.find(row => row.source === "SUPPORT")?.canDelete, false);
  assert.equal(JSON.stringify(data).includes(asset.publicId), false); assert.equal(JSON.stringify(data).includes(asset.assetId), false);
  const other = await listCompanyFiles(b, filesQuery.parse({}), actor); assert.equal(other.items.length, 0);
});

test("vault lifecycle: archive, verified encrypted copy, refuse referenced deletion, trash and restore without overwrite", async t => {
  const { storageAdmissionIO, StorageAdmissionLease } = await import("../src/modules/saas/saas-storage-admission.js");
  let mongoMiB: number | null = null, cloudMiB: number | null = null;
  t.mock.method(storageAdmissionIO, "quotaFor", async () => ({ mongoMiB, cloudMiB }));
  t.mock.method(storageAdmissionIO, "measureTenantMongoBytes", async () => 1024 ** 2);
  t.mock.method(storageAdmissionIO, "measureTenantCloudBytes", async () => 1024 ** 2);
  t.mock.method(TenantModel, "findById", () => query({ slug: a.slug }));
  t.mock.method(StorageAdmissionLease, "findOneAndUpdate", () => query({}));
  t.mock.method(StorageAdmissionLease, "updateOne", () => query({ matchedCount: 1 }));
  const previousKey = process.env.RH_BACKUP_ENCRYPTION_KEY;
  process.env.RH_BACKUP_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  t.after(() => { if (previousKey === undefined) delete process.env.RH_BACKUP_ENCRYPTION_KEY; else process.env.RH_BACKUP_ENCRYPTION_KEY = previousKey; });
  const content = Buffer.from("private data"), copies = new Map<string,{ data:Buffer; metadata:Record<string,unknown> }>();
  let original: CloudAsset | null = asset, record: Record<string,any> | null = null, referenced = true, removes = 0, uploads = 0; const events:string[]=[];
  t.mock.method(BackupLease,"findOneAndUpdate",()=>query({})); t.mock.method(BackupLease,"updateOne",()=>query({ matchedCount: 1 }));
  t.mock.method(StorageVaultModel,"findOne",(filter:{tenantId:unknown;key:string})=>query(String(filter.tenantId)===a.id&&filter.key===asset.key?record:null));
  t.mock.method(StorageVaultModel,"findOneAndUpdate",(filter:{tenantId:unknown;key:string},update:{$set:Record<string,unknown>})=>{assert.equal(String(filter.tenantId),a.id);assert.equal(filter.key,asset.key);record={...(record??{tenantId:a.id,key:asset.key}),...update.$set};return query(record);});
  t.mock.method(StorageVaultModel,"aggregate",()=>query([]));
  t.mock.method(SaasEventModel,"create",async (input:{tenantId:string;actorUserId:string;action:string})=>{assert.equal(input.tenantId,a.id);assert.equal(input.actorUserId,actor);events.push(input.action);return input;});
  t.mock.method(storageVaultIO,"list",async (tenant:{id:string})=>({rows:tenant.id===a.id&&original?[original]:[],at:old}));
  t.mock.method(storageVaultIO,"current",async (_asset:CloudAsset,tenant:{id:string})=>tenant.id===a.id?original:null);
  t.mock.method(storageVaultIO,"open",async (_asset:CloudAsset,tenant:{id:string})=>{assert.equal(tenant.id,a.id);assert.ok(original);return Readable.from(content);});
  t.mock.method(storageVaultIO,"referenced",async()=>referenced);
  t.mock.method(storageVaultIO,"remove",async()=>{removes++;original=null;});
  t.mock.method(storageVaultIO,"upload",async (_asset:CloudAsset,tenant:{id:string},buffer:Buffer)=>{assert.equal(tenant.id,a.id);assert.deepEqual(buffer,content);assert.equal(original,null);uploads++;original={...asset,assetId:"restored",version:2};return original;});
  t.mock.method(storageVaultIO,"bucket",()=>({
    openUploadStreamWithId(id:unknown,_name:string,options:{metadata:Record<string,unknown>}){const chunks:Buffer[]=[];return new Writable({write(chunk,_encoding,done){chunks.push(Buffer.from(chunk));done();},final(done){copies.set(String(id),{data:Buffer.concat(chunks),metadata:options.metadata});done();}});},
    openDownloadStream(id:unknown){return Readable.from(copies.get(String(id))!.data);},
    find(filter:{_id:unknown;"metadata.tenantId":string;"metadata.vaultKey":string}){const value=copies.get(String(filter._id));return {hasNext:async()=>!!value&&value.metadata.tenantId===filter["metadata.tenantId"]&&value.metadata.vaultKey===filter["metadata.vaultKey"]};},
    delete:async(id:unknown)=>{copies.delete(String(id));},
  }));
  const reason="Opération de recette", version=fileRevision(asset);
  await assert.rejects(changeCompanyFile(b,asset.key,actor,"archive",reason,version),{code:"VAULT_NOT_FOUND"});
  await assert.rejects(changeCompanyFile(a,asset.key,actor,"archive",reason,"f".repeat(64)),{code:"VAULT_CHANGED"});
  await changeCompanyFile(a,asset.key,actor,"archive",reason,version);assert.equal(record!.state,"ARCHIVED");
  mongoMiB=1;
  await assert.rejects(changeCompanyFile(a,asset.key,actor,"backup",reason,version),{code:"STORAGE_QUOTA_EXCEEDED"});
  assert.equal(copies.size,0);assert.equal(record!.state,"ARCHIVED");mongoMiB=null;
  await changeCompanyFile(a,asset.key,actor,"backup",reason,version);assert.equal(copies.size,1);assert.ok(record!.fileId);assert.equal([...copies.values()][0]!.data.includes(content),false);
  await assert.rejects(changeCompanyFile(a,asset.key,actor,"delete",reason,version,"SUPPRIMER"),{code:"VAULT_REFERENCED"});assert.equal(removes,0);
  referenced=false;await changeCompanyFile(a,asset.key,actor,"delete",reason,version,"SUPPRIMER");assert.equal(record!.state,"TRASHED");assert.equal(removes,1);assert.equal(copies.size,1);
  const copy=await downloadCompanyFile(a,asset.key,actor,reason,version,true);const received:Buffer[]=[];for await(const chunk of copy.stream)received.push(Buffer.from(chunk));assert.deepEqual(Buffer.concat(received),content);copy.release();
  cloudMiB=1;
  await assert.rejects(changeCompanyFile(a,asset.key,actor,"restore",reason,version,"RESTAURER"),{code:"STORAGE_QUOTA_EXCEEDED"});
  assert.equal(uploads,0);assert.equal(record!.state,"TRASHED");cloudMiB=null;
  await changeCompanyFile(a,asset.key,actor,"restore",reason,version,"RESTAURER");assert.equal(record!.state,"ACTIVE");assert.equal(uploads,1);assert.equal(record!.asset.version,2);
  assert.ok(events.includes("STORAGE_FILE_DELETE_COMPLETED"));assert.ok(events.includes("STORAGE_FILE_RESTORE_COMPLETED"));
});
