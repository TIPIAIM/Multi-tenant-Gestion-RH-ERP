import { Types, type PipelineStage } from "mongoose";
import { z } from "zod";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasBillingModel } from "./saas.models.js";
import { operatorAccounts } from "./saas-policy.js";
import { DAY_MS, RENEWAL_WINDOW_DAYS } from "./saas-commercial.js";

const yearSchema = z.coerce.number().int().min(2000).max(9998).optional();
export const financeQuerySchema = z.object({ year: yearSchema }).strict();
export const financeLedgerSchema = financeQuerySchema.extend({
  scope: z.enum(["paid", "open", "pending", "declared"]).default("paid"),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  q: z.string().trim().max(80).default(""),
}).strict();

export type FiscalAmounts = { count: number; amountGnf: number; htGnf: number; vatGnf: number; unallocatedGnf: number; unallocatedCount: number };
export type MonthRow = FiscalAmounts & { _id: number };
export type OfferRow = FiscalAmounts & { _id: string; name: string };
export type OpenRow = { _id: "PENDING" | "DECLARED"; count: number; amountGnf: number; agedCount: number; agedAmountGnf: number };
export type RecurringRow = { _id: string; name: string; contracts: number; knownContracts: number; rawMonthlyHtGnf: number };
type AnnualRows = { months: MonthRow[]; offers: OfferRow[] };

const zero = (): FiscalAmounts => ({ count: 0, amountGnf: 0, htGnf: 0, vatGnf: 0, unallocatedGnf: 0, unallocatedCount: 0 });
function add(a: FiscalAmounts, b: FiscalAmounts): FiscalAmounts {
  return { count: a.count + b.count, amountGnf: a.amountGnf + b.amountGnf,
    htGnf: a.htGnf + b.htGnf, vatGnf: a.vatGnf + b.vatGnf,
    unallocatedGnf: a.unallocatedGnf + b.unallocatedGnf, unallocatedCount: a.unallocatedCount + b.unallocatedCount };
}

export function aggregateFinance(year: number, now: Date, annual: AnnualRows, open: OpenRow[], recurring: RecurringRow[], renewalsDue: number) {
  const months = Array.from({ length: 12 }, (_, i) => {
    const row = annual.months.find(r => r._id === i + 1);
    return { month: i + 1, ...add(zero(), row ?? zero()) };
  });
  const totals = months.reduce(add, zero());
  const current = recurring.reduce((acc, row) => ({ contracts: acc.contracts + row.contracts,
    knownContracts: acc.knownContracts + row.knownContracts, raw: acc.raw + row.rawMonthlyHtGnf }), { contracts: 0, knownContracts: 0, raw: 0 });
  const mrrHtGnf = Math.round(current.raw);
  const openByStatus = (["PENDING", "DECLARED"] as const).map(status => {
    const row = open.find(item => item._id === status);
    return { status, count: row?.count ?? 0, amountGnf: row?.amountGnf ?? 0, agedCount: row?.agedCount ?? 0, agedAmountGnf: row?.agedAmountGnf ?? 0 };
  });
  return { year, asOf: now.toISOString(), totals, months,
    currentMonth: year === now.getUTCFullYear() ? months[now.getUTCMonth()]! : null,
    open: openByStatus, renewalsDue,
    recurring: { contracts: current.contracts, knownContracts: current.knownContracts,
      unallocatedContracts: current.contracts - current.knownContracts, mrrHtGnf, arrHtGnf: mrrHtGnf * 12 },
    offers: annual.offers.map(({ _id, name, ...amounts }) => ({ id: _id, name, ...amounts })),
    activeOffers: recurring.map(row => ({ id: row._id, name: row.name, contracts: row.contracts,
      knownContracts: row.knownContracts, mrrHtGnf: Math.round(row.rawMonthlyHtGnf) })),
  };
}

// Only use immutable fiscal snapshots that reconcile to the confirmed amount.
const fiscalKnown = { $cond: [{ $and: [{ $isNumber: "$netHtGnf" }, { $isNumber: "$vatGnf" }] },
  { $and: [{ $gt: ["$netHtGnf", 0] }, { $gte: ["$vatGnf", 0] },
    { $eq: [{ $add: ["$netHtGnf", "$vatGnf"] }, "$amountGnf"] }] }, false] };
const fiscalSums = {
  count: { $sum: 1 }, amountGnf: { $sum: "$amountGnf" },
  htGnf: { $sum: { $cond: ["$fiscalKnown", "$netHtGnf", 0] } },
  vatGnf: { $sum: { $cond: ["$fiscalKnown", "$vatGnf", 0] } },
  unallocatedGnf: { $sum: { $cond: ["$fiscalKnown", 0, "$amountGnf"] } },
  unallocatedCount: { $sum: { $cond: ["$fiscalKnown", 0, 1] } },
};

async function excludedTenants(): Promise<Types.ObjectId[]> {
  const internal = await TenantModel.distinct("_id", { saasInternal: true }).exec();
  return [...new Set([...internal.map(String), ...operatorAccounts().map(account => account.split(":")[0]!)])].map(id => new Types.ObjectId(id));
}
function yearRange(year: number, now: Date) {
  return { $gte: new Date(Date.UTC(year, 0, 1)), $lt: new Date(Date.UTC(year + 1, 0, 1)), $lte: now };
}

