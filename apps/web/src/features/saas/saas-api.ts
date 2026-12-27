import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useAuth } from "../auth/auth.context";

export type LicenseStatus = "LEGACY" | "TRIAL" | "ACTIVE" | "GRACE" | "EXPIRED" | "SUSPENDED";
export type License = { status: LicenseStatus; blocked: boolean; planName: string; maxUsers: number | null;
  startsAt: string | null; endsAt: string | null; graceEndsAt: string | null };
export type Account = { operator: boolean; owner?: boolean; admin: boolean; tenant: { id: string; name: string }; license: License; activeUsers: number | null; supportContact?: string; paymentInstructions?: string };
export type Plan = { id: string; name: string; description: string; monthlyPriceGnf: number; maxUsers: number; active: boolean };
export type CommercialOverview = { counts: Record<LicenseStatus, number>; total: number; openAmountGnf: number; declaredCount: number; confirmedMonthGnf: number; monthStart: string };
export type Invoice = { id: string; reference: string; planName: string; months: number; amountGnf: number; maxUsers: number;
  status: "PENDING" | "DECLARED" | "PAID" | "CANCELLED"; revision: number; createdAt: string;
  paymentMethod?: string; paymentProvider?: string; paymentReference?: string; paymentDate?: string; paidAt?: string;
  periodStart?: string; periodEnd?: string; note?: string };
export type Client = { id: string; name: string; legalName: string; slug: string; status: string; contactEmail?: string; contactPhone?: string;
  manageable: boolean; license: License; activeUsers: number };
export type ClientDetail = { id: string; name: string; status: string; license: License; activeUsers: number; invoices: Invoice[];
  events: { id: string; action: string; createdAt: string; details: Record<string, unknown> }[] };
export async function saasGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await api.get<{ data: T }>(`/saas${path}`, { signal })).data.data;
}
export function saasPost(path: string, body: unknown) { return api.post(`/saas${path}`, body); }
export function saasPatch(path: string, body: unknown) { return api.patch(`/saas${path}`, body); }
export function useSaasAccount() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["saas", "account", user?.tenantId, user?.id],
    queryFn: ({ signal }) => saasGet<Account>("/me", signal),
    enabled: Boolean(user && !user.mustChangePassword), staleTime: 30_000, retry: false,
    refetchInterval: 60_000, refetchIntervalInBackground: false,
  });
}
export const licenseLabels: Record<LicenseStatus, string> = {
  LEGACY: "Accès historique", TRIAL: "En essai", ACTIVE: "Actif",
  GRACE: "Délai de grâce", EXPIRED: "Expiré", SUSPENDED: "Suspendu",
};
export const paymentLabels = { MOBILE_MONEY: "Mobile Money", BANK_TRANSFER: "Virement bancaire", CASH: "Espèces", CHEQUE: "Chèque", OTHER: "Autre" } as const;
export const invoiceLabels = { PENDING: "À régler", DECLARED: "À vérifier", PAID: "Réglé", CANCELLED: "Annulé" };
export function money(value: number) { return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(value)} GNF`; }
export function dateLabel(value?: string | null) {
  return value ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "Africa/Conakry" }).format(new Date(value)) : "—";
}
