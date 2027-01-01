import { Types, type PipelineStage } from "mongoose";
import type { z } from "zod";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasBillingModel } from "./saas.models.js";
import { SaasRelationshipModel, SaasSupportTicketModel, SaasSupportMessageModel } from "./saas-crm.models.js";
import { SaasAlertReceiptModel } from "./saas-alerts.models.js";
import { getPlatformSettings } from "./saas-platform-settings.model.js";
import { hiddenAlertVariants } from "./saas-platform-settings.policy.js";
import { ALERT_PAGE_SIZE, alertKinds, alertWindows, type AlertKind, type alertsQuerySchema } from "./saas-alerts.policy.js";
import { operatorAccounts } from "./saas-policy.js";
import { literalSearch } from "./saas-crm.policy.js";
import { SaasContractModel } from "./saas-contracts.model.js";
import { renewalWindows } from "./saas-contract-renewals.policy.js";
import { QUOTA_FRESH_MS, StorageQuotaModel } from "./saas-storage-quota.js";
import { ResourceUsageSnapshotModel } from "./saas-resource-usage.service.js";

type Stage = Exclude<PipelineStage, PipelineStage.Out | PipelineStage.Merge>;
export type AlertRecipient = { tenantId: Types.ObjectId; userId: Types.ObjectId };
export type AlertVariant = "RENEWAL_30" | "RENEWAL_7" | "RENEWAL_24H" | "RENEWAL_EXPIRED" | "PAYMENT_7" | "PAYMENT_30" | "PAYMENT_DECLARED"
  | "SUPPORT_CUSTOMER" | "FOLLOWUP_DUE" | "FOLLOWUP_UPCOMING" | "AT_RISK" | "NON_RENEWAL" | "CONTRACT_30" | "CONTRACT_7" | "CONTRACT_TODAY" | "CONTRACT_EXPIRED"
  | "STORAGE_70" | "STORAGE_85" | "STORAGE_95" | "STORAGE_EXCEEDED";
export interface CommercialAlert {
  eventKey: string; kind: AlertKind; variant: AlertVariant; severity: 1 | 2 | 3; date: Date; companyName: string;
  target: { area: "clients" | "relationships" | "support" | "contracts" | "storage"; id: string }; read: boolean; reference?: string; amountGnf?: number; topic?: string; storagePercent?: number; storageLimitMiB?: number;
}

const epoch = (value: string) => ({ $toString: { $toLong: value } });
const variantVersion = (...parts: unknown[]) => ({ $concat: ["$variant", ":", ...parts] });
const projection = (kind: AlertKind, area: CommercialAlert["target"]["area"], target: string, version: unknown, extra: Record<string, unknown> = {}): Stage => ({
  $project: {
    _id: 0, eventKey: { $concat: [kind + ":", { $toString: "$_id" }, ":", version] },
    kind: { $literal: kind }, variant: 1, severity: 1, date: 1, companyName: 1,
    target: { area: { $literal: area }, id: { $toString: target } }, ...extra,
  },
});
const union = (coll: string, pipeline: Stage[]): Stage => ({ $unionWith: { coll, pipeline } });
const customerFilter = (excluded: Types.ObjectId[]) => ({ _id: { $nin: excluded }, status: "ACTIVE", saasInternal: { $ne: true } });

// Never include internal/operator or inactive tenants in linked notifications.
// Unlinked prospect follow-ups may remain in the owner's private CRM.
function customerStages(excluded: Types.ObjectId[], allowProspect = false): Stage[] {
  return [
    { $lookup: { from: TenantModel.collection.name, localField: "tenantId", foreignField: "_id", as: "alertTenant",
      pipeline: [{ $match: customerFilter(excluded) }, { $project: { _id: 0, name: 1 } }] } },
    { $match: allowProspect ? { $or: [{ tenantId: null }, { "alertTenant.0": { $exists: true } }] } : { "alertTenant.0": { $exists: true } } },
    { $set: { companyName: { $ifNull: [{ $arrayElemAt: ["$alertTenant.name", 0] }, "$companyName"] } } },
  ];
}
export async function excludedAlertTenants() {
  const internal = await TenantModel.distinct("_id", { saasInternal: true }).exec();
  return [...new Set([...internal.map(String), ...operatorAccounts().map(account => account.split(":")[0]!)])].map(value => new Types.ObjectId(value));
}

