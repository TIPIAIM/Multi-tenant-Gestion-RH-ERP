import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../../features/auth/auth.context";
import { useTenantSettings } from "../../features/settings/settings.context";
import WorkspaceLoading from "../../components/WorkspaceLoading";

export default function ProtectedRoute() {
  const { user, logout } = useAuth();
  const { settings, isLoading, refetch } = useTenantSettings();
  const location = useLocation();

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
