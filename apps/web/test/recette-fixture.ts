/** Local, fictional API fixture for manual UI acceptance checks. Never use in production. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import PDFDocument from "pdfkit";
import { buildDefaultTenantSettings } from "../../api/src/modules/settings/settings.defaults.js";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
assert.ok(existsSync(join(dist, "index.html")), "Build the web application first");
const tenant = { id: "1".repeat(24), slug: "recette-fictive", name: "Entreprise de recette", legalName: "Entreprise de recette", status: "ACTIVE", branding: {} };
const admin = { id: "2".repeat(24), tenantId: tenant.id, fullName: "Admin Recette", email: "admin@recette.invalid", role: "TENANT_ADMIN", isActive: true, mustChangePassword: false };
const agentUser = { ...admin, id: "3".repeat(24), email: "agent@recette.invalid", fullName: "Agent Recette", role: "AGENT" };
const agent = { id: "4".repeat(24), firstName: "Agent", lastName: "Fictif", fullName: "Agent Fictif", matricule: "FICTIF-01", jobTitle: "Agent", employmentStartDate: "2025-01-01T00:00:00.000Z", hasPhoto: false };
let user: typeof admin | null = null;
const settings = buildDefaultTenantSettings({ shortName: tenant.name });
for (const key of Object.keys(settings.featureFlags) as (keyof typeof settings.featureFlags)[]) settings.featureFlags[key] = false;
settings.featureFlags.agents = true;
const notificationMode = process.env.RECETTE_NOTIFICATIONS === "1";
settings.notifications.enabled = notificationMode;
if (notificationMode) {
  settings.featureFlags.documents = true;
  settings.featureFlags.tasks = true;
  settings.featureFlags.reports = true;
}
const fixtureNotices = [
  ...["agents", "agents", "agents", "attestations", "attestations", "reports", "tasks"].map((module, index) => ({
    module, _id: String(index + 1).repeat(24), actorName: "Autre utilisateur fictif",
    title: module === "attestations" ? "Document RH délivré" : "Nouvelle activité",
    createdAt: new Date(Date.now() - 3000 + index).toISOString(),
  })),
];
const fixtureReads = new Map<string, string>();
let popupRead = false;
let issuedKind: string | null = null;
const revision = "a".repeat(64);
const auditTime = "2026-01-01T12:00:00.000Z";
const serverApp = express();
// The fixture must never make requests to a real API even if the build was
// accidentally configured with an external VITE_API_URL.
serverApp.use((_req, res, next) => {
  res.setHeader("Content-Security-Policy", "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'");
  next();
});
serverApp.use(express.json());
serverApp.use("/api/v1", async (req, res) => {
  const path = req.path;
  const ok = (data: unknown) => res.json({ success: true, data });
  if (path === "/auth/session") return ok({ authenticated: !!user, user, tenant: user ? tenant : null });
  if (path === "/auth/login" && req.method === "POST") {
    if (![agentUser.email, admin.email].includes(req.body.email) || req.body.password !== "fictional-password") {
      return res.status(401).json({ error: { message: "Utilisez uniquement les identifiants fictifs de la recette." } });
    }
    user = req.body.email === agentUser.email ? agentUser : admin;
    return ok({ user, tenant });
  }
  if (path === "/auth/logout") { user = null; return ok(null); }
  if (path === "/settings/public") return ok(settings);
  if (!user) return res.status(401).json({ error: { message: "Session fictive absente" } });
  if (path === "/auth/me") return ok({ user });
  if (path === "/tenants/current") return ok(tenant);
  if (path === "/agents/scope") return ok({ scope: { agentId: null, role: user.role } });
  if (path === "/agents" && req.method === "GET") return ok({ items: [agent], pagination: { page: 1, limit: 40, total: 1, totalPages: 1 } });
  if (path === "/agents/stats") return ok({ stats: { total: 1, active: 1, inactive: 0, onLeave: 0, suspended: 0, left: 0 } });
  if (path === "/workspace-notices" && req.method === "GET") {
    if (!notificationMode) return ok({});
    const snapshot = new Date().toISOString();
    const modules = user.role === "AGENT" ? ["attestations"] : ["agents", "attestations", "reports", "tasks"];
    return ok(Object.fromEntries(modules.map(module => {
      const marker = fixtureReads.get(user!.id + ":" + module) ?? "";
      const items = fixtureNotices.filter(item => item.module === module && item.createdAt > marker && item.createdAt <= snapshot);
      return [module, { unread: items.length, items: items.slice(0, 8), snapshot }];
    })));
  }
  if (notificationMode && /^\/workspace-notices\/[^/]+\/read$/.test(path) && req.method === "PUT") {
    fixtureReads.set(user.id + ":" + path.split("/")[2], String(req.body.through));
    return res.sendStatus(204);
  }
  if (notificationMode && path === "/__recette/add-notice" && req.method === "POST") {
    fixtureNotices.push({ module: "attestations", _id: "f".repeat(24), actorName: "Autre utilisateur fictif", title: "Nouvelle attestation délivrée", createdAt: new Date().toISOString() });
    return ok(null);
  }
  if (notificationMode && path === "/tasks/notifications/popups") {
    const items = user.role === "AGENT" && !popupRead ? ["8", "9"].map(id => ({
      id: id.repeat(24), taskId: "7".repeat(24), kind: "ASSIGNED", title: "Tâche fictive", message: "Notification personnelle de recette", createdAt: auditTime,
    })) : [];
    return ok({ items, total: items.length, page: 1, limit: 100, asOf: new Date().toISOString() });
  }
  if (notificationMode && /^\/tasks\/notifications\/[^/]+\/read$/.test(path) && req.method === "PATCH") {
    popupRead = true;
    return ok(null);
  }
  if (path === "/piece-transfers/notifications") return ok({ items: [], unreadMessages: 0, unreadCommunications: 0, unreadMentions: 0, mentionAlerts: [], pagination: { page: 1, pages: 1, total: 0 } });
  if (path.endsWith("/notifications/popups")) return ok({ items: [], cursor: "", hasMore: false });
  if (path === "/audit") {
    if (user.role !== "TENANT_ADMIN") return res.status(403).json({ error: { message: "Interdit" } });
    const page = Number(req.query.page ?? 1);
    return ok({ page, until: String(req.query.until ?? auditTime), hasMore: page === 1, items: [{
      id: "audit-" + page, actorId: admin.id, actorName: admin.fullName, actorRole: admin.role,
      module: req.query.module || "payroll", method: "GET", route: "/:id/pdf",
      resourceIds: ["5".repeat(24)], status: 200, outcome: "SUCCESS", occurredAt: auditTime,
    }] });
  }
  if (path === "/employment-documents" && req.method === "GET") return ok({ pages: 1, items: issuedKind?.startsWith(String(req.query.category) + "-") ? [{
    _id: "6".repeat(24), kind: issuedKind, title: "Document de recette", agentName: agent.fullName, issuedAt: auditTime,
  }] : [] });
  if (path === "/employment-documents/preview" && req.method === "POST") {
    if (user.role !== "TENANT_ADMIN") return res.status(403).json({ error: { message: "Interdit" } });
    assert.equal(req.body.agentId, agent.id);
    res.setHeader("X-Document-Revision", revision);
    res.type("pdf");
    const doc = new PDFDocument();
    doc.pipe(res); doc.text("PDF fictif de recette - sans valeur juridique"); doc.end();
    return;
  }
  if (path === "/employment-documents" && req.method === "POST") {
    if (user.role !== "TENANT_ADMIN") return res.status(403).json({ error: { message: "Interdit" } });
    assert.equal(req.body.previewRevision, revision); assert.equal(req.body.accepted, true);
    issuedKind = String(req.body.kind); return ok({ id: "6".repeat(24) });
  }
  return res.status(404).json({ error: { message: "Route hors périmètre de la recette simulée" } });
});
serverApp.use(express.static(dist));
serverApp.get(/.*/, (_req, res) => res.sendFile(join(dist, "index.html")));
const server = serverApp.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address !== "string");
const origin = "http://127.0.0.1:" + address.port;
console.log("Recette fictive : " + origin + "/login (admin@recette.invalid ou agent@recette.invalid ; mot de passe : fictional-password). Ctrl+C pour arrêter.");
