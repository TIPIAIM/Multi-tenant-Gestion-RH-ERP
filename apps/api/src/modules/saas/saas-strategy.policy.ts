import { z } from "zod";

export const STRATEGY_MONEY_LIMIT = 42_480_000_000;
export const STRATEGY_RISK_PAGE_SIZE = 20;
const wholeGnf = z.number().int().min(0).max(STRATEGY_MONEY_LIMIT);
export const strategyMonthSchema = z.string().regex(/^(20\d{2}|2100)-(0[1-9]|1[0-2])$/);
export const strategySettingsSchema = z.object({
  month: strategyMonthSchema, revision: z.number().int().min(0),
  targetRevenueHtGnf: wholeGnf.min(1).nullable(), targetNewPaidClients: z.number().int().min(1).max(100_000).nullable(),
  retentionBps: z.number().int().min(0).max(10_000), additionalMrrHtGnf: wholeGnf,
  fixedCostHtGnf: wholeGnf.nullable(), variableCostBps: z.number().int().min(0).max(9999).nullable(),
}).strict();
export type StrategySettings = z.infer<typeof strategySettingsSchema>;
export const strategyRiskQuerySchema = z.object({ page: z.coerce.number().int().min(1).max(10_000).default(1),
  q: z.string().trim().max(80).default(""), severity: z.enum(["all", "high", "medium", "low"]).default("all") }).strict();
export type RiskQuery = z.infer<typeof strategyRiskQuerySchema>;
export const strategySettingsQuerySchema = z.object({ month: strategyMonthSchema.optional() }).strict();

export const monthStart = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
export const shiftMonth = (date: Date, count: number) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1));
export const strategyMonth = (date: Date) => date.toISOString().slice(0, 7);
export function editableStrategyMonth(month: string, now: Date) {
  return strategyMonthSchema.safeParse(month).success && month >= strategyMonth(now) && month <= strategyMonth(shiftMonth(now, 12));
}
export function defaultStrategySettings(month: string): StrategySettings {
  return { month, revision: 0, targetRevenueHtGnf: null, targetNewPaidClients: null, retentionBps: 10_000,
    additionalMrrHtGnf: 0, fixedCostHtGnf: null, variableCostBps: null };
}

export type GrowthRow = { _id: string; count: number };
export type Cohort = { opening: number; retained: number };
export type Portfolio = { activePaid: number; known: number; mrrHtGnf: number };
export type ConfirmedMonth = { htGnf: number; unallocatedGnf: number; unallocatedCount: number };
export type RiskSummary = { total: number; high: number; pendingOld: number; declared: number; renewals: number };
export type CostHistory = { amountHtGnf: number; count: number; monthsWithCosts: number };
export type StrategySignal = { code: string; level: "warning" | "danger" | "info"; target: "risks" | "finance" | "alerts" | "settings"; message: string };

