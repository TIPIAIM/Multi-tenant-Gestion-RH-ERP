/** Local, fictional API fixture for manual UI acceptance checks. Never use in production. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import PDFDocument from "pdfkit";
import { buildDefaultTenantSettings } from "../../api/src/modules/settings/settings.defaults.js";
import { calculateSubscription, commercialRulesSchema, defaultCommercialRules, TAX_RATE_BPS } from "../../api/src/modules/saas/saas-pricing.js";
import { trialLicense, addCalendarMonths, licenseStatus } from "../../api/src/modules/saas/saas-policy.js";
import { renderSaasInvoice, renderSaasReceipt } from "../../api/src/modules/saas/saas-receipt.js";
import type { Billing } from "../../api/src/modules/saas/saas.models.js";
import { aggregateFinance, type FiscalAmounts, type MonthRow, type OfferRow, type OpenRow } from "../../api/src/modules/saas/saas-finance.js";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const apiOnly = process.env.RECETTE_API_ONLY === "1";
const saasMode = process.env.RECETTE_SAAS === "1";
assert.ok(apiOnly || existsSync(join(dist, "index.html")), "Build the web application first");
const tenant = { id: "1".repeat(24), slug: "recette-fictive", name: "Entreprise de recette", legalName: "Entreprise de recette", status: "ACTIVE", branding: {} };
const admin = { id: "2".repeat(24), tenantId: tenant.id, fullName: "Admin Recette", email: "admin@recette.invalid", role: "TENANT_ADMIN", isActive: true, mustChangePassword: false };
const agentUser = { ...admin, id: "3".repeat(24), email: "agent@recette.invalid", fullName: "Agent Recette", role: "AGENT" };
const owner = { ...admin, id: "8".repeat(24), email: "owner@recette.invalid", fullName: "Propriétaire fictif" };
let commercialPolicy = { ...defaultCommercialRules, revision: 0, taxRateBps: TAX_RATE_BPS };
let commercialLicense = trialLicense(30, 10);
const demoPlans = [
  { id: "a".repeat(24), name: "Essentiel", monthlyPriceGnf: 200000, maxUsers: 8 },
  { id: "b".repeat(24), name: "Professionnel", monthlyPriceGnf: 500000, maxUsers: 20 },
  { id: "c".repeat(24), name: "Entreprise", monthlyPriceGnf: 1000000, maxUsers: 150 },
  { id: "d".repeat(24), name: "Grande entreprise", monthlyPriceGnf: 2000000, maxUsers: 300 },
].map(plan => ({ ...plan, active: true, description: "" }));
let demoInvoices: (Billing & { id: string })[] = [];
const demoLicenseView = () => ({ status: licenseStatus(commercialLicense), blocked: false, planName: commercialLicense.planName,
  maxUsers: commercialLicense.maxUsers, startsAt: commercialLicense.startsAt, endsAt: commercialLicense.endsAt, graceEndsAt: commercialLicense.endsAt });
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
    if (![agentUser.email, admin.email, ...(saasMode ? [owner.email] : [])].includes(req.body.email) || req.body.password !== "fictional-password") {
      return res.status(401).json({ error: { message: "Utilisez uniquement les identifiants fictifs de la recette." } });
    }
    user = req.body.email === agentUser.email ? agentUser : req.body.email === owner.email ? owner : admin;
    return ok({ user, tenant });
  }
  if (path === "/auth/logout") { user = null; return ok(null); }
  if (path === "/settings/public") return ok(settings);
  if (!user) return res.status(401).json({ error: { message: "Session fictive absente" } });
  if (path === "/auth/me") return ok({ user });
  if (path === "/tenants/current") return ok(tenant);
  if (saasMode && path.startsWith("/saas/")) {
    const operator = user.id === owner.id;
    const isAdmin = user.role === "TENANT_ADMIN";
    if (path === "/saas/me") return ok({ operator, owner: operator, admin: isAdmin, selfService: isAdmin && !operator,
      tenant: { id: tenant.id, name: operator ? "Administration fictive" : tenant.name }, license: operator ? { status: "LEGACY", blocked: false, planName: "Espace interne", maxUsers: null, startsAt: null, endsAt: null, graceEndsAt: null } : demoLicenseView(),
      activeUsers: 1, paymentInstructions: "Recette exclusivement fictive : aucun argent ne doit être envoyé." });
    if (!isAdmin || (path.startsWith("/saas/platform/") && !operator)) return res.sendStatus(403);
    if (path === "/saas/invoices") return ok(demoInvoices);
    if (path === "/saas/subscription-options") return ok({ plans: demoPlans, policy: commercialPolicy, firstEligible: !demoInvoices.some(row => row.status === "PAID") });
    if (path === "/saas/platform/plans") return ok(demoPlans);
    if (path === "/saas/platform/commercial-policy" && req.method === "GET") return ok(commercialPolicy);
    if (path === "/saas/platform/commercial-policy" && req.method === "PATCH") {
      const parsed = commercialRulesSchema.safeParse(req.body.rules);
      if (!parsed.success || req.body.revision !== commercialPolicy.revision) return res.sendStatus(409);
      commercialPolicy = { ...parsed.data, revision: commercialPolicy.revision + 1, taxRateBps: TAX_RATE_BPS };
      return ok(commercialPolicy);
    }
    if (path === "/saas/platform/overview") {
      const confirmed = demoInvoices.filter(row => row.status === "PAID").reduce((sum, row) => sum + row.amountGnf, 0);
      const now = new Date();
      return ok({ counts: { ACTIVE: confirmed ? 1 : 0, TRIAL: confirmed ? 0 : 1, LEGACY: 0, GRACE: 0, EXPIRED: 0, SUSPENDED: 0 },
        total: 1, openAmountGnf: demoInvoices.filter(row => row.open).reduce((sum, row) => sum + row.amountGnf, 0),
        declaredCount: demoInvoices.filter(row => row.status === "DECLARED").length, confirmedMonthGnf: confirmed, confirmedYearGnf: confirmed, monthStart: now,
        year: now.getUTCFullYear(), months: Array.from({ length: 12 }, (_, i) => ({ month: i + 1, amountGnf: i === now.getUTCMonth() ? confirmed : 0 })), renewalsDueCount: confirmed ? 0 : 1 });
    }
    if (path === "/saas/platform/finance" || path === "/saas/platform/finance/ledger") {
      const now = new Date();
      const year = Number(req.query.year ?? now.getUTCFullYear());
      if (!Number.isInteger(year) || year < 2000 || year > now.getUTCFullYear()) return res.sendStatus(400);
      const paid = demoInvoices.filter(row => row.status === "PAID" && row.paidAt?.getUTCFullYear() === year);
      const fiscal = (rows: typeof demoInvoices): FiscalAmounts => rows.reduce((sum, row) => {
        const valid = typeof row.netHtGnf === "number" && typeof row.vatGnf === "number" && row.netHtGnf + row.vatGnf === row.amountGnf;
        return { count: sum.count + 1, amountGnf: sum.amountGnf + row.amountGnf, htGnf: sum.htGnf + (valid ? row.netHtGnf! : 0),
          vatGnf: sum.vatGnf + (valid ? row.vatGnf! : 0), unallocatedGnf: sum.unallocatedGnf + (valid ? 0 : row.amountGnf), unallocatedCount: sum.unallocatedCount + (valid ? 0 : 1) };
      }, { count: 0, amountGnf: 0, htGnf: 0, vatGnf: 0, unallocatedGnf: 0, unallocatedCount: 0 });
      if (path.endsWith("/ledger")) {
        const scope = String(req.query.scope ?? "paid");
        const q = String(req.query.q ?? "").toLowerCase();
        const page = Math.max(1, Number(req.query.page ?? 1));
        const rows = (scope === "paid" ? paid : demoInvoices.filter(row => row.open && (scope === "open" || row.status.toLowerCase() === scope)))
          .filter(row => `${row.reference} ${row.planName} ${row.receiptClientName ?? tenant.name}`.toLowerCase().includes(q));
        return ok({ total: rows.length, limit: 25, page, items: rows.slice((page - 1) * 25, page * 25).map(row => ({ id: row.id, tenantId: tenant.id,
          name: row.receiptClientName ?? tenant.name, reference: row.reference, planName: row.planName, status: row.status, amountGnf: row.amountGnf,
          htGnf: row.netHtGnf ?? null, vatGnf: row.vatGnf ?? null, createdAt: row.createdAt, paidAt: row.paidAt, paymentMethod: row.paymentMethod })) });
      }
      const months: MonthRow[] = Array.from({ length: 12 }, (_, i) => ({ _id: i + 1, ...fiscal(paid.filter(row => row.paidAt?.getUTCMonth() === i)) }));
      const offers: OfferRow[] = demoPlans.map(plan => ({ _id: plan.id, name: plan.name, ...fiscal(paid.filter(row => row.planId === plan.id)) })).filter(row => row.count > 0);
      const open: OpenRow[] = (["PENDING", "DECLARED"] as const).map(status => {
        const list = demoInvoices.filter(row => row.open && row.status === status);
        const aged = list.filter(row => now.getTime() - row.createdAt.getTime() >= 30 * 86_400_000);
        return { _id: status, count: list.length, amountGnf: fiscal(list).amountGnf, agedCount: aged.length, agedAmountGnf: fiscal(aged).amountGnf };
      });
      const current = demoInvoices.find(row => row.status === "PAID" && row.periodStart && row.periodEnd && row.periodStart <= now && row.periodEnd > now);
      const known = current ? fiscal([current]).unallocatedCount === 0 : false;
      const recurring = current ? [{ _id: current.planId, name: current.planName, contracts: 1, knownContracts: known ? 1 : 0, rawMonthlyHtGnf: known ? current.netHtGnf! / current.months : 0 }] : [];
      return ok(aggregateFinance(year, now, { months, offers }, open, recurring, commercialLicense.endsAt > now && commercialLicense.endsAt.getTime() - now.getTime() <= 30 * 86_400_000 ? 1 : 0));
    }
    if (path === "/saas/platform/clients") return ok({ total: 1, page: 1, limit: 25, items: [{ ...tenant, manageable: true, license: demoLicenseView(), activeUsers: 1 }] });
    if (path === `/saas/platform/clients/${tenant.id}`) return ok({ ...tenant, license: demoLicenseView(), activeUsers: 1,
      policy: commercialPolicy, firstEligible: !demoInvoices.some(row => row.status === "PAID"), invoices: demoInvoices, events: [] });
    if ((path === "/saas/subscription" || path === `/saas/platform/clients/${tenant.id}/invoices`) && req.method === "POST") {
      const plan = demoPlans.find(p => p.id === req.body.planId);
      const amounts = plan && calculateSubscription(plan.monthlyPriceGnf, Number(req.body.months), commercialPolicy, !demoInvoices.some(row => row.status === "PAID"), operator ? Number(req.body.discountGnf ?? 0) : 0, req.body.discountReason);
      if (!plan || !amounts || demoInvoices.some(row => row.open) || amounts.amountGnf !== req.body.expectedTotalGnf) return res.status(409).json({ error: { message: "Appel fictif non disponible ou prix modifié." } });
      const id = String(demoInvoices.length + 1).padStart(24, "0");
      // Fixture-only identifier; no MongoDB connection or persistent write.
      demoInvoices = [{ id, tenantId: tenant.id as unknown as Billing["tenantId"], reference: "DEMO-" + id.slice(-4), planId: plan.id, planName: plan.name,
        monthlyPriceGnf: plan.monthlyPriceGnf, maxUsers: plan.maxUsers, months: Number(req.body.months), ...amounts, status: "PENDING", open: true, revision: 0, createdAt: new Date(),
        receiptClientName: tenant.name, receiptIssuer: "RECETTE FICTIVE" }, ...demoInvoices];
      return ok(null);
    }
    const match = path.match(/^\/saas\/(?:platform\/)?invoices\/([a-f\d]{24})\/(declare|confirm|document|receipt)$/);
    if (match) {
      const invoice = demoInvoices.find(row => row.id === match[1]);
      if (!invoice) return res.sendStatus(404);
      if (match[2] === "declare" && req.method === "POST" && invoice.status === "PENDING") {
        invoice.status = "DECLARED"; invoice.paymentMethod = req.body.method; invoice.paymentProvider = req.body.provider; invoice.paymentReference = req.body.reference;
        invoice.paymentDate = new Date(req.body.paymentDate); invoice.revision++; return ok(null);
      }
      if (match[2] === "confirm" && operator && req.method === "POST" && invoice.status === "DECLARED") {
        invoice.status = "PAID"; invoice.open = false; invoice.paidAt = new Date(); invoice.periodStart = invoice.paidAt;
        invoice.periodEnd = addCalendarMonths(invoice.paidAt, invoice.months); invoice.revision++;
        commercialLicense = { kind: "PAID", planId: invoice.planId, planName: invoice.planName, maxUsers: invoice.maxUsers, startsAt: invoice.periodStart, endsAt: invoice.periodEnd, graceDays: 7, suspended: false };
        return ok(null);
      }
      if (req.method === "GET" && (match[2] === "document" || (match[2] === "receipt" && invoice.status === "PAID"))) {
        const bytes = await (match[2] === "receipt" ? renderSaasReceipt(invoice, tenant.name) : renderSaasInvoice(invoice, tenant.name));
        return res.type("pdf").send(bytes);
      }
    }
    return res.sendStatus(404);
  }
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
if (!apiOnly) {
  serverApp.use(express.static(dist));
  serverApp.get(/.*/, (_req, res) => res.sendFile(join(dist, "index.html")));
}
const port = apiOnly ? Number(process.env.RECETTE_PORT ?? 5088) : 0;
assert.ok(Number.isInteger(port) && port >= 0 && port <= 65535);
const server = serverApp.listen(port, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address !== "string");
const origin = "http://127.0.0.1:" + address.port;
console.log("Recette fictive : " + origin + (apiOnly ? "/api/v1" : "/login") + " (admin@recette.invalid" + (saasMode ? " ou owner@recette.invalid" : " ou agent@recette.invalid") + " ; mot de passe : fictional-password). Ctrl+C pour arrêter.");
