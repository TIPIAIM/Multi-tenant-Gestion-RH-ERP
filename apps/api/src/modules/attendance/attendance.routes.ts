import { recordWorkspaceNotice } from "../auth/workspace-notices.js";
import {getAttendanceDashboard} from "./attendance.dashboard.js";
import {resolveAttendanceActor} from "./attendance.access.js";
import {attendanceStatsQuerySchema} from "./attendance.schema.js";
import {AppError} from "../../core/errors/app-error.js";
import { requireTenantFeature } from "../../middlewares/feature.middleware.js";
import { Router } from "express";
import {
  requireAuth,
  requirePermissions,
} from "../../middlewares/auth.middleware.js";
import {
  tenantContextMiddleware,
} from "../../middlewares/tenant-context.middleware.js";
import {
  checkInSelfController,
  checkOutSelfController,
  createManualAttendanceController,
  deleteAttendanceController,
  getAttendanceController,
  getAttendanceStatsController,
  getMyAttendanceTodayController,
  listAttendanceEventsController,
  listAttendancesController,
  updateAttendanceController,
} from "./attendance.controller.js";

export const attendanceRouter = Router();

attendanceRouter.use(requireAuth);
attendanceRouter.use(tenantContextMiddleware);
attendanceRouter.use(requireTenantFeature("attendance"));
attendanceRouter.use(recordWorkspaceNotice("attendance"));

attendanceRouter.get("/dashboard-series",requirePermissions("ATTENDANCE_VIEW"),async(req,res,next)=>{
 try{
  if(!req.tenant||!req.auth)throw new AppError("Authentification requise.",401,"AUTH_REQUIRED");
  const query=attendanceStatsQuerySchema.parse(req.query),dateTo=query.dateTo??new Date().toISOString().slice(0,10);
  const dateFrom=query.dateFrom??new Date(Date.parse(`${dateTo}T00:00:00Z`)-6*86400000).toISOString().slice(0,10);
  const actor=await resolveAttendanceActor(req.tenant,req.auth.userId);
  res.setHeader("Cache-Control","no-store");
  const series=await getAttendanceDashboard(req.tenant,actor,dateFrom,dateTo);
  res.json({success:true,data:series});
 }catch(error){next((error as {code?:number})?.code===50?new AppError("Les graphiques du pointage sont temporairement indisponibles. Réessayez.",503,"DASHBOARD_QUERY_TIMEOUT"):error);}
});

attendanceRouter.get(
  "/stats",
  requirePermissions("ATTENDANCE_VIEW"),
  getAttendanceStatsController,
);

attendanceRouter.get(
  "/me/today",
  getMyAttendanceTodayController,
);

attendanceRouter.post(
  "/check-in",
  checkInSelfController,
);

attendanceRouter.post(
  "/check-out",
  checkOutSelfController,
);

attendanceRouter.get(
  "/",
  requirePermissions("ATTENDANCE_VIEW"),
  listAttendancesController,
);

attendanceRouter.post(
  "/manual",
  requirePermissions("ATTENDANCE_MANAGE"),
  createManualAttendanceController,
);

attendanceRouter.get(
  "/:id/events",
  requirePermissions("ATTENDANCE_VIEW"),
  listAttendanceEventsController,
);

attendanceRouter.get(
  "/:id",
  requirePermissions("ATTENDANCE_VIEW"),
  getAttendanceController,
);

attendanceRouter.patch(
  "/:id",
  requirePermissions("ATTENDANCE_MANAGE"),
  updateAttendanceController,
);
attendanceRouter.delete(
  "/:id",
  requirePermissions("ATTENDANCE_MANAGE"),
  deleteAttendanceController,
);
