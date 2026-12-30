import { Types, type PipelineStage } from "mongoose";
import { TenantModel } from "../tenants/tenant.model.js";
import { SaasBillingModel } from "./saas.models.js";
import { SaasRelationshipModel } from "./saas-crm.models.js";
import { SaasOperatingCostModel } from "./saas-finance-costs.js";
import { excludedAlertTenants } from "./saas-alerts.service.js";
import { literalSearch } from "./saas-crm.policy.js";
import { DAY_MS, RENEWAL_WINDOW_DAYS } from "./saas-commercial.js";
import { subscriptionTerms } from "./saas-pricing.js";
import { buildStrategyMetrics, monthStart, shiftMonth, strategyMonth, STRATEGY_RISK_PAGE_SIZE,
  type Cohort, type ConfirmedMonth, type CostHistory, type GrowthRow, type Portfolio, type RiskQuery, type RiskSummary } from "./saas-strategy.policy.js";
import { getStrategySettings } from "./saas-strategy.settings.js";

const QUERY_TIMEOUT_MS = 12_000;
const monthOf = (date: string) => ({ $dateToString: { format: "%Y-%m", date, timezone: "UTC" } });
const fiscalKnown = (prefix = "$") => ({ $cond: [{ $and: [{ $isNumber: `${prefix}netHtGnf` }, { $isNumber: `${prefix}vatGnf` }, { $isNumber: `${prefix}amountGnf` }] },
  { $and: [{ $gt: [`${prefix}netHtGnf`, 0] }, { $gte: [`${prefix}vatGnf`, 0] }, { $eq: [{ $add: [`${prefix}netHtGnf`, `${prefix}vatGnf`] }, `${prefix}amountGnf`] }] }, false] });
const customer = (excluded: Types.ObjectId[]) => ({ _id: { $nin: excluded }, saasInternal: { $ne: true } });
const paidCustomer = (excluded: Types.ObjectId[]) => ({ ...customer(excluded), status: "ACTIVE", "saasLicense.kind": "PAID" });

// A cohort is based on confirmed, time-covered invoices, not the current licence status.
// That avoids treating new customers, paid renewals in advance or trials as historical churn.
export function strategyHistoryPipeline(now: Date, excluded: Types.ObjectId[]): PipelineStage[] {
  const current = monthStart(now), opening = shiftMonth(current, -1), firstMonth = shiftMonth(current, -11);
  const covered = (date: Date) => ({ $cond: [{ $and: [{ $eq: [{ $type: "$periodStart" }, "date"] }, { $eq: [{ $type: "$periodEnd" }, "date"] },
    { $lte: ["$paidAt", date] }, { $lte: ["$periodStart", date] }, { $gt: ["$periodEnd", date] }] }, 1, 0] });
  const inMonth = { $gte: ["$paidAt", current] };
  const known = { $and: [inMonth, "$fiscalKnown"] }, unknown = { $and: [inMonth, { $not: ["$fiscalKnown"] }] };
  return [
    { $match: { tenantId: { $nin: excluded }, status: "PAID", paidAt: { $type: "date", $lte: now } } },
    { $project: { tenantId: 1, paidAt: 1, periodStart: 1, periodEnd: 1, amountGnf: 1, netHtGnf: 1, vatGnf: 1 } },
    { $set: { fiscalKnown: fiscalKnown() } },
    { $group: { _id: "$tenantId", firstPaidAt: { $min: "$paidAt" }, opening: { $max: covered(opening) }, closing: { $max: covered(current) },
      htGnf: { $sum: { $cond: [known, "$netHtGnf", 0] } }, unallocatedGnf: { $sum: { $cond: [unknown, "$amountGnf", 0] } }, unallocatedCount: { $sum: { $cond: [unknown, 1, 0] } } } },
    { $facet: {
      acquisitions: [{ $match: { firstPaidAt: { $gte: firstMonth } } }, { $group: { _id: monthOf("$firstPaidAt"), count: { $sum: 1 } } }],
      cohort: [{ $group: { _id: null, opening: { $sum: "$opening" }, retained: { $sum: { $cond: [{ $and: [{ $eq: ["$opening", 1] }, { $eq: ["$closing", 1] }] }, 1, 0] } } } }],
      confirmed: [{ $group: { _id: null, htGnf: { $sum: "$htGnf" }, unallocatedGnf: { $sum: "$unallocatedGnf" }, unallocatedCount: { $sum: "$unallocatedCount" } } }],
    } },
  ];
}

