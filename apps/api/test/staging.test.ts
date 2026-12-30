import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { isStaging, stagingAccessGate, validateStagingConfig } from "../src/config/staging.js";

const fixture = (): NodeJS.ProcessEnv => ({
  RH_DEPLOYMENT_ENV: "staging", NODE_ENV: "production",
  WEB_URL: "https://rh-plateforme-recette.onrender.com", RENDER_EXTERNAL_URL: "https://rh-plateforme-recette.onrender.com",
  RH_STAGING_ATLAS_HOST: "rh-recette.fake1.mongodb.net",
  MONGODB_URI: "mongodb+srv://rh_recette:mock-password@rh-recette.fake1.mongodb.net/rh_plateforme_recette?retryWrites=true&w=majority&appName=rh-recette",
  RH_STAGING_ACCESS_KEY: "a".repeat(64), JWT_ACCESS_SECRET: "b".repeat(64), JWT_REFRESH_SECRET: "c".repeat(64),
  SAAS_OPERATOR_ACCOUNTS: `${"1".repeat(24)}:${"2".repeat(24)}`,
  RH_BACKUP_AUTOMATIC_ENABLED: "false", AGENT_CONTRACT_ALERT_SCHEDULER: "false",
});

test("staging configuration fails closed before connecting or loading production integrations", () => {
  assert.doesNotThrow(() => validateStagingConfig(fixture()));
  assert.equal(isStaging(fixture()), true);
  assert.doesNotThrow(() => validateStagingConfig({ NODE_ENV: "production", RENDER_EXTERNAL_URL: "https://existing-production.onrender.com" }));
  const cases: Array<Record<string, string | undefined>> = [
    { RH_DEPLOYMENT_ENV: undefined }, { NODE_ENV: "development" },
    { WEB_URL: "https://production.onrender.com" }, { RENDER_EXTERNAL_URL: "https://production.onrender.com" },
    { MONGODB_URI: fixture().MONGODB_URI!.replace("rh_plateforme_recette", "production") },
    { MONGODB_URI: fixture().MONGODB_URI!.replace("rh_recette:", "prod:") },
    { MONGODB_URI: fixture().MONGODB_URI!.replace("rh-recette.fake1", "production.fake2") },
    { MONGODB_URI: fixture().MONGODB_URI! + "&tls=false" },
    { RH_STAGING_ATLAS_HOST: "rh-recette.other.mongodb.net" },
    { RH_STAGING_ACCESS_KEY: "too-short" }, { JWT_REFRESH_SECRET: "b".repeat(64) },
    { SAAS_OPERATOR_ACCOUNTS: "invalid" }, { SAAS_OPERATOR_ACCOUNTS: undefined },
    { SMTP_HOST: "production.example.invalid" }, { CLOUDINARY_API_SECRET: "fictional-secret" },
    { RH_BACKUP_ENCRYPTION_KEY: "fixture" }, { RH_BACKUP_AUTOMATIC_ENABLED: "true" },
    { AGENT_CONTRACT_ALERT_SCHEDULER: "true" }, { FADES_ADMIN_PASSWORD: "fictional-secret" },
  ];
  for (const changes of cases) {
    assert.throws(() => validateStagingConfig({ ...fixture(), ...changes }), { message: /Configuration refusée/ }, Object.keys(changes).join(","));
  }
});

test("staging HTTP protects frontend and API independently of ERP auth; health remains public", async t => {
  const app = express();
  const secret = fixture().RH_STAGING_ACCESS_KEY!;
  app.use(stagingAccessGate(secret));
  app.get("/api/v1/health", (_req, res) => res.json({ environment: "staging" }));
  app.get("/api/v1/ready", (_req, res) => res.sendStatus(200));
  app.get("/login", (_req, res) => res.send("fixture"));
  app.post("/api/v1/tenants/register", (_req, res) => res.sendStatus(201));
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const authorized = { Authorization: `Basic ${Buffer.from(`recette:${secret}`).toString("base64")}` };
  assert.equal((await fetch(base + "/api/v1/health")).status, 200);
  assert.equal((await fetch(base + "/api/v1/ready")).status, 200);
  const denied = await fetch(base + "/login");
  assert.equal(denied.status, 401); assert.match(denied.headers.get("www-authenticate") ?? "", /^Basic/);
  assert.equal((await fetch(base + "/api/v1/tenants/register", { method: "POST" })).status, 401);
  assert.equal((await fetch(base + "/login", { headers: { Authorization: "Bearer fictional" } })).status, 401);
  const allowed = await fetch(base + "/login", { headers: authorized });
  assert.equal(allowed.status, 200); assert.match(allowed.headers.get("cache-control") ?? "", /no-store/);
  assert.equal((await fetch(base + "/api/v1/tenants/register", { method: "POST", headers: authorized })).status, 201);
  assert.equal((await fetch(base + "/api/v1/health", { method: "POST" })).status, 401);
});
