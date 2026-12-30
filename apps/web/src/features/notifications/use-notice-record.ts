import { useQuery } from "@tanstack/react-query";
import { useLocation } from "react-router-dom";
import { useAuth } from "../auth/auth.context";
import { useChangedInputs } from "../../lib/use-changed-inputs";

export function useNoticeRecord<T>(parameter: string, load: (id: string, signal: AbortSignal) => Promise<T>) {
  const location = useLocation();
  const { user } = useAuth();
  const rawId = new URLSearchParams(location.search).get(parameter);
  const id = rawId && /^[a-f\d]{24}$/i.test(rawId) ? rawId : null;
  const query = useQuery({
    queryKey: ["notice-detail", user?.tenantId, user?.id, parameter, id, location.key],
    queryFn: ({ signal }) => load(id!, signal),
    enabled: Boolean(user && id),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const changed = useChangedInputs([location.key, query.data]);
  return { record: changed ? query.data : undefined, error: id && query.isError ? query.error : null, pending: Boolean(id && query.isPending) };
}