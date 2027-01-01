import { z } from "zod";
import { DAY_MS, RENEWAL_WINDOW_DAYS } from "./saas-commercial.js";

export const alertKinds = ["RENEWAL", "PAYMENT", "SUPPORT", "FOLLOWUP", "RISK", "CONTRACT", "STORAGE"] as const;
export type AlertKind = typeof alertKinds[number];
export const ALERT_PAGE_SIZE = 25;
export const alertKeySchema = z.string().max(120).regex(/^(RENEWAL|PAYMENT|SUPPORT|FOLLOWUP|RISK|CONTRACT|STORAGE):[a-f0-9]{24}:[A-Za-z0-9_:-]+$/);
export const alertsQuerySchema = z.object({
  kind: z.enum(["ALL", ...alertKinds]).default("ALL"),
  state: z.enum(["ALL", "UNREAD", "READ"]).default("ALL"),
  q: z.string().trim().max(80).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  summary: z.enum(["0", "1"]).default("0"),
}).strict();
export const alertStateSchema = z.object({
  keys: z.array(alertKeySchema).min(1).max(ALERT_PAGE_SIZE),
  read: z.boolean(),
}).strict().transform(input => ({ ...input, keys: [...new Set(input.keys)] }));

export function alertWindows(now: Date) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return {
    renewalEnd: new Date(now.getTime() + RENEWAL_WINDOW_DAYS * DAY_MS),
    renewalUrgent: new Date(now.getTime() + 7 * DAY_MS),
    renewalImminent: new Date(now.getTime() + DAY_MS),
    pendingStart: new Date(now.getTime() - 7 * DAY_MS),
    pendingUrgent: new Date(now.getTime() - 30 * DAY_MS),
    followupDueEnd: new Date(today.getTime() + DAY_MS),
    followupEnd: new Date(today.getTime() + 8 * DAY_MS),
  };
}
