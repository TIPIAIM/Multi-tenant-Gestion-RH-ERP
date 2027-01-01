import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { Types, type PipelineStage } from "mongoose";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";
import { SaasBillingModel } from "../src/modules/saas/saas.models.js";
import { SaasSupportTicketModel, SaasSupportMessageModel, SaasRelationshipModel } from "../src/modules/saas/saas-crm.models.js";
import { SaasAlertReceiptModel } from "../src/modules/saas/saas-alerts.models.js";
import { SaasPlatformSettingsModel } from "../src/modules/saas/saas-platform-settings.model.js";
import { alertCandidatePipeline, alertListPipeline, alertReadStages, storageAlertStages } from "../src/modules/saas/saas-alerts.service.js";
import { ResourceUsageSnapshotModel } from "../src/modules/saas/saas-resource-usage.service.js";
import { alertStateSchema, alertsQuerySchema, alertWindows } from "../src/modules/saas/saas-alerts.policy.js";
import { saasAlertsRouter } from "../src/modules/saas/saas-alerts.routes.js";

const oid = (character: string) => new Types.ObjectId(character.repeat(24));
const ownerTenant = oid("1"), owner = oid("2"), otherOwner = oid("3"), client = oid("4"), customer = oid("5"), internal = oid("6"), bill = oid("7");
const key = "PAYMENT:" + bill + ":PAYMENT_DECLARED:2";
const forged = "PAYMENT:" + oid("8") + ":PAYMENT_DECLARED:2";
const now = new Date("2026-12-30T14:30:00.000Z");

test("commercial alert windows respect UTC calendar follow-ups and exact payment and renewal thresholds", () => {
  const windows = alertWindows(now);
  assert.equal(windows.renewalEnd.toISOString(), "2027-01-29T14:30:00.000Z");
  assert.equal(windows.renewalUrgent.toISOString(), "2027-01-06T14:30:00.000Z");
  assert.equal(windows.renewalImminent.toISOString(), "2026-12-31T14:30:00.000Z");
  assert.equal(windows.pendingStart.toISOString(), "2026-12-23T14:30:00.000Z");
  assert.equal(windows.pendingUrgent.toISOString(), "2026-11-30T14:30:00.000Z");
  assert.equal(windows.followupDueEnd.toISOString(), "2026-12-31T00:00:00.000Z");
  assert.equal(windows.followupEnd.toISOString(), "2027-01-07T00:00:00.000Z");
});

test("alert queries and read requests forbid arbitrary filters, excessive pages and forged fields", () => {
  assert.equal(alertsQuerySchema.safeParse({ page: "10001" }).success, false);
  assert.equal(alertsQuerySchema.safeParse({ tenantId: String(client) }).success, false);
  assert.equal(alertsQuerySchema.safeParse({ kind: "UNKNOWN" }).success, false);
  assert.equal(alertStateSchema.safeParse({ keys: [key], read: true, userId: String(otherOwner) }).success, false);
  assert.equal(alertStateSchema.safeParse({ keys: ["not-an-event"], read: true }).success, false);
  assert.equal(alertStateSchema.safeParse({ keys: Array(26).fill(key), read: true }).success, false);
  assert.deepEqual(alertStateSchema.parse({ keys: [key, key], read: true }).keys, [key]);
});

test("all alert candidate sources constrain commercial tenants, use current statuses and versioned keys", () => {
  const pipeline = alertCandidatePipeline(now, [ownerTenant, internal]);
  const initial = pipeline[0] as PipelineStage.Match;
  assert.deepEqual(initial.$match._id, { $nin: [ownerTenant, internal] });
  assert.equal(initial.$match.status, "ACTIVE");
  assert.deepEqual(initial.$match.saasInternal, { $ne: true });
  assert.ok(JSON.stringify(initial.$match.$expr).includes("saasLicense.startsAt"));
  assert.ok(JSON.stringify(pipeline[1]).includes("RENEWAL_24H"));
  const unionStages = pipeline.filter((stage): stage is PipelineStage.UnionWith => "$unionWith" in stage);
  const unions = unionStages.map(stage => stage.$unionWith as { coll: string; pipeline: PipelineStage[] });
  assert.deepEqual(unions.map(stage => stage.coll), [SaasBillingModel.collection.name, SaasSupportTicketModel.collection.name, SaasRelationshipModel.collection.name, SaasRelationshipModel.collection.name]);
  for (const union of unions) {
    const match = union.pipeline[0] as PipelineStage.Match;
    assert.deepEqual(match.$match.tenantId, { $nin: [ownerTenant, internal] });
    const lookup = union.pipeline.find(stage => "$lookup" in stage) as PipelineStage.Lookup;
    assert.equal(lookup.$lookup.from, TenantModel.collection.name);
    assert.deepEqual((lookup.$lookup.pipeline?.[0] as PipelineStage.Match).$match, { _id: { $nin: [ownerTenant, internal] }, status: "ACTIVE", saasInternal: { $ne: true } });
  }
  const billing = unions[0]!.pipeline[0] as PipelineStage.Match;
  assert.equal(billing.$match.open, true);
  assert.deepEqual(billing.$match.$or, [{ status: "DECLARED" }, { status: "PENDING", createdAt: { $lte: alertWindows(now).pendingStart } }]);
  const ticket = unions[1]!.pipeline;
  const latest = (ticket.find(stage => "$lookup" in stage && stage.$lookup.from === SaasSupportMessageModel.collection.name) as PipelineStage.Lookup).$lookup;
  assert.deepEqual(latest.let, { ticket: "$_id", tenant: "$tenantId" });
  assert.deepEqual((latest.pipeline?.[0] as PipelineStage.Match).$match.$expr, { $and: [{ $eq: ["$ticketId", "$$ticket"] }, { $eq: ["$tenantId", "$$tenant"] }] });
  assert.ok(ticket.some(stage => "$match" in stage && stage.$match["latest.author"] === "CUSTOMER"));
  assert.ok(JSON.stringify(unions[3]).includes("relationChangedAt"));
  assert.ok(JSON.stringify(pipeline).includes("RENEWAL_EXPIRED"));
});

