import mongoose, { Types } from "mongoose";
import { TenantModel } from "../tenants/tenant.model.js";
import { UserModel } from "../users/user.model.js";
import { SaasEventModel } from "./saas.models.js";
import { OwnerBootstrapError, parseOwnerBootstrap, SAAS_OWNER_SLUG, type OwnerBootstrap } from "./saas-owner-config.js";

type Result = "created" | "already_initialized";

/** The reserved workspace, user and audit event are committed together.
 *  Existing accounts are never promoted, reactivated or assigned a new password.
 */
export async function provisionOwner(config: OwnerBootstrap): Promise<Result> {
  await TenantModel.createIndexes();
  await UserModel.createIndexes();
  const tenantId = new Types.ObjectId(config.tenantId);
  const userId = new Types.ObjectId(config.userId);
  return mongoose.connection.transaction<Result>(async session => {
    const tenant = await TenantModel.findOne({ $or: [{ _id: tenantId }, { slug: SAAS_OWNER_SLUG }] }).session(session).exec();
    const user = await UserModel.findById(userId).session(session).exec();
    if (tenant || user) {
      if (tenant && user && tenant.slug === SAAS_OWNER_SLUG && String(tenant._id) === config.tenantId &&
        tenant.status === "ACTIVE" && tenant.saasInternal === true && !tenant.saasLicense && String(user.tenantId) === config.tenantId &&
        String(user._id) === config.userId && user.role === "TENANT_ADMIN" && user.isActive && user.email === config.email &&
        await SaasEventModel.exists({ tenantId, actorUserId: userId, targetId: config.userId, action: "OWNER_CREATED" }).session(session)) {
        // The owner may have changed their password since the first deployment.
        return "already_initialized";
      }
      throw new OwnerBootstrapError("L'espace réservé ou un identifiant est déjà utilisé. Aucun compte existant ne sera modifié.");
    }
    if (await UserModel.exists({ tenantId }).session(session)) {
      throw new OwnerBootstrapError("Des comptes préexistants utilisent cet identifiant d'espace. Création refusée.");
    }
    await TenantModel.create([{
      _id: tenantId,
      slug: SAAS_OWNER_SLUG,
      name: "Administration SaaS",
      legalName: "Espace interne — Administration SaaS",
      status: "ACTIVE",
      saasInternal: true,
      contactEmail: config.email,
      branding: { primaryColor: "#046242", secondaryColor: "#0B2536", accentColor: "#E9B521" },
    }], { session });
    await UserModel.create([{
      _id: userId,
      tenantId,
      agentId: null,
      fullName: config.fullName,
      email: config.email,
      passwordHash: config.passwordHash,
      role: "TENANT_ADMIN",
      isActive: true,
      mustChangePassword: true,
      emailVerifiedAt: null,
    }], { session });
    await SaasEventModel.create([{
      tenantId, actorUserId: userId, targetId: config.userId, action: "OWNER_CREATED", details: { source: "SERVER_BOOTSTRAP" },
    }], { session });
    return "created";
  });
}

/** Opt-in startup step. A failed setup does not stop existing customers' ERP. */
export async function initializeSaasOwner(): Promise<void> {
  try {
    const config = parseOwnerBootstrap(process.env.SAAS_OWNER_BOOTSTRAP);
    if (!config) return;
    const result = await provisionOwner(config);
    console.info(result === "created"
      ? "[SaaS] Compte propriétaire initialisé. Changez le mot de passe temporaire et retirez SAAS_OWNER_BOOTSTRAP."
      : "[SaaS] Compte propriétaire déjà initialisé. Aucun changement de mot de passe.");
  } catch (error) {
    // Mongoose errors can include inputs. Keep the log safe and do not abort startup.
    console.error("[SaaS] Initialisation du propriétaire non effectuée. " + (error instanceof OwnerBootstrapError
      ? error.message : "Vérifiez la connexion Atlas, les index et les transactions."));
  }
}