export function strategyPortfolioPipeline(now: Date, excluded: Types.ObjectId[]): PipelineStage[] {
  return [
    { $match: { ...paidCustomer(excluded), "saasLicense.suspended": { $ne: true }, "saasLicense.endsAt": { $type: "date", $gt: now } } },
    { $project: { "saasLicense.planId": 1 } },
    // One currently covered invoice per company. Future prepaid renewals are deliberately not selected.
    { $lookup: { from: SaasBillingModel.collection.name, localField: "_id", foreignField: "tenantId", as: "coverage", pipeline: [
      { $match: { status: "PAID", paidAt: { $type: "date", $lte: now }, periodStart: { $type: "date", $lte: now }, periodEnd: { $type: "date", $gt: now } } },
      { $sort: { periodStart: -1, paidAt: -1, _id: -1 } }, { $limit: 1 }, { $project: { amountGnf: 1, netHtGnf: 1, vatGnf: 1, months: 1, planId: 1 } },
    ] } },
    { $set: { coverage: { $arrayElemAt: ["$coverage", 0] } } },
    // The paid coverage remains the source of collected recurring revenue even
    // after an owner changes the entitlement without retroactive billing.
    { $set: { known: { $and: [fiscalKnown("$coverage."), { $in: ["$coverage.months", [...subscriptionTerms]] },
      { $eq: [{ $type: "$coverage.planId" }, "string"] }] } } },
    { $group: { _id: null, activePaid: { $sum: 1 }, known: { $sum: { $cond: ["$known", 1, 0] } },
      mrrHtGnf: { $sum: { $cond: ["$known", { $divide: ["$coverage.netHtGnf", "$coverage.months"] }, 0] } } } },
  ];
}

export const riskReasons = ["NON_RENEWAL", "EXPIRED", "SUSPENDED", "AT_RISK", "RENEWAL_7", "RENEWAL_30", "PAYMENT_7", "PAYMENT_DECLARED"] as const;
export type StrategyRisk = { id: string; name: string; planName: string; endsAt: Date | null; severity: 1 | 2 | 3; reasons: (typeof riskReasons)[number][]; openAmountGnf: number | null; paymentStatus?: "DECLARED" | "PENDING" };
export function strategyRiskStages(now: Date, excluded: Types.ObjectId[], query?: RiskQuery): PipelineStage[] {
  const end7 = new Date(now.getTime() + DAY_MS * 7), end30 = new Date(now.getTime() + DAY_MS * RENEWAL_WINDOW_DAYS), old = new Date(now.getTime() - DAY_MS * 7);
  const reasons = (flag: string, code: string) => ({ $cond: [`$${flag}`, [code], []] });
  const severity = query?.severity === "high" ? 3 : query?.severity === "medium" ? 2 : query?.severity === "low" ? 1 : 0;
  return [
    { $match: { ...paidCustomer(excluded), ...(query?.q ? { $or: ["name", "legalName", "slug"].map(field => ({ [field]: { $regex: literalSearch(query.q), $options: "i" } })) } : {}) } },
    { $project: { name: 1, "saasLicense.planName": 1, "saasLicense.endsAt": 1, "saasLicense.suspended": 1 } },
    { $lookup: { from: SaasRelationshipModel.collection.name, localField: "_id", foreignField: "tenantId", as: "relationship", pipeline: [
      { $match: { stage: "LINKED", relation: { $in: ["AT_RISK", "NON_RENEWAL"] } } }, { $limit: 1 }, { $project: { _id: 0, relation: 1 } },
    ] } },
    { $lookup: { from: SaasBillingModel.collection.name, localField: "_id", foreignField: "tenantId", as: "payment", pipeline: [
      { $match: { open: true, status: { $in: ["PENDING", "DECLARED"] } } }, { $limit: 1 }, { $project: { _id: 0, status: 1, createdAt: 1, amountGnf: 1 } },
    ] } },
    { $set: { endsAt: { $cond: [{ $eq: [{ $type: "$saasLicense.endsAt" }, "date"] }, "$saasLicense.endsAt", null] },
      relation: { $arrayElemAt: ["$relationship.relation", 0] }, payment: { $arrayElemAt: ["$payment", 0] } } },
    { $set: { nonRenewal: { $eq: ["$relation", "NON_RENEWAL"] }, atRisk: { $eq: ["$relation", "AT_RISK"] }, suspended: { $eq: ["$saasLicense.suspended", true] },
      expired: { $and: [{ $ne: ["$endsAt", null] }, { $lte: ["$endsAt", now] }] },
      renewal7: { $and: [{ $gt: ["$endsAt", now] }, { $lte: ["$endsAt", end7] }, { $ne: ["$saasLicense.suspended", true] }] },
      renewal30: { $and: [{ $gt: ["$endsAt", end7] }, { $lte: ["$endsAt", end30] }, { $ne: ["$saasLicense.suspended", true] }] },
      pendingOld: { $and: [{ $eq: ["$payment.status", "PENDING"] }, { $eq: [{ $type: "$payment.createdAt" }, "date"] }, { $lte: ["$payment.createdAt", old] }] },
      declared: { $eq: ["$payment.status", "DECLARED"] } } },
    { $set: { reasons: { $concatArrays: [reasons("nonRenewal", "NON_RENEWAL"), reasons("expired", "EXPIRED"), reasons("suspended", "SUSPENDED"),
      reasons("atRisk", "AT_RISK"), reasons("renewal7", "RENEWAL_7"), reasons("renewal30", "RENEWAL_30"), reasons("pendingOld", "PAYMENT_7"), reasons("declared", "PAYMENT_DECLARED")] },
      severity: { $cond: [{ $or: ["$nonRenewal", "$expired", "$suspended"] }, 3, { $cond: [{ $or: ["$atRisk", "$renewal7", "$pendingOld"] }, 2, 1] }] } } },
    { $match: { "reasons.0": { $exists: true }, ...(severity ? { severity } : {}) } },
  ];
}

