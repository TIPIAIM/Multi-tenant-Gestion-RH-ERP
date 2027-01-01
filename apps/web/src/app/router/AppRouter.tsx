import { FilesRoute } from "../../pages/files/files-route";
import { lazy, Suspense } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "../../features/auth/auth.context";
import LoginPage from "../../pages/auth/LoginPage";
import { TrainingRoute } from "../../pages/trainings/training-route";
import { RecruitmentRoute } from "../../pages/recruitment/recruitment-route";
import { BackupsRoute } from "../../pages/backups/backups-route";
import ModuleRoute from "./ModuleRoute";
import ProtectedRoute from "./ProtectedRoute";
import WorkspaceLoading from "../../components/WorkspaceLoading";
import { useTenantSettings } from "../../features/settings/settings.context";

// Keep login light: private module code and styles load only when needed.
const DashboardLayout = lazy(() => import("../../layouts/DashboardLayout"));
const EmploymentDocumentsPage = lazy(() => import("../../pages/employment-documents/EmploymentDocumentsPage"));
const DashboardHomePage = lazy(() => import("../../pages/dashboard/DashboardHomePage"));
const OrganizationPage = lazy(() => import("../../pages/organisation/OrganizationPage"));
const AgentsPage = lazy(() => import("../../features/agents/AgentsPage"));
const TasksPage = lazy(() => import("../../pages/tasks/TasksPage"));
const AttendancePage = lazy(() => import("../../pages/attendance/AttendancePage"));
const UsersPage = lazy(() => import("../../pages/users/UsersPage"));
const LeavesPage = lazy(() => import("../../pages/leaves/LeavesPage"));
const RoadmapsPage = lazy(() => import("../../pages/roadmaps/RoadmapsPage"));
const EvaluationsPage = lazy(() => import("../../pages/evaluations/EvaluationsPage"));
const ReportsPage = lazy(() => import("../../pages/reports/ReportsPage"));
const PayrollPage = lazy(() => import("../../features/payroll/PayrollPage"));
const SettingsPage = lazy(() => import("../../pages/settings/SettingsPage"));
const AuditPage = lazy(() => import("../../pages/audit/AuditPage"));
const PieceTransfersPage = lazy(() => import("../../pages/piece-transfers/PieceTransfersPage"));
const LandingPage = lazy(() => import("../../pages/public/LandingPage"));
const CreateWorkspacePage = lazy(() => import("../../pages/public/CreateWorkspacePage"));
const ChangePasswordPage = lazy(() => import("../../pages/auth/ChangePasswordPage"));
const SaasPage = lazy(() => import("../../pages/saas/SaasPage"));
const PersonalPrivacyPage = lazy(() => import("../../pages/saas/SaasCompliancePanel").then(module => ({ default: module.PersonalPrivacyPage })));
const SaasRestrictedPage = lazy(() => import("../../pages/saas/SaasRestrictedPage"));
const SaasAccessGate = lazy(() => import("../../features/saas/SaasAccessGate"));
const StorageQuotaDialog = lazy(() => import("../../features/saas/StorageQuotaDialog"));

export default function AppRouter() {
  const { user, isBootstrapping } = useAuth();
  const { isLoading } = useTenantSettings();
  const { pathname, search } = useLocation();
  const tenantLink = new URLSearchParams(search).get("tenant")?.trim();
  const publicHome = pathname === "/" && !tenantLink;

  // Public marketing must remain readable while the old session is being checked.
  // A direct tenant invitation still keeps its tenant selector on the login URL.
  if ((isBootstrapping && !publicHome) || (!user && pathname === "/login" && isLoading)) {
    return <WorkspaceLoading />;
  }

  return (
    <Suspense fallback={publicHome && !user ? <main role="status" aria-live="polite" style={{ minHeight: "100svh", display: "grid", placeItems: "center", background: "#092d26", color: "#c6e88d", fontSize: "0.875rem" }}>Chargement de RH Plateforme…</main> : <WorkspaceLoading />}>
    {user && !user.mustChangePassword && <Suspense fallback={null}><StorageQuotaDialog key={`${user.tenantId}:${user.id}`}/></Suspense>}
    <Routes>
      <Route path="/" element={user ? <Navigate to={user.mustChangePassword ? "/change-password" : "/dashboard"} replace /> : tenantLink ? <Navigate to={`/login${search}`} replace /> : <LandingPage />} />
      <Route
        path="/login"
        element={user ? <Navigate to="/dashboard" replace /> : <LoginPage />}
      />
      <Route path="/register" element={<CreateWorkspacePage />} />
      <Route path="/change-password" element={user ? <ChangePasswordPage /> : <Navigate to="/login" replace />} />

      <Route element={<ProtectedRoute />}>
        <Route path="/confidentialite" element={<PersonalPrivacyPage />} />
        <Route element={<SaasAccessGate />}>
        <Route path="/acces-restreint" element={<SaasRestrictedPage />} />
        <Route element={<DashboardLayout />}>
          <Route path="/abonnement" element={<SaasPage />} />
          <Route element={<ModuleRoute />}>
            <Route path="backups" element={<BackupsRoute />} />
            <Route path="/files" element={<FilesRoute />} />
            <Route path="/dashboard" element={<DashboardHomePage />} />
            <Route path="/organisation" element={<OrganizationPage />} />
            <Route path="/agents" element={<AgentsPage />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/attendance" element={<AttendancePage />} />
            <Route path="/users" element={<UsersPage />} />
            <Route path="/leaves" element={<LeavesPage />} />
            <Route path="/roadmaps" element={<RoadmapsPage />} />
            <Route path="/evaluations" element={<EvaluationsPage />} />
            <Route path="/attestations" element={<EmploymentDocumentsPage />} />
            <Route path="/certificats" element={<EmploymentDocumentsPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/payroll" element={<PayrollPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/audit" element={<AuditPage />} />
            <Route path="piece-transfers" element={<PieceTransfersPage />} />
            <Route path="trainings" element={<TrainingRoute />} />
            <Route path="recruitment" element={<RecruitmentRoute />} />
          </Route>
        </Route>
        </Route>
      </Route>

      <Route
        path="*"
        element={<Navigate to={user ? "/dashboard" : "/login"} replace />}
      />
    </Routes>
    </Suspense>
  );
}