export async function getFinanceOverview(year: number, now = new Date()) {
  const excluded = await excludedTenants();
  const scope = { tenantId: { $nin: excluded } };
  const aged = { $lte: ["$createdAt", new Date(now.getTime() - 30 * DAY_MS)] };
  const [annual, open, recurring, renewalsDue] = await Promise.all([
    SaasBillingModel.aggregate<AnnualRows>([
      { $match: { ...scope, status: "PAID", paidAt: yearRange(year, now) } },
      { $set: { fiscalKnown } },
      { $facet: {
        months: [{ $group: { _id: { $month: "$paidAt" }, ...fiscalSums } }],
        offers: [{ $sort: { paidAt: -1, _id: -1 } }, { $group: { _id: "$planId", name: { $first: "$planName" }, ...fiscalSums } }, { $sort: { amountGnf: -1, _id: 1 } }],
      } },
    ]).exec(),
    SaasBillingModel.aggregate<OpenRow>([
      { $match: { ...scope, open: true, status: { $in: ["PENDING", "DECLARED"] } } },
      { $group: { _id: "$status", count: { $sum: 1 }, amountGnf: { $sum: "$amountGnf" },
        agedCount: { $sum: { $cond: [aged, 1, 0] } }, agedAmountGnf: { $sum: { $cond: [aged, "$amountGnf", 0] } } } },
    ]).exec(),
    SaasBillingModel.aggregate<RecurringRow>([
      { $match: { ...scope, status: "PAID", paidAt: { $lte: now }, periodStart: { $lte: now }, periodEnd: { $gt: now } } },
      // One coverage period per company; future prepaid renewals are not counted twice.
      { $sort: { tenantId: 1, periodStart: -1, paidAt: -1, _id: -1 } },
      { $group: { _id: "$tenantId", invoice: { $first: "$$ROOT" } } },
      { $lookup: { from: TenantModel.collection.name, localField: "_id", foreignField: "_id", as: "tenant" } },
      { $unwind: "$tenant" },
      { $match: { "tenant.status": "ACTIVE", "tenant.saasInternal": { $ne: true }, "tenant.saasLicense.kind": "PAID",
        "tenant.saasLicense.suspended": { $ne: true }, "tenant.saasLicense.endsAt": { $gt: now } } },
      { $replaceRoot: { newRoot: "$invoice" } },
      { $set: { fiscalKnown, validMonths: { $in: ["$months", [1, 3, 6, 12, 24, 36]] } } },
      { $group: { _id: "$planId", name: { $first: "$planName" }, contracts: { $sum: 1 },
        knownContracts: { $sum: { $cond: [{ $and: ["$fiscalKnown", "$validMonths"] }, 1, 0] } },
        rawMonthlyHtGnf: { $sum: { $cond: [{ $and: ["$fiscalKnown", "$validMonths"] }, { $divide: ["$netHtGnf", "$months"] }, 0] } } } },
      { $sort: { contracts: -1, _id: 1 } },
    ]).exec(),
    TenantModel.countDocuments({ _id: { $nin: excluded }, saasInternal: { $ne: true },
      status: "ACTIVE", "saasLicense.suspended": { $ne: true },
      "saasLicense.endsAt": { $gt: now, $lte: new Date(now.getTime() + RENEWAL_WINDOW_DAYS * DAY_MS) } }).exec(),
  ]);
  return aggregateFinance(year, now, annual[0] ?? { months: [], offers: [] }, open, recurring, renewalsDue);
}

export async function getFinanceLedger(input: z.infer<typeof financeLedgerSchema> & { year: number }, now = new Date()) {
  const excluded = await excludedTenants();
  const paid = input.scope === "paid";
  const filter: Record<string, unknown> = { tenantId: { $nin: excluded }, ...(paid
    ? { status: "PAID", paidAt: yearRange(input.year, now) }
    : { open: true, status: input.scope === "open" ? { $in: ["PENDING", "DECLARED"] } : input.scope.toUpperCase() }) };
  if (input.q) {
    const escaped = input.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = ["reference", "receiptClientName", "planName"].map(field => ({ [field]: { $regex: escaped, $options: "i" } }));
  }
  const limit = 25;
  const sort: PipelineStage.Sort = { $sort: paid ? { paidAt: -1, _id: -1 } : { createdAt: -1, _id: -1 } };
  const [result] = await SaasBillingModel.aggregate<{ items: Record<string, unknown>[]; total: { count: number }[] }>([
    { $match: filter }, sort,
    { $facet: { total: [{ $count: "count" }], items: [
      { $skip: (input.page - 1) * limit }, { $limit: limit }, { $set: { fiscalKnown } },
      { $lookup: { from: TenantModel.collection.name, localField: "tenantId", foreignField: "_id", pipeline: [{ $project: { name: 1 } }], as: "tenant" } },
      { $project: { _id: 0, id: { $toString: "$_id" }, tenantId: { $toString: "$tenantId" }, reference: 1, planName: 1, status: 1, amountGnf: 1,
        name: { $ifNull: ["$receiptClientName", { $ifNull: [{ $arrayElemAt: ["$tenant.name", 0] }, "Entreprise archivée"] }] },
        htGnf: { $cond: ["$fiscalKnown", "$netHtGnf", null] }, vatGnf: { $cond: ["$fiscalKnown", "$vatGnf", null] },
        createdAt: 1, paidAt: 1, paymentMethod: 1 } },
    ] } },
  ]).exec();
  return { items: result?.items ?? [], total: result?.total[0]?.count ?? 0, page: input.page, limit };
}