test("read joins are recipient-scoped and counts, search and page selection are database-side", () => {
  const recipient = { tenantId: ownerTenant, userId: owner };
  const stage = alertReadStages(recipient)[0] as PipelineStage.Lookup;
  assert.deepEqual((stage.$lookup.pipeline?.[0] as PipelineStage.Match).$match, {
    recipientTenantId: ownerTenant, recipientUserId: owner, $expr: { $eq: ["$eventKey", "$$key"] },
  });
  const pipeline = alertListPipeline(now, [ownerTenant], recipient, alertsQuerySchema.parse({ kind: "PAYMENT", state: "UNREAD", q: "a.*", page: "2" }));
  const facet = pipeline.at(-1) as PipelineStage.Facet;
  assert.equal((facet.$facet.items?.[0] as PipelineStage.Match).$match.read, false);
  assert.equal((facet.$facet.items?.[0] as PipelineStage.Match).$match.kind, "PAYMENT");
  assert.equal((facet.$facet.items?.[0] as PipelineStage.Match).$match.$or[0].companyName.$regex, "a\\.\\*");
  assert.deepEqual(facet.$facet.items?.slice(-2), [{ $skip: 25 }, { $limit: 25 }]);
  const summary = alertListPipeline(now, [], recipient, alertsQuerySchema.parse({ summary: "1" })).at(-1) as PipelineStage.Facet;
  assert.deepEqual(Object.keys(summary.$facet), ["counts"]);
  assert.ok(SaasAlertReceiptModel.schema.indexes().some(([fields, options]) =>
    fields.recipientTenantId === 1 && fields.recipientUserId === 1 && fields.eventKey === 1 && options.unique));
});

test("storage alerts are owner-only, join current quota and accept only recent complete persisted measurements", () => {
  const stages = storageAlertStages(now,[ownerTenant,internal]);
  assert.deepEqual((stages[0] as PipelineStage.Match).$match, {_id:"latest-v1","snapshot.version":1});
  const freshness = (stages[3] as PipelineStage.Match).$match;
  assert.equal(freshness["source.state"],"OK");
  assert.equal(freshness["source.asOf"].$gte,new Date(now.getTime()-3600000).toISOString());
  const text = JSON.stringify(stages);for(const token of ["extraMongoMiB","extraCloudMiB","STORAGE_70","STORAGE_85","STORAGE_95","STORAGE_EXCEEDED","plan.revision","override.revision","tenantId","saasInternal"]) assert.ok(text.includes(token),token);
  assert.equal(alertCandidatePipeline(now,[ownerTenant],false).some(stage=>"$unionWith" in stage && typeof stage.$unionWith !== "string" && stage.$unionWith.coll===ResourceUsageSnapshotModel.collection.name),false);
  assert.equal(alertCandidatePipeline(now,[ownerTenant],true).some(stage=>"$unionWith" in stage && typeof stage.$unionWith !== "string" && stage.$unionWith.coll===ResourceUsageSnapshotModel.collection.name),true);
  assert.equal(alertsQuerySchema.parse({kind:"STORAGE"}).kind,"STORAGE");
  assert.equal(alertStateSchema.safeParse({keys:[`STORAGE:${client}:MONGO:STORAGE_95:${bill}:1:0`],read:true}).success,true);
});

