import { lazy, useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import WorkspaceLoading from "../../components/WorkspaceLoading";
import { useSaasAccount } from "./saas-api";
import { resolveSaasRoute } from "./saas-route";
import { useAuth } from "../auth/auth.context";
import { useTenantSettings } from "../settings/settings.context";
import { firstAvailableModule } from "../../config/navigation";
import { isModuleAllowedForPath } from "./module-access";
import { modulePath } from "../../config/module-path";

const SaasPage = lazy(() => import("../../pages/saas/SaasPage"));

export default function SaasAccessGate() {
  const account = useSaasAccount();
  const { user } = useAuth();
  const { settings } = useTenantSettings();
  const { pathname } = useLocation();
  const { refetch } = account;
  useEffect(() => {
    const refresh = () => { void refetch(); };
    window.addEventListener("rh:saas-access-check", refresh);
    return () => window.removeEventListener("rh:saas-access-check", refresh);
  }, [refetch]);
  if (account.isLoading) return <WorkspaceLoading />;
  const billingAllowed = Boolean(account.data?.operator) || isModuleAllowedForPath("/abonnement", account.data?.modules);
  const mode = resolveSaasRoute(Boolean(account.data?.license.blocked), pathname, Boolean(account.data?.owner), billingAllowed);
  if (mode === "redirect") return <Navigate to="/abonnement" replace />;
  if (mode === "recovery" || mode === "owner") return <SaasPage standalone />;
  if (user) {
    const fallback = firstAvailableModule(user.role, settings?.featureFlags, account.data?.modules);
    if (mode === "unavailable") return <Navigate to={fallback} replace />;
    if (modulePath(pathname) === "/acces-restreint") {
      return fallback === "/acces-restreint" ? <Outlet /> : <Navigate to={fallback} replace />;
    }
  }
  // The API is authoritative even if this status request fails.
  return <Outlet />;
}
