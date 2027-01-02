import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { moduleReferencesRouter } from "./modules/saas/module-references.routes.js";
import { createWorkspaceNoticeMiddleware, workspaceNoticeRouter } from "./modules/auth/workspace-notices.js";
import { employmentDocumentRouter } from "./modules/employment-documents/employment-document.routes.js";
import { auditRouter } from "./modules/audit/audit.routes.js";
import { securityAudit } from "./modules/audit/audit.middleware.js";
import { trainingRouter } from "./modules/trainings/training.routes.js";
import { payrollRouter } from "./modules/payroll/payroll.routes.js";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env.js";
import { isTrustedWebOrigin } from "./config/web-origin.js";

import { getDatabaseStatus, checkDatabaseReadiness } from "./config/database.js";
import { requestMonitoring } from "./middlewares/request-monitoring.middleware.js";
import { saasRouter } from "./modules/saas/saas.routes.js";
import { requireTrustedMutationOrigin } from "./middlewares/mutation-origin.middleware.js";
import {
  errorMiddleware,
  notFoundMiddleware,
} from "./middlewares/error.middleware.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { tenantRouter } from "./modules/tenants/tenant.routes.js";
import { organizationRouter } from "./modules/organisation/organization.routes.js";
import { agentRouter } from "./modules/agents/agent.routes.js";
import { taskRouter } from "./modules/tasks/task.routes.js";
import { attendanceRouter } from "./modules/attendance/attendance.routes.js";
import { userManagementRouter } from "./modules/users/user-management.routes.js";
import { leaveRouter } from "./modules/leaves/leave.routes.js";
import { roadmapRouter } from "./modules/roadmaps/roadmap.routes.js";
import { evaluationRouter } from "./modules/evaluations/evaluation.routes.js";
import { managementReportRouter } from "./modules/reports/report.routes.js";
import { settingsRouter } from "./modules/settings/settings.routes.js";

import { recruitmentRouter } from "./modules/recruitment/recruitment.routes.js";
import { pieceTransferRouter } from "./modules/piece-transfers/piece-transfer.routes.js";
import { backupRouter } from "./modules/backups/backup.routes.js";

import { filesRouter } from "./modules/files/files.routes.js";
import { serveFrontend } from "./core/serve-frontend.js";
import { isStaging, stagingAccessGate } from "./config/staging.js";
export const app = express();

app.disable("x-powered-by");

if (env.nodeEnv === "production") {
  app.set("trust proxy", 1);
}

app.use(helmet());
if (isStaging()) app.use(stagingAccessGate(process.env.RH_STAGING_ACCESS_KEY!));

app.use(
  cors({
    origin: (origin, callback) => callback(null, !origin || isTrustedWebOrigin(origin)),
    credentials: true,
    methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "x-tenant-slug", "Authorization"],
  })
);

app.use(cookieParser());

app.use("/api/v1", requestMonitoring);
app.use("/api/v1", securityAudit);
app.use("/api/v1", requireTrustedMutationOrigin);

app.use(express.json({ limit: "1mb" }));
app.use(
  express.urlencoded({
    extended: true,
    limit: "1mb",
  })
);

app.get("/api/v1/health", (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.status(200).json({
    success: true,
    service: "fades-rh-api",
    ...(isStaging() ? { environment: "staging" } : {}),
    message: "API opérationnelle",
    database: getDatabaseStatus(),
    timestamp: new Date().toISOString(),
  });
});

// Readiness for Render/uptime monitoring. Unlike liveness, return HTTP 503
// if the database cannot respond within a bounded time.
app.get("/api/v1/ready", async (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  const result = await checkDatabaseReadiness();
  response.status(result.ready ? 200 : 503).json({
    success: result.ready,
    service: "fades-rh-api",
    ...(isStaging() ? { environment: "staging" } : {}),
    database: result.database,
    timestamp: new Date().toISOString(),
  });
});

app.use("/api/v1", createWorkspaceNoticeMiddleware());
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/tenants", tenantRouter);
app.use("/api/v1/saas", saasRouter);
app.use("/api/v1/organisation", organizationRouter);
app.use("/api/v1/agents", agentRouter);
app.use("/api/v1/references", moduleReferencesRouter);
app.use("/api/v1/tasks", taskRouter);
app.use("/api/v1/attendance", attendanceRouter);
app.use("/api/v1/admin-users", userManagementRouter);
app.use("/api/v1/leaves", leaveRouter);
app.use("/api/v1/roadmaps", roadmapRouter);
app.use("/api/v1/evaluations", evaluationRouter);
app.use("/api/v1/reports", managementReportRouter);
app.use("/api/v1/settings", settingsRouter);

app.use("/api/v1/piece-transfers", pieceTransferRouter);

app.use("/api/v1/payroll", payrollRouter);

app.use("/api/v1/trainings", trainingRouter);
app.use("/api/v1/recruitment", recruitmentRouter);
app.use("/api/v1/backups", backupRouter);

app.use("/api/v1/files", filesRouter);
app.use("/api/v1/audit", auditRouter);
app.use("/api/v1/employment-documents", employmentDocumentRouter);
app.use("/api/v1/workspace-notices", workspaceNoticeRouter);
app.use("/api/v1/dashboard", dashboardRouter);

serveFrontend(app);

app.use(notFoundMiddleware);
app.use(errorMiddleware);
