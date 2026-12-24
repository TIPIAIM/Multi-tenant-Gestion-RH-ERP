export type BackupSchedulePolicy = { enabled: boolean; utcHour: number; maxCopies: number; mode: "worker" | "cron" };
export const MAX_DAILY_ATTEMPTS = 3;
export const RETRY_DELAY_MS = 60 * 60 * 1000;

function boundedInteger(value: string | undefined, fallback: number, min: number, max: number) {
  if (!value?.trim()) return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

export function getBackupSchedulePolicy(environment: NodeJS.ProcessEnv = process.env): BackupSchedulePolicy {
  return {
    // Explicit production-only opt-in: local development must never create scheduled copies.
    enabled: environment.NODE_ENV === "production" && environment.RH_BACKUP_AUTOMATIC_ENABLED === "true",
    utcHour: boundedInteger(environment.RH_BACKUP_AUTOMATIC_HOUR_UTC, 2, 0, 23),
    maxCopies: boundedInteger(environment.RH_BACKUP_AUTOMATIC_MAX_COPIES, 7, 1, 30),
    mode: environment.RH_BACKUP_AUTOMATIC_MODE === "cron" ? "cron" : "worker",
  };
}

/** Catch up when the service wakes after the configured UTC hour. */
export function dueBackupDay(now: Date, utcHour: number): string | null {
  return now.getUTCHours() >= utcHour ? now.toISOString().slice(0, 10) : null;
}

export function automaticBackupDecision(input: {
  policy: BackupSchedulePolicy;
  day: string | null;
  now: Date;
  alreadyArchived: boolean;
  copies: number;
  attempts: number;
  lastAttempt?: { status: string; createdAt: Date } | null;
}) {
  if (!input.policy.enabled) return "DISABLED" as const;
  if (!input.day) return "NOT_DUE" as const;
  if (input.alreadyArchived || input.lastAttempt?.status === "COMPLETED") return "UP_TO_DATE" as const;
  if (input.copies >= input.policy.maxCopies) return "LIMIT_REACHED" as const;
  if (input.attempts >= MAX_DAILY_ATTEMPTS) return "ATTEMPTS_EXHAUSTED" as const;
  if (input.lastAttempt && input.now.getTime() - input.lastAttempt.createdAt.getTime() < RETRY_DELAY_MS) return "WAIT_RETRY" as const;
  return "DUE" as const;
}
