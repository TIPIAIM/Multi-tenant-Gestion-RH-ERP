import type { PipelineStage } from "mongoose";
import type { z } from "zod";
import { checkDatabaseReadiness } from "../../config/database.js";
import { getCloudinaryConfig } from "../../config/env.js";
import { supervisionTelemetry, type PerformanceSample } from "../../core/supervision-telemetry.js";
import { getAuditCaptureStatus } from "../audit/audit.middleware.js";
import { SecurityAuditModel } from "../audit/audit.model.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { UserModel } from "../users/user.model.js";
import { AgentModel } from "../agents/agent.model.js";
import { AgentDocumentFileModel } from "../agent-documents/agent-document.model.js";
import { AuthSessionModel } from "../auth/auth-session.model.js";
import { FileDeletion } from "../files/files.model.js";
import { BackupArchive, BackupOperation } from "../backups/backup.model.js";
import { dueBackupDay, getBackupSchedulePolicy } from "../backups/backup.schedule.js";
import { isBackupConfigured } from "../backups/backup.service.js";
import { SaasEventModel } from "./saas.models.js";
import { excludedAlertTenants } from "./saas-alerts.service.js";
import { literalSearch } from "./saas-crm.policy.js";
import { SaasTechnicalIncident } from "./saas-supervision.model.js";
import { backupState, SUPERVISION_PAGE_SIZE as limit, type supervisionCompanyQuery, type supervisionIncidentQuery, type supervisionJournalQuery } from "./saas-supervision.policy.js";

const timeout = { maxTimeMS: 8000 };
let monitoring: Promise<void> | undefined;
/** Single in-flight probe and bounded, idempotent persistence of incident transitions only. */
export function observeSupervision(sample: PerformanceSample) {
  supervisionTelemetry.record(sample);
  if (monitoring) return;
  monitoring = (async () => {
    const result = await checkDatabaseReadiness();
    supervisionTelemetry.database(result.ready);
    if (!result.ready) return;
    const events = supervisionTelemetry.batch();
    if (!events.length) return;
    await SaasTechnicalIncident.bulkWrite(events.map(event => ({ updateOne: {
      filter: { _id: event._id }, update: { $setOnInsert: event }, upsert: true,
    } })), { ordered: false });
    supervisionTelemetry.acknowledge(new Set(events.map(e => e._id)));
  })().catch(() => { console.warn("[Supervision] Historique technique en attente."); }).finally(() => { monitoring = undefined; });
}
export async function drainSupervision() { await monitoring; }

const count = (condition: object) => ({ $sum: { $cond: [condition, 1, 0] } });
const recent = (now: Date, hours = 24) => new Date(now.getTime() - hours * 3600000);
const cloudConfigured = () => { try { getCloudinaryConfig(); return true; } catch { return false; } };
type AuditStats = { denied: number; errors: number };
type BackupStats = { failed: number; running: number; stale: number };
type StorageStats = { pending: number; retries: number; stale: number };
export async function getSupervisionOverview(now = new Date()) {
  const since = recent(now), stale = new Date(now.getTime() - 600000);
  const [database, security, backups, storage] = await Promise.allSettled([
    checkDatabaseReadiness(),
    SecurityAuditModel.aggregate<AuditStats>([{ $match: { occurredAt: { $gte: since }, outcome: { $in: ["DENIED", "ERROR"] } } },
      { $group: { _id: null, denied: count({ $eq: ["$outcome", "DENIED"] }), errors: count({ $eq: ["$outcome", "ERROR"] }) } }]).option(timeout).exec(),
    BackupOperation.aggregate<BackupStats>([{ $match: { $or: [{ status: "RUNNING" }, { status: "FAILED", updatedAt: { $gte: since } }] } },
      { $group: { _id: null, failed: count({ $eq: ["$status", "FAILED"] }), running: count({ $eq: ["$status", "RUNNING"] }),
        stale: count({ $and: [{ $eq: ["$status", "RUNNING"] }, { $lt: [{ $ifNull: ["$heartbeatAt", new Date(0)] }, stale] }] }) } }]).option(timeout).exec(),
    FileDeletion.aggregate<StorageStats>([{ $match: { state: { $in: ["PENDING", "RUNNING"] } } },
      { $group: { _id: null, pending: { $sum: 1 }, retries: count({ $gte: ["$attempts", 1] }),
        stale: count({ $and: [{ $eq: ["$state", "RUNNING"] }, { $lt: [{ $ifNull: ["$leaseUntil", new Date(0)] }, now] }] }) } }]).option(timeout).exec(),
  ]);
  const runtime = supervisionTelemetry.overview(), capture = getAuditCaptureStatus();
  const securityStats = security.status === "fulfilled" ? security.value[0] ?? { denied: 0, errors: 0 } : null;
  const backupStats = backups.status === "fulfilled" ? backups.value[0] ?? { failed: 0, running: 0, stale: 0 } : null;
  const storageStats = storage.status === "fulfilled" ? storage.value[0] ?? { pending: 0, retries: 0, stale: 0 } : null;
  return { asOf: now, database: database.status === "fulfilled" ? database.value : null,
    runtime: { ...runtime, uptimeSeconds: Math.floor(process.uptime()) },
    security: { stats: securityStats, capture }, backups: { configured: isBackupConfigured(), schedule: getBackupSchedulePolicy(), stats: backupStats },
    storage: { configured: cloudConfigured(), stats: storageStats } };
}