// Use only the last durable, complete measurement; ordinary alert polling must
// never trigger a MongoDB inventory or a Cloudinary API request. Current plans
// and exceptions are joined at read time, so a capacity change takes effect
// immediately. Paused customers still consume resources. Internal accounts do not.
export function storageAlertStages(now: Date, excluded: Types.ObjectId[]): Stage[] {
  const source = (key: "mongo" | "cloud", kind: "MONGO" | "CLOUD") => ({ kind, state: `$snapshot.${key}.state`, asOf: `$snapshot.${key}.snapshot.asOf`, rows: `$snapshot.${key}.snapshot.rows` });
  const select = (mongo: string, cloud: string) => ({ $cond: [{ $eq: ["$source.kind", "MONGO"] }, mongo, cloud] });
  const overrideLimit = { $ifNull: [select("$override.mongoMiB", "$override.cloudMiB"), null] };
  const planLimit = { $ifNull: [select("$plan.mongoMiB", "$plan.cloudMiB"), null] };
  const bonus = { $ifNull: [select("$override.extraMongoMiB", "$override.extraCloudMiB"), 0] };
  const custom = { $and: [{ $ne: ["$override", null] }, { $ne: [{ $ifNull: ["$override.inherit", false] }, true] }] };
  const objectId = (value: unknown) => ({ $convert: { input: value, to: "objectId", onError: null, onNull: null } });
  const revision = (field: string) => ({ $toString: { $ifNull: [field, 0] } });
  return [
    { $match: { _id: "latest-v1", "snapshot.version": 1 } },
    { $project: { _id: 0, source: [source("mongo", "MONGO"), source("cloud", "CLOUD")] } },
    { $unwind: "$source" },
    { $match: { "source.state": "OK", "source.asOf": { $gte: new Date(now.getTime() - QUOTA_FRESH_MS).toISOString(), $lte: new Date(now.getTime() + 60_000).toISOString() } } },
    { $unwind: "$source.rows" },
    { $set: { tenantId: objectId({ $arrayElemAt: ["$source.rows", 0] }), volume: { $arrayElemAt: ["$source.rows", 1] } } },
    { $match: { tenantId: { $type: "objectId", $nin: excluded }, "volume.bytes": { $type: "number", $gte: Math.ceil(.7 * 1024 ** 2) } } },
    { $lookup: { from: TenantModel.collection.name, localField: "tenantId", foreignField: "_id", as: "tenant", pipeline: [{ $match: { _id: { $nin: excluded }, saasInternal: { $ne: true } } }, { $project: { name: 1, saasLicense: 1 } }] } },
    { $unwind: "$tenant" },
    { $set: { planId: { $cond: [{ $eq: ["$tenant.saasLicense.kind", "PAID"] }, objectId("$tenant.saasLicense.planId"), null] } } },
    { $lookup: { from: StorageQuotaModel.collection.name, localField: "tenantId", foreignField: "targetId", as: "override", pipeline: [{ $match: { scope: "TENANT" } }, { $limit: 1 }] } },
    { $lookup: { from: StorageQuotaModel.collection.name, localField: "planId", foreignField: "targetId", as: "plan", pipeline: [{ $match: { scope: "PLAN" } }, { $limit: 1 }] } },
    { $set: { override: { $ifNull: [{ $arrayElemAt: ["$override", 0] }, null] }, plan: { $ifNull: [{ $arrayElemAt: ["$plan", 0] }, null] } } },
    { $set: { storageLimitMiB: { $cond: [custom, overrideLimit, { $cond: [{ $eq: [planLimit, null] }, null, { $add: [planLimit, bonus] }] }] } } },
    { $match: { storageLimitMiB: { $type: "number", $gte: 1 } } },
    { $set: { storagePercent: { $multiply: [{ $divide: ["$volume.bytes", { $multiply: ["$storageLimitMiB", 1024 ** 2] }] }, 100] }, date: { $convert: { input: "$source.asOf", to: "date", onError: null, onNull: null } } } },
    { $match: { storagePercent: { $gte: 70 }, date: { $type: "date" } } },
    { $set: { variant: { $cond: [{ $gte: ["$storagePercent", 100] }, "STORAGE_EXCEEDED", { $cond: [{ $gte: ["$storagePercent", 95] }, "STORAGE_95", { $cond: [{ $gte: ["$storagePercent", 85] }, "STORAGE_85", "STORAGE_70"] }] }] }, severity: { $cond: [{ $gte: ["$storagePercent", 95] }, 3, { $cond: [{ $gte: ["$storagePercent", 85] }, 2, 1] }] } } },
    { $project: { _id: 0, eventKey: { $concat: ["STORAGE:", { $toString: "$tenantId" }, ":", "$source.kind", ":", "$variant", ":", { $ifNull: [{ $toString: "$planId" }, "none"] }, ":", revision("$plan.revision"), ":", revision("$override.revision")] },
      kind: { $literal: "STORAGE" }, variant: 1, severity: 1, date: 1, companyName: "$tenant.name", target: { area: { $literal: "storage" }, id: { $toString: "$tenantId" } },
      topic: { $cond: [{ $eq: ["$source.kind", "MONGO"] }, "MongoDB", "Cloudinary"] }, storagePercent: 1, storageLimitMiB: 1 } },
  ];
}

