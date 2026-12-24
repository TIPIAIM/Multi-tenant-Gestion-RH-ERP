import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../auth/auth.context";
import { api } from "../../lib/api";

export type DocumentMarks = {
  revision: number;
  stamp: boolean;
  signature: boolean;
};
export function useDocumentMarks(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["document-marks", user?.tenantId, user?.id],
    queryFn: async () =>
      (await api.get<{ data: DocumentMarks }>("/settings/document-marks")).data
        .data,
    enabled: Boolean(user && enabled),
    staleTime: 30_000,
    retry: false,
  });
}
