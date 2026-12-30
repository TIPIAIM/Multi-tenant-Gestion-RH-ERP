import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

export const STAGING_DATABASE = "rh_plateforme_recette";
const stagingHost = /^rh-plateforme-recette(?:-[a-z0-9]+)*\.onrender\.com$/;

export function isStaging(source: NodeJS.ProcessEnv = process.env): boolean {
  return source.RH_DEPLOYMENT_ENV === "staging";
}

function fail(field: string): never {
  // Never expose a URI, password or other environment value in startup logs.
  throw new Error(`[Recette] Configuration refusée : ${field}. Vérifiez les paramètres du service isolé.`);
}

export function validateStagingConfig(source: NodeJS.ProcessEnv = process.env): void {
  const renderUrl = source.RENDER_EXTERNAL_URL;
  if (!isStaging(source)) {
    if (renderUrl && /^https:\/\/rh-plateforme-recette(?:-|\.onrender\.com)/.test(renderUrl)) fail("RH_DEPLOYMENT_ENV=staging requis");
    return;
  }
  if (source.NODE_ENV !== "production") fail("NODE_ENV=production requis");
  let web: URL;
  try { web = new URL(source.WEB_URL ?? ""); } catch { return fail("WEB_URL"); }
  if (web.protocol !== "https:" || !stagingHost.test(web.hostname) || web.username || web.password || web.port || web.pathname !== "/" || web.search || web.hash) fail("WEB_URL de recette HTTPS");
  if (renderUrl && renderUrl.replace(/\/$/, "") !== web.origin) fail("RENDER_EXTERNAL_URL différent du service de recette");
  let mongo: URL;
  try { mongo = new URL(source.MONGODB_URI ?? ""); } catch { return fail("MONGODB_URI"); }
  // A distinct Atlas project, cluster, database and limited database user are mandatory.
  if (mongo.protocol !== "mongodb+srv:" || !/^rh-recette\.[a-z0-9]+\.mongodb\.net$/.test(mongo.hostname) ||
      mongo.hostname !== source.RH_STAGING_ATLAS_HOST || mongo.username !== "rh_recette" || !mongo.password ||
      mongo.port || mongo.pathname !== `/${STAGING_DATABASE}` || mongo.hash) fail("URI Atlas dédiée à rh-recette / rh_plateforme_recette");
  for (const [name, value] of mongo.searchParams) {
    if (!["retryWrites", "w", "appName"].includes(name) || (name === "retryWrites" && value !== "true") || (name === "w" && value !== "majority")) fail("options MongoDB non autorisées en recette");
  }
  const access = source.RH_STAGING_ACCESS_KEY ?? "";
  if (!/^[a-fA-F0-9]{64}$/.test(access)) fail("RH_STAGING_ACCESS_KEY : 32 octets aléatoires en hexadécimal");
  const accessSecret = source.JWT_ACCESS_SECRET ?? "";
  const refreshSecret = source.JWT_REFRESH_SECRET ?? "";
  if (accessSecret.length < 32 || refreshSecret.length < 32 || accessSecret === refreshSecret || accessSecret === access || refreshSecret === access) fail("secrets JWT de recette distincts");
  if (!source.SAAS_OPERATOR_ACCOUNTS?.split(",").every(pair => /^[a-f\d]{24}:[a-f\d]{24}$/i.test(pair.trim()))) fail("SAAS_OPERATOR_ACCOUNTS de recette");
  // Disallow inherited production integrations. File/backup tests require separate storage.
  if (source.RH_BACKUP_AUTOMATIC_ENABLED !== "false" || source.AGENT_CONTRACT_ALERT_SCHEDULER !== "false") fail("désactiver sauvegardes automatiques et alertes externes");
  for (const name of Object.keys(source)) {
    if (/^(?:CLOUDINARY_|SMTP_|FADES_ADMIN_|MAIL_FROM$|RH_BACKUP_ENCRYPTION_KEY$)/.test(name) && source[name]?.trim()) fail(`${name} interdit en recette isolée`);
  }
}

function digest(value: string): Buffer { return createHash("sha256").update(value).digest(); }

/** Separate privacy gate for the public test URL; business auth still uses its own cookies. */
export function stagingAccessGate(secret: string): RequestHandler {
  const expected = digest(`Basic ${Buffer.from(`recette:${secret}`).toString("base64")}`);
  return (request, response, next) => {
    const health = ["GET", "HEAD"].includes(request.method) && ["/api/v1/health", "/api/v1/ready"].includes(request.path);
    if (health) return next();
    response.vary("Authorization");
    response.setHeader("Cache-Control", "private, no-store");
    const supplied = request.get("authorization") ?? "";
    if (timingSafeEqual(digest(supplied), expected)) return next();
    response.setHeader("WWW-Authenticate", 'Basic realm="RH Plateforme - Recette", charset="UTF-8"');
    response.status(401).json({ success: false, error: { code: "STAGING_ACCESS_REQUIRED", message: "Environnement de recette privé." } });
  };
}