// All five sources are calculated from current records; no duplicate scheduler jobs or stored payment claims.
export function alertCandidatePipeline(now: Date, excluded: Types.ObjectId[], includeContracts = false): Stage[] {
  const windows = alertWindows(now);
  const scope = { tenantId: { $nin: excluded } };
  const renewalExpired = { $lte: ["$saasLicense.endsAt", now] };
  const renewalSoon = { $lte: ["$saasLicense.endsAt", windows.renewalUrgent] };
  const renewalImminent = { $lte: ["$saasLicense.endsAt", windows.renewalImminent] };
  const pendingDeclared = { $eq: ["$status", "DECLARED"] };
  const pendingLong = { $lte: ["$createdAt", windows.pendingUrgent] };
  const due = { $lt: ["$nextFollowUpAt", windows.followupDueEnd] };
  const contractWindow = renewalWindows(now);
  return [
    { $match: { ...customerFilter(excluded), "saasLicense.kind": { $in: ["TRIAL", "PAID"] }, "saasLicense.suspended": { $ne: true },
      "saasLicense.endsAt": { $type: "date", $lte: windows.renewalEnd },
      // A zero-duration registration placeholder is not an expired trial.
      $expr: { $not: [{ $and: [
        { $eq: ["$saasLicense.kind", "TRIAL"] },
        { $eq: [{ $ifNull: ["$saasLicense.planId", ""] }, ""] },
        { $eq: ["$saasLicense.maxUsers", 1] }, { $eq: ["$saasLicense.graceDays", 0] },
        { $eq: ["$saasLicense.startsAt", "$saasLicense.endsAt"] },
      ] }] },
    } },
    { $set: { companyName: "$name", date: "$saasLicense.endsAt",
      variant: { $cond: [renewalExpired, "RENEWAL_EXPIRED", { $cond: [renewalImminent, "RENEWAL_24H", { $cond: [renewalSoon, "RENEWAL_7", "RENEWAL_30"] }] }] },
      severity: { $cond: [{ $or: [renewalExpired, renewalImminent] }, 3, { $cond: [renewalSoon, 2, 1] }] } } },
    projection("RENEWAL", "clients", "$_id", variantVersion(epoch("$date"))),
    union(SaasBillingModel.collection.name, [
      { $match: { ...scope, open: true, $or: [{ status: "DECLARED" }, { status: "PENDING", createdAt: { $lte: windows.pendingStart } }] } },
      ...customerStages(excluded),
      { $set: { date: { $cond: [pendingDeclared, { $ifNull: ["$declaredAt", "$createdAt"] }, "$createdAt"] },
        variant: { $cond: [pendingDeclared, "PAYMENT_DECLARED", { $cond: [pendingLong, "PAYMENT_30", "PAYMENT_7"] }] },
        severity: { $cond: [pendingDeclared, 3, { $cond: [pendingLong, 2, 1] }] } } },
      projection("PAYMENT", "clients", "$tenantId", variantVersion({ $toString: { $ifNull: ["$revision", 0] } }), { reference: 1, amountGnf: 1 }),
    ]),
    union(SaasSupportTicketModel.collection.name, [
      { $match: { ...scope, status: { $in: ["OPEN", "IN_PROGRESS"] } } },
      ...customerStages(excluded),
      // Only the latest customer message creates a notification. A support reply removes it.
      { $lookup: { from: SaasSupportMessageModel.collection.name, as: "latest", let: { ticket: "$_id", tenant: "$tenantId" },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ["$ticketId", "$$ticket"] }, { $eq: ["$tenantId", "$$tenant"] }] } } },
          { $sort: { createdAt: -1, _id: -1 } }, { $limit: 1 }, { $project: { author: 1, createdAt: 1 } },
        ] } },
      { $unwind: "$latest" }, { $match: { "latest.author": "CUSTOMER" } },
      { $set: { date: "$latest.createdAt", variant: "SUPPORT_CUSTOMER",
        severity: { $cond: [{ $eq: ["$priority", "HIGH"] }, 3, 2] }, topic: "$subject" } },
      projection("SUPPORT", "support", "$_id", { $toString: "$latest._id" }, { reference: 1, topic: 1 }),
    ]),
    union(SaasRelationshipModel.collection.name, [
      { $match: { ...scope, stage: { $ne: "LOST" }, nextFollowUpAt: { $type: "date", $lt: windows.followupEnd } } },
      ...customerStages(excluded, true),
      { $set: { date: "$nextFollowUpAt", variant: { $cond: [due, "FOLLOWUP_DUE", "FOLLOWUP_UPCOMING"] }, severity: { $cond: [due, 2, 1] } } },
      projection("FOLLOWUP", "relationships", "$_id", variantVersion(epoch("$date"))),
    ]),
    union(SaasRelationshipModel.collection.name, [
      { $match: { ...scope, stage: "LINKED", relation: { $in: ["AT_RISK", "NON_RENEWAL"] } } },
      ...customerStages(excluded),
      { $set: { date: { $ifNull: ["$relationChangedAt", "$createdAt"] }, variant: "$relation",
        severity: { $cond: [{ $eq: ["$relation", "NON_RENEWAL"] }, 3, 2] } } },
      projection("RISK", "relationships", "$_id", variantVersion(epoch("$date"))),
    ]),
    ...(includeContracts ? [union(SaasContractModel.collection.name, [
      { $match: { ...scope, status: "PUBLISHED", publishedAt: { $type: "date" }, endsOn: { $type: "string", $lte: contractWindow.horizon } } },
      { $project: { tenantId: 1, endsOn: 1, reference: 1, title: 1 } },
      ...customerStages(excluded),
      { $set: { date: { $dateFromString: { dateString: "$endsOn", format: "%Y-%m-%d", timezone: "UTC" } }, topic: "$title",
        variant: { $cond: [{ $lt: ["$endsOn", contractWindow.today] }, "CONTRACT_EXPIRED", { $cond: [{ $eq: ["$endsOn", contractWindow.today] }, "CONTRACT_TODAY", { $cond: [{ $lte: ["$endsOn", contractWindow.week] }, "CONTRACT_7", "CONTRACT_30"] }] }] },
        severity: { $cond: [{ $lte: ["$endsOn", contractWindow.today] }, 3, { $cond: [{ $lte: ["$endsOn", contractWindow.week] }, 2, 1] }] } } },
      projection("CONTRACT", "contracts", "$_id", variantVersion(epoch("$date")), { reference: 1, topic: 1 }),
    ]), union(ResourceUsageSnapshotModel.collection.name, storageAlertStages(now, excluded))] : []),
  ];
}