type Facet<T> = { items: T[]; total: { value: number }[] };
function pagePipeline(page: number, sort: Record<string, 1 | -1>, stages: PipelineStage.FacetPipelineStage[]): PipelineStage {
  return { $facet: { total: [{ $count: "value" }], items: [{ $sort: sort }, { $skip: (page - 1) * limit }, { $limit: limit }, ...stages] } };
}
function pageResult<T>(result: Facet<T> | undefined, page: number, now: Date) {
  return { items: result?.items ?? [], total: result?.total[0]?.value ?? 0, page, limit, asOf: now };
}
function tenantLookup(from: string, as: string, pipeline: PipelineStage.Lookup["$lookup"]["pipeline"]): PipelineStage.Lookup {
  return { $lookup: { from, localField: "_id", foreignField: "tenantId", as, pipeline } };
}
const first = (field: string, key: string, fallback: unknown = 0) => ({ $ifNull: [{ $first: `$${field}.${key}` }, fallback] });
type CompanyQuery = z.infer<typeof supervisionCompanyQuery>;
type Company = { id: string; name: string; status: string; maxUsers: number | null; users: number; activeUsers: number;
  agents: number; sessions: number; documents: number; documentBytes: number };
export async function getSupervisionCompanies(input: CompanyQuery, now = new Date()) {
  const excluded = await excludedAlertTenants();
  const [result] = await TenantModel.aggregate<Facet<Company>>([
    { $match: { _id: { $nin: excluded }, saasInternal: { $ne: true }, ...(input.q ? { name: { $regex: literalSearch(input.q), $options: "i" } } : {}) } },
    { $project: { name: 1, status: 1, "saasLicense.maxUsers": 1 } },
    pagePipeline(input.page, { name: 1, _id: 1 }, [
      tenantLookup(UserModel.collection.name, "users", [{ $group: { _id: null, total: { $sum: 1 }, active: count({ $eq: ["$isActive", true] }) } }]),
      tenantLookup(AgentModel.collection.name, "agents", [{ $count: "total" }]),
      tenantLookup(AuthSessionModel.collection.name, "sessions", [{ $match: { expiresAt: { $gt: now }, revokedAt: null } }, { $count: "total" }]),
      tenantLookup(AgentDocumentFileModel.collection.name, "documents", [{ $group: { _id: null, total: { $sum: 1 }, bytes: { $sum: "$bytes" } } }]),
      { $project: { _id: 0, id: { $toString: "$_id" }, name: 1, status: 1, maxUsers: { $ifNull: ["$saasLicense.maxUsers", null] },
        users: first("users", "total"), activeUsers: first("users", "active"), agents: first("agents", "total"),
        sessions: first("sessions", "total"), documents: first("documents", "total"), documentBytes: first("documents", "bytes") } },
    ]),
  ]).option(timeout).exec();
  return pageResult(result, input.page, now);
}

type BackupRow = { id: string; name: string; internal: boolean; copies: number; automaticCopies: number; bytes: number;
  lastSnapshot: Date | null; lastAutomatic: Date | null; alreadyArchived: boolean;
  lastAttempt: { status: string; heartbeatAt?: Date; createdAt: Date } | null };
