import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useAuth } from "../auth/auth.context";
import type { ModuleAccess } from "./module-access";

export type LicenseStatus = "LEGACY" | "TRIAL" | "ACTIVE" | "VIP" | "GRACE" | "EXPIRED" | "SUSPENDED";
export type License = { status: LicenseStatus; blocked: boolean; planName: string; maxUsers: number | null;
  startsAt: string | null; endsAt: string | null; graceEndsAt: string | null;
  kind?: "TRIAL" | "PAID" | "VIP" | null; planId?: string | null; paidTermInProgress?: boolean;
  awaitingSubscription?: boolean; canStartTrial?: boolean;
  reminder?: { days: number; status: LicenseStatus; kind: "TRIAL" | "PAID"; endsAt: string } | null };
export type OrangeMoneyConfig = { recipient: string; shortcutEnabled: boolean };
export type TermsPublication = { title: string; body: string; version: number; publishedAt: string };
export type PublicPlatform = { displayName: string; mark: string; welcomeMessage: string; supportImagePreview: boolean; terms: Omit<TermsPublication, "body"> | null };
export type Account = { orangeMoney?: OrangeMoneyConfig | null; modules?: ModuleAccess; operator: boolean; supportEnabled?: boolean; owner?: boolean; admin: boolean; selfService?: boolean; tenant: { id: string; name: string }; license: License; activeUsers: number | null; supportContact?: string; paymentInstructions?: string; platform?: PublicPlatform };
export type CommercialPolicy = { annualRebateBps: number; firstRebateBps: number; promotionBps: number; revision: number; taxRateBps: number };
export type SubscriptionOptions = { plans: Plan[]; policy: CommercialPolicy; firstEligible: boolean };
export type Plan = { id: string; name: string; description: string; monthlyPriceGnf: number; maxUsers: number; active: boolean };
export type CommercialOverview = { counts: Record<LicenseStatus, number>; total: number; openAmountGnf: number; declaredCount: number; confirmedMonthGnf: number; monthStart: string;
  year: number; confirmedYearGnf: number; months: { month: number; amountGnf: number }[]; renewalsDueCount: number;
  renewalsImminentCount?: number; awaitingCount?: number; vipPausedCount?: number };
export type FiscalAmounts = { count: number; amountGnf: number; htGnf: number; vatGnf: number; unallocatedGnf: number; unallocatedCount: number };
export const costLabels = { HOSTING: "Hébergement", STORAGE: "Stockage", SUPPORT: "Assistance", MARKETING: "Marketing", SOFTWARE: "Logiciels", OTHER: "Autres" } as const;
export type CostCategory = keyof typeof costLabels;
export type OperatingCost = { id: string; label: string; category: CostCategory; amountHtGnf: number; spentAt: string; planId: string | null; planName: string | null;
  reference: string; status: "RECORDED" | "VOID"; revision: number; voidReason?: string };
export type CostLedger = { items: OperatingCost[]; total: number; page: number; limit: number };
export type OperatingAnalysis = { totalCostHtGnf: number; costCount: number; sharedCostHtGnf: number; directCostHtGnf: number; balanceHtGnf: number | null;
  months: { month: number; htGnf: number; costHtGnf: number; costCount: number; unallocatedCount: number }[];
  offers: { id: string; name: string; htGnf: number; costHtGnf: number; costCount: number; unallocatedCount: number; contributionGnf: number | null; contributionRatePct: number | null }[];
  categories: { category: CostCategory; amountHtGnf: number; count: number }[] };
export type FinanceOverview = { year: number; asOf: string; totals: FiscalAmounts; currentMonth: (FiscalAmounts & { month: number }) | null;
  months: (FiscalAmounts & { month: number })[]; renewalsDue: number;
  open: { status: "PENDING" | "DECLARED"; count: number; amountGnf: number; agedCount: number; agedAmountGnf: number; recentCount?: number; recentAmountGnf?: number }[];
  recurring: { contracts: number; knownContracts: number; unallocatedContracts: number; mrrHtGnf: number; arrHtGnf: number };
  offers: (FiscalAmounts & { id: string; name: string })[];
  activeOffers: { id: string; name: string; contracts: number; knownContracts: number; mrrHtGnf: number }[];
  operating?: OperatingAnalysis; methods?: { method: string; amountGnf: number; count: number }[];
  discounts?: { grossHtGnf: number; rebatesGnf: number; knownCount: number; promotionalCount: number } };