export function alertReadStages(recipient: AlertRecipient): Stage[] {
  return [
    { $lookup: { from: SaasAlertReceiptModel.collection.name, as: "receipt", let: { key: "$eventKey" }, pipeline: [
      { $match: { recipientTenantId: recipient.tenantId, recipientUserId: recipient.userId, $expr: { $eq: ["$eventKey", "$$key"] } } },
      { $limit: 1 }, { $project: { _id: 1 } },
    ] } },
    { $set: { read: { $gt: [{ $size: "$receipt" }, 0] } } },
    { $unset: "receipt" },
  ];
}
type Query = z.infer<typeof alertsQuerySchema>;
type Counts = { _id: AlertKind; total: number; unread: number; urgent: number };
type Facet = { counts: Counts[]; total?: { value: number }[]; items?: CommercialAlert[] };
export function alertListPipeline(now: Date, excluded: Types.ObjectId[], recipient: AlertRecipient, input: Query, includeContracts = false, hidden: string[] = []): PipelineStage[] {
  const filter = {
    ...(input.kind !== "ALL" ? { kind: input.kind } : {}),
    ...(input.state !== "ALL" ? { read: input.state === "READ" } : {}),
    ...(input.q ? { $or: ["companyName", "reference", "topic"].map(key => ({ [key]: { $regex: literalSearch(input.q), $options: "i" } })) } : {}),
  };
  const counts: PipelineStage.FacetPipelineStage[] = [
    { $group: { _id: "$kind", total: { $sum: 1 }, unread: { $sum: { $cond: ["$read", 0, 1] } },
      urgent: { $sum: { $cond: [{ $and: [{ $eq: ["$severity", 3] }, { $eq: ["$read", false] }] }, 1, 0] } } } },
  ];
  const facets: Record<string, PipelineStage.FacetPipelineStage[]> = { counts };
  if (input.summary !== "1") {
    facets.total = [{ $match: filter }, { $count: "value" }];
    facets.items = [{ $match: filter }, { $sort: { read: 1, severity: -1, date: 1, eventKey: 1 } },
      { $skip: (input.page - 1) * ALERT_PAGE_SIZE }, { $limit: ALERT_PAGE_SIZE }];
  }
  return [...alertCandidatePipeline(now, excluded, includeContracts), ...(hidden.length ? [{ $match: { variant: { $nin: hidden } } }] : []), ...alertReadStages(recipient), { $facet: facets }];
}

