import { useAuth } from "../../features/auth/auth.context";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useTenantSettings } from "../../features/settings/settings.context";
import { featureForPath } from "../../features/settings/module-access";
import { canAccessModulePath, firstAvailableModule } from "../../config/navigation";
import { useSaasAccount } from "../../features/saas/saas-api";
import { isModuleAllowedForPath } from "../../features/saas/module-access";
export default function ModuleRoute() {
  const { settings } = useTenantSettings();
  const { user } = useAuth();
  const pathname = useLocation().pathname;
  const feature = featureForPath(pathname);
  const account = useSaasAccount();
  if (!user) return <Navigate to="/login" replace />;
  if (pathname === "/" || !canAccessModulePath(user.role, pathname) || !isModuleAllowedForPath(pathname, account.data?.modules) ||
      (feature && !settings?.featureFlags[feature]))
    return <Navigate to={firstAvailableModule(user.role, settings?.featureFlags, account.data?.modules)} replace />;
  return <Outlet />;
}
