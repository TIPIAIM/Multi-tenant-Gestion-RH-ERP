import mongoose, { type ClientSession } from "mongoose";
import { AppError } from "../../core/errors/app-error.js";
import { TenantModel } from "../tenants/tenant.model.js";
import { UserModel } from "../users/user.model.js";
import type { TenantDocument } from "../tenants/tenant.types.js";
import { licenseBlocksAccess } from "./saas-policy.js";

/**
 * Managed licenses serialize seat-consuming writes using the tenant revision
 * inside the same MongoDB transaction as the account creation/activation.
 * Existing inactive accounts do not consume a seat.
 */
export async function withLicensedSeat<T>(
  tenant: TenantDocument, consumesSeat: boolean, existingUserId: string | null,
  operation: (session?: ClientSession) => Promise<T>,
): Promise<T> {
  if (!consumesSeat) return operation();
  // A legacy tenant may receive its first managed license concurrently. Always lock
  // seat-consuming operations, and check the current license in the transaction.
  return mongoose.connection.transaction(async session => {
    const fresh = await TenantModel.findOneAndUpdate({ _id: tenant._id, status: "ACTIVE" },
      { $inc: { saasRevision: 1 } }, { returnDocument: "after", session }).exec();
    if (!fresh) throw new AppError("Entreprise inactive.", 403, "SAAS_TENANT_INACTIVE");
    if (licenseBlocksAccess(fresh.saasLicense)) {
      throw new AppError("Votre licence est expirée ou suspendue.", 402, "SAAS_LICENSE_REQUIRED");
    }
    if (fresh.saasLicense) {
      const alreadyActive = existingUserId ? await UserModel.exists({
        _id: existingUserId, tenantId: fresh._id, isActive: true,
      }).session(session) : null;
      if (!alreadyActive) {
        const used = await UserModel.countDocuments({ tenantId: fresh._id, isActive: true }).session(session).exec();
        if (used >= fresh.saasLicense.maxUsers) {
          throw new AppError("La limite de comptes actifs de votre licence est atteinte.", 409, "SAAS_SEAT_LIMIT");
        }
      }
    }
    return operation(session);
  });
}
