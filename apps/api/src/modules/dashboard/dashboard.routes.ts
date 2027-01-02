import { Router } from "express";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { getDashboardPerformance } from "./performance.service.js";

import { getKpiTracking } from "./kpi-tracking.service.js";
import { trackingQuerySchema } from "./kpi-tracking.policy.js";

import { getPeriodicPerformanceReport } from "./periodic-report.service.js";
import { reportQuerySchema, reportExportSchema } from "./periodic-report.policy.js";
import { reportFilename, renderPeriodicReportCsv, renderPeriodicReportPdf } from "./periodic-report.export.js";

export const dashboardRouter = Router();
dashboardRouter.use(requireAuth, tenantContextMiddleware);
dashboardRouter.get("/performance", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const data = await getDashboardPerformance(req.tenant!, req.auth!.userId);
  return res.json({ success: true, data });
});


dashboardRouter.get("/kpi-tracking", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const query = trackingQuerySchema.parse(req.query);
  const data = await getKpiTracking(req.tenant!, req.auth!.userId, query);
  return res.json({ success: true, data });
});

dashboardRouter.get("/periodic-report", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const data = await getPeriodicPerformanceReport(req.tenant!, req.auth!.userId, reportQuerySchema.parse(req.query));
  return res.json({ success: true, data });
});
dashboardRouter.get("/periodic-report/export", async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  const { format, ...query } = reportExportSchema.parse(req.query);
  // Recompute the report from authenticated tenant and current role for each download.
  const report = await getPeriodicPerformanceReport(req.tenant!, req.auth!.userId, query);
  const body = format === "pdf" ? await renderPeriodicReportPdf(report, req.tenant!.branding?.primaryColor) : renderPeriodicReportCsv(report);
  res.setHeader("Content-Type", format === "pdf" ? "application/pdf" : "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="' + reportFilename(report, format) + '"');
  return res.send(body);
});