async function strategyRiskSummary(now: Date, excluded: Types.ObjectId[]) {
  const [row] = await TenantModel.aggregate<RiskSummary>([
    ...strategyRiskStages(now, excluded), { $group: { _id: null, total: { $sum: 1 }, high: { $sum: { $cond: [{ $eq: ["$severity", 3] }, 1, 0] } },
      pendingOld: { $sum: { $cond: ["$pendingOld", 1, 0] } }, declared: { $sum: { $cond: ["$declared", 1, 0] } }, renewals: { $sum: { $cond: [{ $or: ["$renewal7", "$renewal30"] }, 1, 0] } } } },
  ]).option({ maxTimeMS: QUERY_TIMEOUT_MS }).exec();
  return row ? { total: row.total, high: row.high, pendingOld: row.pendingOld, declared: row.declared, renewals: row.renewals } : { total: 0, high: 0, pendingOld: 0, declared: 0, renewals: 0 };
}

export async function getStrategyRisks(query: RiskQuery, now = new Date()) {
  const excluded = await excludedAlertTenants(), limit = STRATEGY_RISK_PAGE_SIZE;
  const [result] = await TenantModel.aggregate<{ items: StrategyRisk[]; total: { count: number }[] }>([
    ...strategyRiskStages(now, excluded, query),
    { $facet: { total: [{ $count: "count" }], items: [{ $sort: { severity: -1, endsAt: 1, _id: 1 } }, { $skip: (query.page - 1) * limit }, { $limit: limit },
      { $project: { _id: 0, id: { $toString: "$_id" }, name: 1, planName: "$saasLicense.planName", endsAt: 1, severity: 1, reasons: 1,
        openAmountGnf: { $ifNull: ["$payment.amountGnf", null] }, paymentStatus: "$payment.status" } }] } },
  ]).option({ maxTimeMS: QUERY_TIMEOUT_MS }).exec();
  return { items: result?.items ?? [], total: result?.total[0]?.count ?? 0, page: query.page, limit, asOf: now.toISOString() };
}

export async function getStrategyOverview(now = new Date()) {
  const excluded = await excludedAlertTenants();
  const start = monthStart(now), firstMonth = shiftMonth(start, -11), costStart = shiftMonth(start, -3);
  const [settings, registrations, historyRows, portfolioRows, risks, costRows] = await Promise.all([
    getStrategySettings(strategyMonth(now)),
    TenantModel.aggregate<GrowthRow>([{ $match: { ...customer(excluded), createdAt: { $gte: firstMonth, $lte: now } } },
      { $group: { _id: monthOf("$createdAt"), count: { $sum: 1 } } }]).option({ maxTimeMS: QUERY_TIMEOUT_MS }).exec(),
    SaasBillingModel.aggregate<{ acquisitions: GrowthRow[]; cohort: Cohort[]; confirmed: ConfirmedMonth[] }>(strategyHistoryPipeline(now, excluded)).option({ maxTimeMS: QUERY_TIMEOUT_MS }).exec(),
    TenantModel.aggregate<Portfolio>(strategyPortfolioPipeline(now, excluded)).option({ maxTimeMS: QUERY_TIMEOUT_MS }).exec(),
    strategyRiskSummary(now, excluded),
    SaasOperatingCostModel.aggregate<CostHistory>([{ $match: { status: "RECORDED", spentAt: { $gte: costStart, $lt: start } } },
      { $group: { _id: monthOf("$spentAt"), amountHtGnf: { $sum: "$amountHtGnf" }, count: { $sum: 1 } } },
      { $group: { _id: null, amountHtGnf: { $sum: "$amountHtGnf" }, count: { $sum: "$count" }, monthsWithCosts: { $sum: 1 } } }]).option({ maxTimeMS: QUERY_TIMEOUT_MS }).exec(),
  ]);
  const history = historyRows[0];
  return buildStrategyMetrics({ now, settings, registrations, acquisitions: history?.acquisitions ?? [], cohort: history?.cohort[0] ?? { opening: 0, retained: 0 },
    confirmed: history?.confirmed[0] ? { htGnf: history.confirmed[0].htGnf, unallocatedGnf: history.confirmed[0].unallocatedGnf, unallocatedCount: history.confirmed[0].unallocatedCount } : { htGnf: 0, unallocatedGnf: 0, unallocatedCount: 0 },
    portfolio: portfolioRows[0] ?? { activePaid: 0, known: 0, mrrHtGnf: 0 }, risks, costHistory: costRows[0] ? { amountHtGnf: costRows[0].amountHtGnf, count: costRows[0].count, monthsWithCosts: costRows[0].monthsWithCosts } : { amountHtGnf: 0, count: 0, monthsWithCosts: 0 } });
}
