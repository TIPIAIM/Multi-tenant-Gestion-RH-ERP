import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { SecurityAuditModel } from "./audit.model.js";
import { buildAuditRecord, type AuditRecord } from "./audit.policy.js";
const pending = new Set<Promise<unknown>>();
let lastWarning = 0;
let dropped = 0;
let lastFailureAt: string | null = null;
export const getAuditCaptureStatus = () => ({ pending: pending.size, dropped, lastFailureAt });
function warn(reason: string) {
  dropped++;
  lastFailureAt = new Date().toISOString();
  if (Date.now() - lastWarning < 60000) return;
  lastWarning = Date.now();
  console.warn(JSON.stringify({event:"security_audit_write_unavailable",reason}));
}
function store(event: AuditRecord) {
  // A failed log write must never falsely fail an already completed mutation,
  // nor create an unbounded memory queue during an Atlas outage.
  if (mongoose.connection.readyState !== 1 || pending.size >= 128) { warn("unavailable_or_saturated"); return; }
  const write = SecurityAuditModel.create(event).catch(() => warn("write_failed"));
  pending.add(write);
  void write.finally(() => pending.delete(write));
}
export const createAuditMiddleware = (write: (event: AuditRecord) => void = store): RequestHandler => (req,res,next) => {
  res.once("finish", () => {
    try {
      const auth = req.auth ?? res.locals.auditActor;
      const event = buildAuditRecord({
        actor: auth ? {tenantId:String(auth.tenantId), userId:String(auth.userId), role:auth.role} : undefined,
        url:req.originalUrl, route:req.route?.path, method:req.method, status:res.statusCode,
        requestId:res.getHeader("X-Request-ID"),
      });
      if (event) write(event);
    } catch { warn("capture_failed"); }
  });
  next();
};
export const securityAudit = createAuditMiddleware();
export const drainSecurityAudit = async () => { await Promise.allSettled([...pending]); };