export type FinanceLedgerRow = { id: string; tenantId: string; reference: string; name: string; planName: string; clientAvailable?: boolean;
  status: "PAID" | "PENDING" | "DECLARED"; amountGnf: number; htGnf: number | null; vatGnf: number | null;
  createdAt: string; paidAt?: string; paymentMethod?: string; revision?: number };
export type FinanceLedger = { items: FinanceLedgerRow[]; total: number; page: number; limit: number };
export type Invoice = { id: string; reference: string; planName: string; months: number; amountGnf: number; maxUsers: number;
  status: "PENDING" | "DECLARED" | "PAID" | "CANCELLED"; revision: number; createdAt: string;
  paymentMethod?: string; paymentProvider?: string; paymentReference?: string; paymentPayerPhone?: string; paymentDate?: string; declaredAt?: string; paidAt?: string;
  periodStart?: string; periodEnd?: string; note?: string; grossAmountGnf?: number; discountGnf?: number; discountReason?: string;
  cancelledAt?: string; archivedAt?: string;
  annualRebateBps?: number; firstRebateBps?: number; promotionBps?: number; automaticDiscountGnf?: number; manualDiscountGnf?: number;
  netHtGnf?: number; taxRateBps?: number; vatGnf?: number };
export type Followup = "all" | "awaiting" | "renewal" | "renewal_urgent" | "expired" | "expired_blocked" | "grace" | "pending" | "declared" | "vip" | "vip_active" | "vip_paused" | "active" | "trial" | "suspended" | "deleted_registrations";
export type Client = { id: string; name: string; legalName: string; slug: string; status: string; contactEmail?: string; contactPhone?: string;
  manageable: boolean; license: License; activeUsers: number; platformBlocked?: boolean; registrationDeletedAt?: string | null };
export type ClientDetail = { id: string; name: string; status: string; revision: number; license: License; activeUsers: number; invoices: Invoice[];
  slug?: string; canPurgeRegistration?: boolean;
  legalName?: string; contactEmail?: string; contactPhone?: string; taxIdentifier?: string; registrationNumber?: string; address?: string;
  policy?: CommercialPolicy; firstEligible?: boolean;
  registrationDeletedAt?: string | null;
  registrationDeletion?: { allowed: boolean; reason: string | null; pendingInvoices: number } | null;
  events: { id: string; action: string; createdAt: string; details: Record<string, unknown> }[] };
export async function saasGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await api.get<{ data: T }>(`/saas${path}`, { signal })).data.data;
}
export function saasPost(path: string, body: unknown) { return api.post(`/saas${path}`, body); }
export function saasPatch(path: string, body: unknown) { return api.patch(`/saas${path}`, body); }
export async function downloadSaasReceipt(invoiceId: string, platform: boolean, receipt = true) {
  const result = await api.get<Blob>(`/saas${platform ? "/platform" : ""}/invoices/${encodeURIComponent(invoiceId)}/${receipt ? "receipt" : "document"}`, { responseType: "blob" });
  const url = URL.createObjectURL(result.data);
  const link = document.createElement("a");
  link.href = url; link.download = `${receipt ? "recu" : "facture"}-${invoiceId}.pdf`;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
export function useSaasAccount() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["saas", "account", user?.tenantId, user?.id],
    queryFn: ({ signal }) => saasGet<Account>("/me", signal),
    enabled: Boolean(user && !user.mustChangePassword), staleTime: 30_000, retry: false,
    refetchInterval: 60_000, refetchIntervalInBackground: false, refetchOnWindowFocus: "always", refetchOnReconnect: "always",
  });
}
export const licenseLabels: Record<LicenseStatus, string> = {
  LEGACY: "Accès historique", TRIAL: "En essai", ACTIVE: "Actif", VIP: "VIP actif",
  GRACE: "Délai de grâce", EXPIRED: "Expiré", SUSPENDED: "Suspendu",
};
export const paymentLabels = { MOBILE_MONEY: "Mobile Money", BANK_TRANSFER: "Virement bancaire", CASH: "Espèces", CHEQUE: "Chèque", OTHER: "Autre" } as const;
// Preserve the labels of historical payments, but only offer the accepted modes.
export const newPaymentLabels = { MOBILE_MONEY: paymentLabels.MOBILE_MONEY, BANK_TRANSFER: paymentLabels.BANK_TRANSFER } as const;
export const invoiceLabels = { PENDING: "À régler", DECLARED: "À vérifier", PAID: "Réglé", CANCELLED: "Annulé" };
export function money(value: number) { return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(value)} GNF`; }
export function dateLabel(value?: string | null) {
  return value ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "Africa/Conakry" }).format(new Date(value)) : "—";
}
