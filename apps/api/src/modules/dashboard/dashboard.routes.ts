import { Router } from "express";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { getDashboardPerformance } from "./performance.service.js";

import { getKpiTracking } from "./kpi-tracking.service.js";
import { trackingQuerySchema } from "./kpi-tracking.policy.js";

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