test("commercial alert HTTP: only operators, per-user read state, no writes for stale/forged keys", async t => {
  const prev = process.env.SAAS_OPERATOR_ACCOUNTS;
  process.env.SAAS_OPERATOR_ACCOUNTS = [owner, otherOwner].map(id => ownerTenant + ":" + id).join(",");
  t.after(() => { if (prev === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = prev; });
  t.mock.method(TenantModel, "distinct", () => ({ exec: async () => [internal] }));
  t.mock.method(SaasPlatformSettingsModel, "findById", () => ({ session: () => ({ lean: () => ({ exec: async () => null }) }) }));
  const writeFilters: Record<string, unknown>[] = [];
  const deleteFilters: Record<string, unknown>[] = [];
  const receipts = new Set<string>();
  t.mock.method(TenantModel, "aggregate", (pipeline: PipelineStage[]) => {
    const last = pipeline.at(-1);
    let value: unknown;
    if (last && "$facet" in last) {
      const readJoin = pipeline.find(stage => "$lookup" in stage && stage.$lookup.from === SaasAlertReceiptModel.collection.name) as PipelineStage.Lookup;
      const match = (readJoin.$lookup.pipeline?.[0] as PipelineStage.Match).$match;
      const read = receipts.has(String(match.recipientUserId) + ":" + key);
      assert.equal(String(match.recipientTenantId), String(ownerTenant));
      value = [{ counts: [{ _id: "PAYMENT", total: 1, unread: read ? 0 : 1, urgent: read ? 0 : 1 }],
        total: [{ value: 1 }], items: [{ eventKey: key, kind: "PAYMENT", read }] }];
    } else {
      const match = pipeline.at(-2) as PipelineStage.Match;
      value = match.$match.eventKey.$in.includes(key) ? [{ eventKey: key }] : [];
    }
    const query = { allowDiskUse: () => query, option: () => query, exec: async () => value };
    return query;
  });
  t.mock.method(SaasAlertReceiptModel, "updateOne", (filter: Record<string, unknown>, update: { $setOnInsert: Record<string, unknown> }, options: { upsert: boolean }) => {
    assert.equal(options.upsert, true);
    assert.equal(String(filter.recipientTenantId), String(ownerTenant));
    assert.equal(update.$setOnInsert.eventKey, key);
    writeFilters.push(filter);
    receipts.add(String(filter.recipientUserId) + ":" + filter.eventKey);
    return { exec: async () => ({ acknowledged: true }) };
  });
  t.mock.method(SaasAlertReceiptModel, "deleteMany", (filter: Record<string, unknown>) => {
    deleteFilters.push(filter);
    receipts.delete(String(filter.recipientUserId) + ":" + key);
    return { exec: async () => ({ acknowledged: true }) };
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const as = req.header("x-test-role");
    const op = as === "owner" || as === "otherOwner" || as === "agent";
    Object.assign(req, { auth: { tenantId: String(op ? ownerTenant : client), userId: String(as === "otherOwner" ? otherOwner : op ? owner : customer), role: as === "agent" ? "AGENT" : "TENANT_ADMIN" } });
    next();
  });
  app.use("/alerts", saasAlertsRouter);
  app.use((error: { statusCode?: number; status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(error.statusCode ?? error.status ?? 400).json({ error: true }));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => server.close());
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port + "/alerts";
  const get = (as: string, suffix = "") => fetch(url + suffix, { headers: { "x-test-role": as } });
  const post = (as: string, body: unknown) => fetch(url + "/state", { method: "POST", headers: { "x-test-role": as, "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await get("client")).status, 403);
  assert.equal((await get("agent")).status, 403);
  assert.equal((await post("client", { keys: [key], read: true })).status, 403);
  assert.equal((await get("owner", "?tenantId=" + client)).status, 400);
  const initial = await get("owner"); assert.equal(initial.status, 200);
  assert.equal(initial.headers.get("cache-control"), "private, no-store");
  assert.equal((await initial.json() as { data: { unread: number } }).data.unread, 1);
  const invalid = await post("owner", { keys: [forged], read: true });
  assert.deepEqual((await invalid.json() as { data: unknown }).data, { matched: 0, skipped: 1 });
  assert.equal(writeFilters.length, 0);
  assert.equal((await post("owner", { keys: [key], read: true, recipientUserId: String(otherOwner) })).status, 400);
  assert.equal((await post("owner", { keys: [key, key], read: true })).status, 200);
  assert.equal(writeFilters.length, 1);
  assert.equal(String(writeFilters[0]?.recipientUserId), String(owner));
  assert.equal((await (await get("owner")).json() as { data: { unread: number } }).data.unread, 0);
  assert.equal((await (await get("otherOwner")).json() as { data: { unread: number } }).data.unread, 1);
  assert.equal((await post("owner", { keys: [key], read: false })).status, 200);
  assert.equal(String(deleteFilters[0]?.recipientUserId), String(owner));
  assert.equal((await (await get("owner")).json() as { data: { unread: number } }).data.unread, 1);
});
