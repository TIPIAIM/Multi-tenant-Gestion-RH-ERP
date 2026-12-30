import { useAuth } from "../../features/auth/auth.context";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useTenantSettings } from "../../features/settings/settings.context";
import { featureForPath } from "../../features/settings/module-access";
import { canAccessModulePath } from "../../config/navigation";
import { useSaasAccount } from "../../features/saas/saas-api";
import { isModuleAllowedForPath } from "../../features/saas/module-access";
export default function ModuleRoute() {
  const { settings } = useTenantSettings();
  const { user } = useAuth();
  const pathname = useLocation().pathname;
  const feature = featureForPath(pathname);
  const account = useSaasAccount();
  if (!user || !canAccessModulePath(user.role, pathname) || !isModuleAllowedForPath(pathname, account.data?.modules))
    return <Navigate to="/dashboard" replace />;
  if (!feature) return <Outlet />;
  if (!settings?.featureFlags[feature])
    return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}
