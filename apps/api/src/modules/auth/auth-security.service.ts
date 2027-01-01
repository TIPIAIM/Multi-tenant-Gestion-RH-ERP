import mongoose, { Types } from "mongoose";
import { AuthSecurityEventModel, type SecurityEventKind } from "./auth-security.model.js";
import { deviceLabel, isUnusualDevice } from "./auth-security.policy.js";

export type LoginScope = { tenantId?: string; userId?: string };
const pending = new Set<Promise<unknown>>();
let minute = -1, writes = 0, dropped = 0, lastLimitMinute = -1;
export const authSecurityCaptureStatus = () => ({ dropped, pending: pending.size });
export const drainAuthSecurity = async () => { await Promise.allSettled([...pending]); };
// Best-effort, bounded capture: never block a login or queue unbounded writes during an outage.
export function captureAuthEvent(kind: SecurityEventKind, scope: LoginScope = {}, userAgent?: string, reason?: string) {
  const now = new Date(), slot = Math.floor(now.getTime() / 60000);
  if (slot !== minute) { minute = slot; writes = 0; }
  if (kind === "LOGIN_LIMITED" && slot === lastLimitMinute) return;
  if (mongoose.connection.readyState !== 1 || pending.size >= 64 || writes >= 120) { dropped++; return; }
  if (kind === "LOGIN_LIMITED") lastLimitMinute = slot;
  writes++;
  const tenantId = scope.tenantId && Types.ObjectId.isValid(scope.tenantId) ? new Types.ObjectId(scope.tenantId) : null;
  const userId = tenantId && scope.userId && Types.ObjectId.isValid(scope.userId) ? new Types.ObjectId(scope.userId) : null;
  const device = deviceLabel(userAgent);
  const task = (async () => {
    let unusualDevice = false;
    if (kind === "LOGIN_SUCCESS" && tenantId && userId) {
      const previous = await AuthSecurityEventModel.findOne({ tenantId, userId, kind: "LOGIN_SUCCESS" }).select("device").sort({ at: -1 }).lean().maxTimeMS(2000).exec();
      unusualDevice = isUnusualDevice(previous?.device, device);
    }
    await AuthSecurityEventModel.create({ tenantId, userId, kind, at: now, device, unusualDevice, reason: reason?.slice(0, 250) });
  })().catch(() => { dropped++; });
  pending.add(task);
  void task.finally(() => pending.delete(task));
}