export async function getCommercialAlerts(recipient: AlertRecipient, input: Query, now = new Date(), includeContracts = false) {
  const [excluded, configuration] = await Promise.all([excludedAlertTenants(), getPlatformSettings()]);
  const [result] = await TenantModel.aggregate<Facet>(alertListPipeline(now, excluded, recipient, input, includeContracts, hiddenAlertVariants(configuration.alerts)))
    .allowDiskUse(true).option({ maxTimeMS: 8000 }).exec();
  const counts = alertKinds.map(kind => {
    const row = result?.counts.find(item => item._id === kind);
    return { kind, total: row?.total ?? 0, unread: row?.unread ?? 0, urgent: row?.urgent ?? 0 };
  });
  const active = counts.reduce((sum, row) => sum + row.total, 0);
  return { counts, active, unread: counts.reduce((sum, row) => sum + row.unread, 0),
    urgent: counts.reduce((sum, row) => sum + row.urgent, 0), items: result?.items ?? [],
    total: input.summary === "1" ? active : result?.total?.[0]?.value ?? 0, page: input.page, limit: ALERT_PAGE_SIZE, asOf: now };
}

export async function setCommercialAlertState(recipient: AlertRecipient, keys: string[], read: boolean, now = new Date(), includeContracts = false) {
  const [excluded, configuration] = await Promise.all([excludedAlertTenants(), getPlatformSettings()]);
  const hidden = hiddenAlertVariants(configuration.alerts);
  // Do not store arbitrary/forged keys. Accept only live notifications visible to this operator.
  const rows = await TenantModel.aggregate<{ eventKey: string }>([
    ...alertCandidatePipeline(now, excluded, includeContracts), { $match: { eventKey: { $in: keys }, ...(hidden.length ? { variant: { $nin: hidden } } : {}) } }, { $project: { eventKey: 1 } },
  ]).allowDiskUse(true).option({ maxTimeMS: 8000 }).exec();
  const allowed = [...new Set(rows.map(row => row.eventKey))].filter(key => keys.includes(key));
  const scope = { recipientTenantId: recipient.tenantId, recipientUserId: recipient.userId };
  if (allowed.length && read) {
    await Promise.all(allowed.map(async eventKey => {
      const filter = { ...scope, eventKey };
      try {
        await SaasAlertReceiptModel.updateOne(filter, { $setOnInsert: { ...filter, readAt: now } }, { upsert: true }).exec();
      } catch (error) {
        // Concurrent "mark read" requests for the exact same recipient/event are idempotent.
        if ((error as { code?: number })?.code !== 11000) throw error;
      }
    }));
  } else if (allowed.length) {
    await SaasAlertReceiptModel.deleteMany({ ...scope, eventKey: { $in: allowed } }).exec();
  }
  return { matched: allowed.length, skipped: keys.length - allowed.length };
}
