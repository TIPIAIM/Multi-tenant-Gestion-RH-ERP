import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../auth/auth.context";
import { getPieceTransferNotifications } from "./piece-transfer.api";
import { notificationPollingInterval } from "../notifications/polling-interval";

export function usePieceTransferNotifications(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["piece-transfers", "notifications", user?.tenantId, user?.id],
    queryFn: ({ signal }) => getPieceTransferNotifications({ page: 1, limit: 1 }, signal),
    enabled: Boolean(enabled && user?.tenantId && user?.id),
    staleTime: 10_000,
    retry: false,
    refetchInterval: current => notificationPollingInterval(current.state, 15_000),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchOnMount: "always",
  });
}
