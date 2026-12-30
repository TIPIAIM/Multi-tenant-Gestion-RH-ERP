import { lazy, useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import WorkspaceLoading from "../../components/WorkspaceLoading";
import { useSaasAccount } from "./saas-api";
import { resolveSaasRoute } from "./saas-route";

const SaasPage = lazy(() => import("../../pages/saas/SaasPage"));

export default function SaasAccessGate() {
  const account = useSaasAccount();
  const { pathname } = useLocation();
  const { refetch } = account;
  useEffect(() => {
    const refresh = () => { void refetch(); };
    window.addEventListener("rh:saas-access-check", refresh);
    return () => window.removeEventListener("rh:saas-access-check", refresh);
  }, [refetch]);
  if (account.isLoading) return <WorkspaceLoading />;
  const mode = resolveSaasRoute(Boolean(account.data?.license.blocked), pathname, Boolean(account.data?.owner));
  if (mode === "redirect") return <Navigate to="/abonnement" replace />;
  if (mode === "recovery" || mode === "owner") return <SaasPage standalone />;
  // The API is authoritative even if this status request fails.
  return <Outlet />;
}
