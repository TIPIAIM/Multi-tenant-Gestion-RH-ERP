import { Router } from "express";
import { z } from "zod";
import { requireAuth, requirePermissions } from "../../middlewares/auth.middleware.js";
import { tenantContextMiddleware } from "../../middlewares/tenant-context.middleware.js";
import { SecurityAuditModel } from "./audit.model.js";
import { auditModules } from "./audit.policy.js";
import { UserModel } from "../users/user.model.js";
import { AppError } from "../../core/errors/app-error.js";

export const auditRouter = Router();
auditRouter.use(requireAuth, tenantContextMiddleware, requirePermissions("AUDIT_VIEW"));
const filters = z.object({
  module:z.enum(auditModules).optional(),
  outcome:z.enum(["SUCCESS","DENIED","ERROR"]).optional(),
  actorId:z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  page:z.coerce.number().int().min(1).max(200).default(1),
  since:z.iso.datetime().optional(),
  until:z.iso.datetime().optional(),
});
auditRouter.get("/", async (req,res,next) => {
  try {
    if (!req.auth || !req.tenant) throw new AppError("Authentification requise.",401,"AUTH_REQUIRED");
    const {page,since,until,...selected}=filters.parse(req.query);
    const tenantId=String(req.tenant._id);
    const snapshot = new Date(Math.min(until ? Date.parse(until) : Date.now(), Date.now()));
    const start = since ? new Date(since) : undefined;
    if (start && start > snapshot) throw new AppError("La période sélectionnée est invalide.",400,"AUDIT_DATE_RANGE_INVALID");
    const query={tenantId,...selected,occurredAt:{$lte:snapshot,...(start ? {$gte:start}: {})}};
    const rows=await SecurityAuditModel.find(query).sort({occurredAt:-1,_id:-1}).skip((page-1)*30).limit(31).lean().exec();
    const actorIds=[...new Set(rows.map(row=>row.actorId))];
    const users=actorIds.length ? await UserModel.find({tenantId:req.tenant._id,_id:{$in:actorIds}}).select("_id fullName").lean().exec() : [];
    const names=new Map(users.map(user=>[String(user._id),user.fullName]));
    res.setHeader("Cache-Control","no-store");
    res.json({success:true,data:{items:rows.slice(0,30).map(row=>({
      id:String(row._id),actorId:row.actorId,actorName:names.get(row.actorId)??null,
      actorRole:row.actorRole,module:row.module,method:row.method,route:row.route,
      resourceIds:row.resourceIds,status:row.status,outcome:row.outcome,
      requestId:row.requestId,occurredAt:row.occurredAt,
    })),page,until:snapshot.toISOString(),hasMore:rows.length>30 && page<200}});
  } catch(error) { next(error); }
});