export async function getSupervisionBackups(input: CompanyQuery, now = new Date()) {
  const policy = getBackupSchedulePolicy(), configured = isBackupConfigured(), day = dueBackupDay(now, policy.utcHour);
  const [result] = await TenantModel.aggregate<Facet<BackupRow>>([
    { $match: { status: "ACTIVE", ...(input.q ? { name: { $regex: literalSearch(input.q), $options: "i" } } : {}) } },
    { $project: { name: 1, saasInternal: 1 } },
    pagePipeline(input.page, { name: 1, _id: 1 }, [
      tenantLookup(BackupArchive.collection.name, "archives", [{ $group: { _id: null, copies: { $sum: 1 }, bytes: { $sum: "$bytes" },
        automaticCopies: count({ $eq: ["$origin", "AUTOMATIC"] }), lastSnapshot: { $max: "$snapshotAt" },
        lastAutomatic: { $max: { $cond: [{ $eq: ["$origin", "AUTOMATIC"] }, "$snapshotAt", null] } },
        today: count({ $and: [{ $eq: ["$origin", "AUTOMATIC"] }, { $eq: ["$scheduledDay", day ?? ""] }] }) } }]),
      tenantLookup(BackupOperation.collection.name, "attempt", [{ $match: { kind: "BACKUP", scheduledDay: day ?? "" } },
        { $sort: { createdAt: -1, _id: -1 } }, { $limit: 1 }, { $project: { _id: 0, status: 1, heartbeatAt: 1, createdAt: 1 } }]),
      { $project: { _id: 0, id: { $toString: "$_id" }, name: 1, internal: { $eq: ["$saasInternal", true] },
        copies: first("archives", "copies"), bytes: first("archives", "bytes"), automaticCopies: first("archives", "automaticCopies"),
        lastSnapshot: first("archives", "lastSnapshot", null), lastAutomatic: first("archives", "lastAutomatic", null),
        alreadyArchived: { $gt: [first("archives", "today"), 0] }, lastAttempt: { $ifNull: [{ $first: "$attempt" }, null] } } },
    ]),
  ]).option(timeout).exec();
  const page = pageResult(result, input.page, now);
  return { ...page, configured, schedule: policy, items: page.items.map(({ alreadyArchived, lastAttempt, ...row }) => ({ ...row,
    state: backupState({ configured, policy, day, now, alreadyArchived, copies: row.automaticCopies, lastAttempt }) })) };
}

type IncidentRow = { id: string; code: string; transition: string; occurredAt: Date; value?: number };
export async function getSupervisionIncidents(input: z.infer<typeof supervisionIncidentQuery>, now = new Date()) {
  const [result] = await SaasTechnicalIncident.aggregate<Facet<IncidentRow>>([
    { $match: { occurredAt: { $gte: recent(now, 30 * 24) }, ...(input.code ? { code: input.code } : {}) } },
    pagePipeline(input.page, { occurredAt: -1, _id: -1 }, [{ $project: { _id: 0, id: "$_id", code: 1, transition: 1, occurredAt: 1, value: 1 } }]),
  ]).option(timeout).exec();
  return pageResult(result, input.page, now);
}

type JournalRow = { id: string; company: string; occurredAt: Date; module?: string; method?: string; outcome?: string; status?: number; action?: string };
function journalCompany(tenantField: string): PipelineStage.FacetPipelineStage[] {
  return [{ $set: { companyId: { $convert: { input: tenantField, to: "objectId", onError: null, onNull: null } } } },
    { $lookup: { from: TenantModel.collection.name, localField: "companyId", foreignField: "_id", as: "companyData", pipeline: [{ $project: { _id: 0, name: 1 } }] } },
    { $set: { company: { $ifNull: [{ $first: "$companyData.name" }, { $cond: [{ $eq: ["$companyId", null] }, "Plateforme / global", "Entreprise indisponible"] }] } } }];
}
export async function getSupervisionJournal(input: z.infer<typeof supervisionJournalQuery>, now = new Date()) {
  const since = recent(now, input.days * 24);
  if (input.source === "commercial") {
    const [result] = await SaasEventModel.aggregate<Facet<JournalRow>>([
      { $match: { createdAt: { $gte: since } } }, { $project: { tenantId: 1, createdAt: 1, action: 1 } }, pagePipeline(input.page, { createdAt: -1, _id: -1 }, [
        ...journalCompany("$tenantId"), { $project: { _id: 0, id: { $toString: "$_id" }, occurredAt: "$createdAt", company: 1, action: 1 } },
      ]),
    ]).option(timeout).exec();
    return pageResult(result, input.page, now);
  }
  const [result] = await SecurityAuditModel.aggregate<Facet<JournalRow>>([
    { $match: { occurredAt: { $gte: since }, ...(input.outcome !== "ALL" ? { outcome: input.outcome } : {}) } },
    { $project: { tenantId: 1, occurredAt: 1, module: 1, method: 1, outcome: 1, status: 1 } },
    pagePipeline(input.page, { occurredAt: -1, _id: -1 }, [...journalCompany("$tenantId"),
      { $project: { _id: 0, id: { $toString: "$_id" }, occurredAt: 1, company: 1, module: 1, method: 1, outcome: 1, status: 1 } }]),
  ]).option(timeout).exec();
  return pageResult(result, input.page, now);
}
