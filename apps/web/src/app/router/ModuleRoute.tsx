import { useAuth } from "../../features/auth/auth.context";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useTenantSettings } from "../../features/settings/settings.context";
import { featureForPath } from "../../features/settings/module-access";
import { canAccessModulePath } from "../../config/navigation";
export default function ModuleRoute() {
  const { settings } = useTenantSettings();
  const { user } = useAuth();
  const pathname = useLocation().pathname;
  const feature = featureForPath(pathname);
  if (!user || !canAccessModulePath(user.role, pathname))
    return <Navigate to="/dashboard" replace />;
  if (!feature) return <Outlet />;
  if (!settings?.featureFlags[feature])
    return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}
