import { filesRouteElement } from "../../pages/files/files-route";
import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "../../features/auth/auth.context";
import LoginPage from "../../pages/auth/LoginPage";
import { trainingRouteElement } from "../../pages/trainings/training-route";
import { recruitmentRouteElement } from "../../pages/recruitment/recruitment-route";
import { backupsRouteElement } from "../../pages/backups/backups-route";
import ModuleRoute from "./ModuleRoute";
import ProtectedRoute from "./ProtectedRoute";
import "./app-router.css";

// Keep login light: private module code and styles load only when needed.
const DashboardLayout = lazy(() => import("../../layouts/DashboardLayout"));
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
const PieceTransfersPage = lazy(() => import("../../pages/piece-transfers/PieceTransfersPage"));
const CreateWorkspacePage = lazy(() => import("../../pages/public/CreateWorkspacePage"));

function WorkspaceLoader() {
  return (
    <main className="app-router-loader">
      <div role="status">
        <span className="app-router-loader-mark">F</span>
        <p>Chargement de votre espace...</p>
      </div>
    </main>
  );
}

function SessionLoader() {
  return (
    <main className="app-router-loader">
      <div>
        <span className="app-router-loader-mark">F</span>
        <p>Vérification sécurisée de votre session…</p>
      </div>
    </main>
  );
}

export default function AppRouter() {
  const { user, isBootstrapping } = useAuth();

  if (isBootstrapping) {
    return <SessionLoader />;
  }

  return (
    <Suspense fallback={<WorkspaceLoader />}>
    <Routes>
      <Route
        path="/login"
        element={user ? <Navigate to="/dashboard" replace /> : <LoginPage />}
      />
      <Route path="/register" element={<CreateWorkspacePage />} />

      <Route element={<ProtectedRoute />}>
        <Route element={<DashboardLayout />}>
          {backupsRouteElement}
          {filesRouteElement}

          <Route element={<ModuleRoute />}>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<DashboardHomePage />} />
            <Route path="/organisation" element={<OrganizationPage />} />
            <Route path="/agents" element={<AgentsPage />} />
            <Route path="/tasks" element={<TasksPage />} />
            <Route path="/attendance" element={<AttendancePage />} />
            <Route path="/users" element={<UsersPage />} />
            <Route path="/leaves" element={<LeavesPage />} />
            <Route path="/roadmaps" element={<RoadmapsPage />} />
            <Route path="/evaluations" element={<EvaluationsPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/payroll" element={<PayrollPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="piece-transfers" element={<PieceTransfersPage />} />
            {trainingRouteElement}
            {recruitmentRouteElement}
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
