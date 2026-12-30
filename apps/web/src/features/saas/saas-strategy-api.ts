export type StrategySettings = { month: string; revision: number; targetRevenueHtGnf: number | null; targetNewPaidClients: number | null;
  retentionBps: number; additionalMrrHtGnf: number; fixedCostHtGnf: number | null; variableCostBps: number | null };
export type StrategySignal = { code: string; level: "warning" | "danger" | "info"; target: "risks" | "finance" | "alerts" | "settings"; message: string };
export type StrategyOverview = {
  asOf: string; month: string; settings: StrategySettings;
  portfolio: { activePaid: number; known: number; mrrHtGnf: number; complete: boolean };
  growth: { month: string; registered: number; firstPaid: number }[];
  retention: { month: string; opening: number; retained: number; lost: number; retentionPct: number | null; churnPct: number | null };
  goals: { confirmed: { htGnf: number; unallocatedGnf: number; unallocatedCount: number }; newPaid: number; revenueProgressPct: number | null; clientsProgressPct: number | null; elapsedPct: number };
  forecast: { horizon: 3 | 6 | 12; baselineHtGnf: number; scenarioHtGnf: number }[];
  forecastMonths: { month: string; baselineHtGnf: number; scenarioHtGnf: number }[];
  risks: { total: number; high: number; pendingOld: number; declared: number; renewals: number };
  costHistory: { amountHtGnf: number; count: number; monthsWithCosts: number; averageHtGnf: number | null };
  breakEven: { thresholdHtGnf: number | null; gapHtGnf: number | null }; signals: StrategySignal[];
};
export const strategyRiskLabels = { NON_RENEWAL: "Non-renouvellement signalé", EXPIRED: "Contrat expiré", SUSPENDED: "Suspendu", AT_RISK: "Risque signalé dans le CRM",
  RENEWAL_7: "Échéance ≤ 7 j", RENEWAL_30: "Échéance ≤ 30 j", PAYMENT_7: "Appel ouvert ≥ 7 j", PAYMENT_DECLARED: "Règlement à vérifier" } as const;
export type StrategyRisk = { id: string; name: string; planName: string; endsAt: string | null; severity: 1 | 2 | 3;
  reasons: (keyof typeof strategyRiskLabels)[]; openAmountGnf: number | null; paymentStatus?: "PENDING" | "DECLARED" };
export type StrategyRiskPage = { items: StrategyRisk[]; total: number; page: number; limit: number; asOf: string };
export const strategyRiskSeverity = { 1: "À surveiller", 2: "À suivre", 3: "Prioritaire" } as const;
