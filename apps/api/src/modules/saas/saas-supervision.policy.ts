import { z } from "zod";
import { incidentCodes } from "../../core/supervision-telemetry.js";
import type { BackupSchedulePolicy } from "../backups/backup.schedule.js";

export const SUPERVISION_PAGE_SIZE = 20;
const pagination = { page: z.coerce.number().int().min(1).max(10000).default(1) };
export const supervisionCompanyQuery = z.object({ ...pagination, q: z.string().trim().max(80).default("") }).strict();
export const supervisionIncidentQuery = z.object({ ...pagination, code: z.enum(incidentCodes).optional() }).strict();
export const supervisionJournalQuery = z.object({ ...pagination, source: z.enum(["security", "commercial"]).default("security"),
  outcome: z.enum(["ALL", "SUCCESS", "DENIED", "ERROR"]).default("ALL"), days: z.coerce.number().int().min(1).max(30).default(7) }).strict();

export function backupState(input: { configured: boolean; policy: BackupSchedulePolicy; day: string | null; now: Date;
  alreadyArchived: boolean; copies: number; lastAttempt?: { status: string; heartbeatAt?: Date; createdAt: Date } | null }) {
  if (!input.configured) return "UNCONFIGURED";
  if (!input.policy.enabled) return "DISABLED";
  if (input.alreadyArchived) return "UP_TO_DATE";
  if (!input.day) return "NOT_DUE";
  if (input.lastAttempt?.status === "RUNNING") return input.lastAttempt.heartbeatAt &&
    input.now.getTime() - input.lastAttempt.heartbeatAt.getTime() <= 600000 ? "RUNNING" : "TO_CHECK";
  if (input.lastAttempt?.status === "FAILED") return "FAILED";
  if (input.copies >= input.policy.maxCopies) return "LIMIT_REACHED";
  return input.lastAttempt?.status === "COMPLETED" ? "TO_CHECK" : "DUE";
}
