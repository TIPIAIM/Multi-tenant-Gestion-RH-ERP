import mongoose, { Types, type ClientSession } from "mongoose";
import { TenantModel } from "../tenants/tenant.model.js";
import { UserModel } from "../users/user.model.js";
import { commercialPlanNameKey, parseInitialSaasPlans, SaasCatalogError, type InitialSaasPlan } from "./saas-catalog-policy.js";
import { SaasEventModel, SaasPlanModel } from "./saas.models.js";
import { operatorAccounts } from "./saas-policy.js";

const catalogMarker = { action: "CATALOG_INITIALIZED", targetId: "initial-catalog-v1" };

async function findVerifiedOwner(accounts: string[], session: ClientSession) {
  for (const account of accounts) {
    const [tenantId, userId] = account.split(":");
    if (!tenantId || !userId) continue;
    const tenant = await TenantModel.exists({ _id: tenantId, saasInternal: true, status: "ACTIVE" }).session(session);
    if (!tenant) continue;
    const owner = await UserModel.exists({ _id: userId, tenantId, role: "TENANT_ADMIN", isActive: true, mustChangePassword: false }).session(session);
    if (owner) return new Types.ObjectId(userId);
  }
  throw new SaasCatalogError("Aucun compte propriétaire actif et confirmé. Terminez sa première connexion avant l'initialisation des offres.");
}

/** Import the configured offers exactly once. The marker and all catalog writes
 *  are atomic; subsequent restarts cannot overwrite owner edits. Existing
 *  matching names keep their IDs so historical licenses and calls stay intact. */
export async function provisionInitialSaasPlans(plans: InitialSaasPlan[], accounts = operatorAccounts()) {
  return mongoose.connection.transaction(async session => {
    if (await SaasEventModel.exists(catalogMarker).session(session)) return { status: "already_initialized" as const, created: 0, updated: 0 };
    const owner = await findVerifiedOwner(accounts, session);
    const existing = await SaasPlanModel.find().session(session).exec();
    const matches = plans.map(plan => {
      const rows = existing.filter(item => commercialPlanNameKey(item.name) === commercialPlanNameKey(plan.name));
      if (rows.length > 1) throw new SaasCatalogError("Des noms d'offres identiques existent déjà. Résolvez-les dans le catalogue avant l'import.");
      return { plan, row: rows[0] };
    });
    let created = 0, updated = 0;
    for (const { plan, row } of matches) {
      if (row) {
        if (row.name === plan.name && row.description === plan.description && row.monthlyPriceGnf === plan.monthlyPriceGnf &&
          row.maxUsers === plan.maxUsers && row.active === plan.active) continue;
        const result = await SaasPlanModel.findByIdAndUpdate(row._id, { $set: { ...plan, updatedBy: owner } }, { session, runValidators: true, returnDocument: "after" }).exec();
        if (!result) throw new SaasCatalogError("Une offre a changé pendant l'initialisation. Réessayez après vérification.");
        await SaasEventModel.create([{ actorUserId: owner, action: "PLAN_UPDATED", targetId: String(row._id),
          details: { source: "INITIAL_CATALOG", name: plan.name, monthlyPriceGnf: plan.monthlyPriceGnf, maxUsers: plan.maxUsers } }], { session });
        updated++;
      } else {
        const id = new Types.ObjectId();
        await SaasPlanModel.create([{ _id: id, ...plan, updatedBy: owner }], { session });
        await SaasEventModel.create([{ actorUserId: owner, action: "PLAN_CREATED", targetId: String(id),
          details: { source: "INITIAL_CATALOG", name: plan.name, monthlyPriceGnf: plan.monthlyPriceGnf, maxUsers: plan.maxUsers } }], { session });
        created++;
      }
    }
    await SaasEventModel.create([{ ...catalogMarker, actorUserId: owner, details: { created, updated, size: plans.length } }], { session });
    return { status: "initialized" as const, created, updated };
  });
}

export async function initializeSaasCatalog(): Promise<void> {
  try {
    const plans = parseInitialSaasPlans(process.env.SAAS_INITIAL_PLANS);
    if (!plans) return;
    const result = await provisionInitialSaasPlans(plans);
    if (result.status === "already_initialized") {
      console.info("[SaaS] Catalogue initial déjà traité. Les modifications de l'administrateur sont conservées.");
    } else {
      console.info(`[SaaS] Catalogue initialisé : ${result.created} offre(s) créée(s), ${result.updated} ajustée(s).`);
    }
  } catch (error) {
    // No secret, raw environment config, or Mongoose inputs in the logs.
    console.error("[SaaS] Initialisation du catalogue non effectuée. " + (error instanceof SaasCatalogError ? error.message : "Vérifiez Atlas, les index et la configuration."));
  }
}