export function buildStrategyMetrics(input: { now: Date; settings: StrategySettings; portfolio: Portfolio; registrations: GrowthRow[];
  acquisitions: GrowthRow[]; cohort: Cohort; confirmed: ConfirmedMonth; risks: RiskSummary; costHistory: CostHistory }) {
  const { now, settings, registrations, acquisitions, cohort, confirmed, risks, costHistory } = input;
  const activePaid = input.portfolio.activePaid, known = input.portfolio.known;
  const mrrHtGnf = Math.round(input.portfolio.mrrHtGnf);
  const current = monthStart(now);
  const registrationMap = new Map(registrations.map(row => [row._id, row.count]));
  const acquisitionMap = new Map(acquisitions.map(row => [row._id, row.count]));
  const growth = Array.from({ length: 12 }, (_, index) => {
    const month = strategyMonth(shiftMonth(current, index - 11));
    return { month, registered: registrationMap.get(month) ?? 0, firstPaid: acquisitionMap.get(month) ?? 0 };
  });
  const newPaid = growth[11]!.firstPaid;
  // Normalized recurring HT, not cash collections: prepaid annual invoices are not counted again as cash.
  let scenarioMrr = mrrHtGnf;
  const forecastMonths = Array.from({ length: 12 }, (_, index) => {
    scenarioMrr = Math.round(scenarioMrr * settings.retentionBps / 10_000 + settings.additionalMrrHtGnf);
    return { month: strategyMonth(shiftMonth(current, index + 1)), baselineHtGnf: mrrHtGnf, scenarioHtGnf: scenarioMrr };
  });
  const forecast = ([3, 6, 12] as const).map(horizon => ({ horizon,
    baselineHtGnf: forecastMonths.slice(0, horizon).reduce((sum, row) => sum + row.baselineHtGnf, 0),
    scenarioHtGnf: forecastMonths.slice(0, horizon).reduce((sum, row) => sum + row.scenarioHtGnf, 0),
  }));
  const retained = Math.min(cohort.opening, cohort.retained);
  const lost = Math.max(0, cohort.opening - retained);
  const retentionPct = cohort.opening ? Math.round(retained / cohort.opening * 1000) / 10 : null;
  const churnPct = cohort.opening ? Math.round(lost / cohort.opening * 1000) / 10 : null;
  const revenueProgressPct = settings.targetRevenueHtGnf === null ? null : Math.round(confirmed.htGnf / settings.targetRevenueHtGnf * 1000) / 10;
  const clientsProgressPct = settings.targetNewPaidClients === null ? null : Math.round(newPaid / settings.targetNewPaidClients * 1000) / 10;
  const elapsedPct = (now.getTime() - current.getTime()) / (shiftMonth(current, 1).getTime() - current.getTime()) * 100;
  const thresholdHtGnf = settings.fixedCostHtGnf === null || settings.variableCostBps === null ? null : Math.ceil(settings.fixedCostHtGnf * 10_000 / (10_000 - settings.variableCostBps));
  const complete = known === activePaid;
  const signals: StrategySignal[] = [];
  if (risks.high) signals.push({ code: "HIGH_RISK", level: "danger", target: "risks", message: `${risks.high} entreprise(s) à traiter en priorité.` });
  if (risks.pendingOld) signals.push({ code: "AGED_PAYMENT", level: "warning", target: "alerts", message: `${risks.pendingOld} entreprise(s) déjà abonnée(s) avec un appel de paiement ouvert depuis au moins 7 jours.` });
  if (risks.declared) signals.push({ code: "PAYMENT_REVIEW", level: "info", target: "alerts", message: `${risks.declared} entreprise(s) déjà abonnée(s) avec un règlement déclaré à vérifier.` });
  if (risks.renewals) signals.push({ code: "RENEWAL", level: "warning", target: "risks", message: `${risks.renewals} échéance(s) de contrat payé dans les 30 jours.` });
  if (!complete) signals.push({ code: "MRR_INCOMPLETE", level: "info", target: "finance", message: `${activePaid - known} contrat(s) payé(s) sans montant mensuel HT fiable. Prévision partielle.` });
  if (confirmed.unallocatedCount) signals.push({ code: "FISCAL_INCOMPLETE", level: "info", target: "finance", message: "Certains encaissements du mois ne sont pas ventilés fiscalement ; l'objectif HT est partiel." });
  if (thresholdHtGnf !== null && complete && mrrHtGnf < thresholdHtGnf) signals.push({ code: "BREAK_EVEN", level: "warning", target: "settings", message: "Le revenu récurrent HT connu est inférieur au seuil de rentabilité modélisé." });
  if (elapsedPct >= 50 && revenueProgressPct !== null && !confirmed.unallocatedCount && revenueProgressPct < elapsedPct - 15) {
    signals.push({ code: "REVENUE_TARGET", level: "warning", target: "settings", message: "L'objectif d'encaissements HT est en retrait par rapport au repère linéaire du mois." });
  }
  if (elapsedPct >= 50 && clientsProgressPct !== null && clientsProgressPct < elapsedPct - 15) signals.push({ code: "CLIENT_TARGET", level: "warning", target: "settings", message: "L'objectif de premiers abonnements est en retrait par rapport au repère linéaire du mois." });
  if (thresholdHtGnf === null) signals.push({ code: "COST_ASSUMPTIONS", level: "info", target: "settings", message: "Renseignez les coûts fixes et le taux de coûts variables pour calculer le seuil." });
  return { asOf: now.toISOString(), month: strategyMonth(now), settings,
    portfolio: { activePaid, known, mrrHtGnf, complete }, growth,
    retention: { month: strategyMonth(shiftMonth(current, -1)), opening: cohort.opening, retained, lost, retentionPct, churnPct },
    goals: { confirmed, newPaid, revenueProgressPct, clientsProgressPct, elapsedPct: Math.round(elapsedPct * 10) / 10 },
    forecast, forecastMonths, risks, costHistory: { ...costHistory, averageHtGnf: costHistory.monthsWithCosts ? Math.round(costHistory.amountHtGnf / costHistory.monthsWithCosts) : null },
    breakEven: { thresholdHtGnf, gapHtGnf: thresholdHtGnf !== null && complete ? mrrHtGnf - thresholdHtGnf : null }, signals,
  };
}
