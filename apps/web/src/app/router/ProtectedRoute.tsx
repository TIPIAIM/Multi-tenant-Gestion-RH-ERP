import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../../features/auth/auth.context";
import { useTenantSettings } from "../../features/settings/settings.context";
import WorkspaceLoading from "../../components/WorkspaceLoading";
import { useSaasAccount } from "../../features/saas/saas-api";

export default function ProtectedRoute() {
  const { user, logout } = useAuth();
  const { settings, isLoading, refetch } = useTenantSettings();
  const location = useLocation();
  const account = useSaasAccount();

  if (!user) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname }}
      />
    );
  }

  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  // Privacy requests remain reachable without the ERP shell or a billing module.
  if (location.pathname.replace(/\/+$/, "").toLowerCase() === "/confidentialite") return <Outlet />;

  // The control plane and recovery screen must not depend on RH settings loading.
  if (account.data?.owner || account.data?.license.blocked) return <Outlet />;

  if (!settings) {
    return isLoading ? <WorkspaceLoading /> : (
      <WorkspaceLoading
        onRetry={() => void refetch()}
        onSignOut={() => void logout().catch(() => {})}
      />
    );
  }

  return <Outlet />;
}
