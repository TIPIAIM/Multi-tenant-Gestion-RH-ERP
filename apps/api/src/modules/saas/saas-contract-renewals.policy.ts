import { z } from "zod";
import { contractId, dayKey } from "./saas-contracts.policy.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value && value >= "1900-01-01" && value <= "2200-12-31";
});
const month = z.string().regex(/^(19\d{2}|20\d{2}|21\d{2}|2200)-(0[1-9]|1[0-2])$/);
export const renewalQuerySchema = z.object({ q: z.string().trim().max(80).default(""), page: z.coerce.number().int().min(1).max(1000).default(1),
  period: z.enum(["ALL", "DUE", "OVERDUE", "FUTURE", "NO_END", "MONTH", "FOLLOWUP"]).default("DUE"), kind: z.enum(["ALL", "SUBSCRIPTION", "VIP", "AMENDMENT"]).default("ALL"),
  month: month.default(() => dayKey(new Date()).slice(0, 7)), day: date.optional(), focus: contractId.optional() }).strict();
export const followupSchema = z.object({ revision: z.number().int().min(0), status: z.enum(["PENDING", "CONTACTED", "RESOLVED"]), nextOn: date.nullable(), note: z.string().trim().min(3).max(500) }).strict().superRefine((value, context) => {
  if (value.status === "RESOLVED" && value.nextOn !== null) context.addIssue({ code: "custom", path: ["nextOn"], message: "Une relance clôturée ne doit pas conserver une prochaine date." });
});
export const renewalWindows = (now = new Date(), monthKey = dayKey(now).slice(0, 7)) => {
  const start = new Date(`${monthKey}-01T00:00:00Z`), next = new Date(start); next.setUTCMonth(next.getUTCMonth() + 1);
  return { today: dayKey(now), horizon: dayKey(new Date(now.getTime() + 30 * 86400000)), week: dayKey(new Date(now.getTime() + 7 * 86400000)), monthStart: dayKey(start), monthEnd: dayKey(next) };
};
export type RenewalQuery = z.infer<typeof renewalQuerySchema>;
export function renewalPeriodFilter(period: RenewalQuery["period"], windows: ReturnType<typeof renewalWindows>) {
  if (period === "DUE") return { endsOn: { $gte: windows.today, $lte: windows.horizon } };
  if (period === "OVERDUE") return { endsOn: { $type: "string", $lt: windows.today } };
  if (period === "FUTURE") return { endsOn: { $gt: windows.horizon } };
  if (period === "NO_END") return { endsOn: null };
  if (period === "MONTH") return { endsOn: { $gte: windows.monthStart, $lt: windows.monthEnd } };
  if (period === "FOLLOWUP") return { "followup.status": { $ne: "RESOLVED" }, "followup.nextOn": { $type: "string", $lte: windows.today } };
  return {};
}
