import { useQuery } from "@tanstack/react-query";
import { saasGet, saasPost } from "./saas-api";

export type AlertKind = "RENEWAL" | "PAYMENT" | "SUPPORT" | "FOLLOWUP" | "RISK" | "CONTRACT" | "STORAGE";
export type AlertVariant = "RENEWAL_30" | "RENEWAL_7" | "RENEWAL_24H" | "RENEWAL_EXPIRED" | "PAYMENT_7" | "PAYMENT_30" | "PAYMENT_DECLARED"
  | "SUPPORT_CUSTOMER" | "FOLLOWUP_DUE" | "FOLLOWUP_UPCOMING" | "AT_RISK" | "NON_RENEWAL" | "CONTRACT_30" | "CONTRACT_7" | "CONTRACT_TODAY" | "CONTRACT_EXPIRED" | "STORAGE_70" | "STORAGE_85" | "STORAGE_95" | "STORAGE_EXCEEDED";
export type AlertTarget = { area: "clients" | "relationships" | "support" | "contracts" | "storage"; id: string };
export type CommercialAlert = { eventKey: string; kind: AlertKind; variant: AlertVariant; severity: 1 | 2 | 3; date: string;
  companyName: string; target: AlertTarget; read: boolean; reference?: string; amountGnf?: number; topic?: string; storagePercent?: number; storageLimitMiB?: number };
export type AlertFilters = { kind: "ALL" | AlertKind; state: "ALL" | "UNREAD" | "READ"; q: string; page: number };
export const defaultAlertFilters: AlertFilters = { kind: "ALL", state: "ALL", q: "", page: 1 };
export type AlertFeed = { counts: { kind: AlertKind; total: number; unread: number; urgent: number }[]; active: number; unread: number;
  urgent: number; items: CommercialAlert[]; total: number; page: number; limit: number; asOf: string };

export function useCommercialAlerts(userKey: string, enabled: boolean, filters: AlertFilters | null) {
  return useQuery({
    queryKey: ["saas", "alerts", userKey, filters ?? "summary"],
    enabled, retry: false, staleTime: 30_000,
    refetchInterval: 60_000, refetchIntervalInBackground: false,
    queryFn: ({ signal }) => {
      const params = filters ? new URLSearchParams({ ...filters, page: String(filters.page), summary: "0" }) : new URLSearchParams({ summary: "1" });
      return saasGet<AlertFeed>("/platform/alerts?" + params.toString(), signal);
    },
  });
}

export async function updateCommercialAlertState(keys: string[], read: boolean) {
  const response = await saasPost("/platform/alerts/state", { keys, read });
  return response.data.data as { matched: number; skipped: number };
}
