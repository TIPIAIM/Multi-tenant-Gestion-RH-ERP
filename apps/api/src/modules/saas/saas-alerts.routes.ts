import { Router, type Request, type RequestHandler } from "express";
import { Types } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { isSaasOperator } from "./saas-policy.js";
import { alertsQuerySchema, alertStateSchema } from "./saas-alerts.policy.js";
import { getCommercialAlerts, setCommercialAlertState } from "./saas-alerts.service.js";

const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => {
  try { await fn(req, res, next); } catch (error) { next(error); }
};
function recipient(req: Request) {
  return { tenantId: new Types.ObjectId(req.auth!.tenantId), userId: new Types.ObjectId(req.auth!.userId) };
}

export const saasAlertsRouter = Router();
saasAlertsRouter.use((req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!isSaasOperator(req.auth)) return next(new AppError("Accès réservé au propriétaire SaaS.", 403, "SAAS_ALERTS_FORBIDDEN"));
  next();
});
saasAlertsRouter.get("/", handle(async (req, res) => {
  const input = alertsQuerySchema.parse(req.query);
  res.json({ success: true, data: await getCommercialAlerts(recipient(req), input, new Date(), req.tenant?.saasInternal === true) });
}));
saasAlertsRouter.post("/state", handle(async (req, res) => {
  const { keys, read } = alertStateSchema.parse(req.body);
  res.json({ success: true, data: await setCommercialAlertState(recipient(req), keys, read, new Date(), req.tenant?.saasInternal === true) });
}));
