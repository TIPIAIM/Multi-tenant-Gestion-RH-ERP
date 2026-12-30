/** Local, fictional API fixture for manual UI acceptance checks. Never use in production. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import PDFDocument from "pdfkit";
import { buildDefaultTenantSettings } from "../../api/src/modules/settings/settings.defaults.js";
import { calculateSubscription, commercialRulesSchema, defaultCommercialRules, TAX_RATE_BPS } from "../../api/src/modules/saas/saas-pricing.js";
import { trialLicense, addCalendarMonths, licenseStatus } from "../../api/src/modules/saas/saas-policy.js";
import { renderSaasInvoice, renderSaasReceipt } from "../../api/src/modules/saas/saas-receipt.js";
import { paymentDeclarationSchema, paymentConfirmationSchema, ORANGE_MONEY_PROVIDER } from "../../api/src/modules/saas/saas-payment.policy.js";
import type { Billing } from "../../api/src/modules/saas/saas.models.js";
import { aggregateFinance, type FiscalAmounts, type MonthRow, type OfferRow, type OpenRow } from "../../api/src/modules/saas/saas-finance.js";
import { costInput, costEdit, costVoid, costListQuery, type CostRows } from "../../api/src/modules/saas/saas-finance-costs.js";
import type { OperatingCost } from "../src/features/saas/saas-api.js";
import { buildStrategyMetrics, defaultStrategySettings, editableStrategyMonth, monthStart, shiftMonth, strategyMonth, strategyRiskQuerySchema, strategySettingsQuerySchema, strategySettingsSchema, type StrategySettings } from "../../api/src/modules/saas/saas-strategy.policy.js";
import type { StrategyRisk } from "../src/features/saas/saas-strategy-api.js";
import { alertKinds, alertStateSchema, alertsQuerySchema, ALERT_PAGE_SIZE } from "../../api/src/modules/saas/saas-alerts.policy.js";
import type { CommercialAlert } from "../src/features/saas/saas-alerts-api.js";
import { handleSaasOperationsFixture } from "./recette-saas-operations.js";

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
const demoCosts: OperatingCost[] = []; // Fictional, in memory only.
const demoStrategySettings = new Map<string, StrategySettings>();
const demoReadCommercialAlerts = new Set<string>();
const demoRegistered = new Date();
const demoStrategyFor = (month: string) => demoStrategySettings.get(month) ?? defaultStrategySettings(month);
function demoCommercialAlerts(now: Date): CommercialAlert[] {
  const rows: CommercialAlert[] = [], target = { area: "clients" as const, id: tenant.id };
  const remaining = commercialLicense.endsAt.getTime() - now.getTime();
  if (!commercialLicense.suspended && remaining <= 30 * 86_400_000) {
    const variant = remaining <= 0 ? "RENEWAL_EXPIRED" : remaining <= 7 * 86_400_000 ? "RENEWAL_7" : "RENEWAL_30";
    const eventKey = `RENEWAL:${tenant.id}:${variant}:${commercialLicense.endsAt.getTime()}`;
    rows.push({ eventKey, kind: "RENEWAL", variant, severity: remaining <= 0 ? 3 : remaining <= 7 * 86_400_000 ? 2 : 1,
      date: commercialLicense.endsAt.toISOString(), target, companyName: tenant.name, read: demoReadCommercialAlerts.has(eventKey) });
  }
  for (const invoice of demoInvoices) {
    const age = now.getTime() - invoice.createdAt.getTime();
    if (!invoice.open || !(invoice.status === "DECLARED" || (invoice.status === "PENDING" && age >= 7 * 86_400_000))) continue;
    const variant = invoice.status === "DECLARED" ? "PAYMENT_DECLARED" : age >= 30 * 86_400_000 ? "PAYMENT_30" : "PAYMENT_7";
    const eventKey = `PAYMENT:${invoice.id}:${variant}:${invoice.revision}`;
    rows.push({ eventKey, kind: "PAYMENT", variant, severity: invoice.status === "DECLARED" ? 3 : age >= 30 * 86_400_000 ? 2 : 1,
      date: (invoice.declaredAt ?? invoice.createdAt).toISOString(), target, companyName: tenant.name, read: demoReadCommercialAlerts.has(eventKey), reference: invoice.reference, amountGnf: invoice.amountGnf });
  }
  return rows;
}
function demoStrategyRisks(now: Date): StrategyRisk[] {
  if (commercialLicense.kind !== "PAID") return [];
  const endsAt = commercialLicense.endsAt, remaining = endsAt.getTime() - now.getTime();
  const payment = demoInvoices.find(row => row.open), reasons: StrategyRisk["reasons"] = [];
  if (commercialLicense.suspended) reasons.push("SUSPENDED");
  if (remaining <= 0) reasons.push("EXPIRED");
  else if (!commercialLicense.suspended && remaining <= 7 * 86_400_000) reasons.push("RENEWAL_7");
  else if (!commercialLicense.suspended && remaining <= 30 * 86_400_000) reasons.push("RENEWAL_30");
  if (payment?.status === "DECLARED") reasons.push("PAYMENT_DECLARED");
  if (payment?.status === "PENDING" && now.getTime() - payment.createdAt.getTime() >= 7 * 86_400_000) reasons.push("PAYMENT_7");
  if (!reasons.length) return [];
  const severity = reasons.some(reason => reason === "EXPIRED" || reason === "SUSPENDED") ? 3 : reasons.some(reason => reason === "RENEWAL_7" || reason === "PAYMENT_7") ? 2 : 1;
  return [{ id: tenant.id, name: tenant.name, planName: commercialLicense.planName, endsAt: endsAt.toISOString(), severity, reasons, openAmountGnf: payment?.amountGnf ?? null,
    ...(payment?.status === "PENDING" || payment?.status === "DECLARED" ? { paymentStatus: payment.status } : {}) }];
}
function demoStrategyOverview(now: Date) {
  const current = monthStart(now), previous = shiftMonth(current, -1), paid = demoInvoices.filter(row => row.status === "PAID" && row.paidAt && row.paidAt <= now);
  const covered = (date: Date) => paid.filter(row => row.paidAt! <= date && row.periodStart && row.periodEnd && row.periodStart <= date && row.periodEnd > date);
  const firstPaid = paid.reduce<Date | null>((earliest, row) => !earliest || row.paidAt! < earliest ? row.paidAt! : earliest, null);
  const active = commercialLicense.kind === "PAID" && !commercialLicense.suspended && commercialLicense.endsAt > now;
  const coverage = covered(now).sort((a, b) => b.periodStart!.getTime() - a.periodStart!.getTime())[0];
  const fiscalKnown = (row: Billing) => typeof row.netHtGnf === "number" && row.netHtGnf > 0 && typeof row.vatGnf === "number" && row.vatGnf >= 0 && row.netHtGnf + row.vatGnf === row.amountGnf;
  const known = !!(active && coverage && fiscalKnown(coverage));
  const confirmed = paid.filter(row => row.paidAt! >= current).reduce((sum, row) => ({ htGnf: sum.htGnf + (fiscalKnown(row) ? row.netHtGnf! : 0),
    unallocatedGnf: sum.unallocatedGnf + (fiscalKnown(row) ? 0 : row.amountGnf), unallocatedCount: sum.unallocatedCount + (fiscalKnown(row) ? 0 : 1) }), { htGnf: 0, unallocatedGnf: 0, unallocatedCount: 0 });
  const rows = demoStrategyRisks(now), has = (reason: StrategyRisk["reasons"][number]) => rows.filter(row => row.reasons.includes(reason)).length;
  const costs = demoCosts.filter(row => row.status === "RECORDED" && row.spentAt >= `${strategyMonth(shiftMonth(current, -3))}-01` && row.spentAt < `${strategyMonth(current)}-01`);
  return buildStrategyMetrics({ now, settings: demoStrategyFor(strategyMonth(now)), portfolio: { activePaid: active ? 1 : 0, known: known ? 1 : 0, mrrHtGnf: known ? coverage!.netHtGnf! / coverage!.months : 0 },
    registrations: [{ _id: strategyMonth(demoRegistered), count: 1 }], acquisitions: firstPaid ? [{ _id: strategyMonth(firstPaid), count: 1 }] : [],
    cohort: { opening: covered(previous).length ? 1 : 0, retained: covered(previous).length && covered(current).length ? 1 : 0 }, confirmed,
    risks: { total: rows.length, high: rows.filter(row => row.severity === 3).length, pendingOld: has("PAYMENT_7"), declared: has("PAYMENT_DECLARED"), renewals: has("RENEWAL_7") + has("RENEWAL_30") },
    costHistory: { amountHtGnf: costs.reduce((sum, row) => sum + row.amountHtGnf, 0), count: costs.length, monthsWithCosts: new Set(costs.map(row => row.spentAt.slice(0, 7))).size } });
}
const demoLicenseView = () => ({ status: licenseStatus(commercialLicense), blocked: false, planName: commercialLicense.planName,
  maxUsers: commercialLicense.maxUsers, startsAt: commercialLicense.startsAt, endsAt: commercialLicense.endsAt, graceEndsAt: commercialLicense.endsAt });
const agent = { id: "4".repeat(24), firstName: "Agent", lastName: "Fictif", fullName: "Agent Fictif", matricule: "FICTIF-01", jobTitle: "Agent", employmentStartDate: "2025-01-01T00:00:00.000Z", hasPhoto: false };
let user: typeof admin | null = null;
const fixtureModules = { dashboard: true, organisation: true, agents: true, users: true, files: true,
  "piece-transfers": true, tasks: true, roadmaps: true, payroll: true, attendance: true, leaves: true, reports: true,
  evaluations: true, attestations: true, certificats: true, trainings: true, recruitment: true, settings: true, audit: true, backups: false };
let fixtureModuleRevision = 0;
const fixtureModuleHistory: { id: string; createdAt: string; module: string; enabled: boolean; reason: string }[] = [];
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
const fixtureItemReads = new Set<string>();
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
    if (path === "/saas/me") return ok({ operator, owner: operator, admin: isAdmin, selfService: isAdmin && !operator, modules: fixtureModules,
      tenant: { id: tenant.id, name: operator ? "Administration fictive" : tenant.name }, license: operator ? { status: "LEGACY", blocked: false, planName: "Espace interne", maxUsers: null, startsAt: null, endsAt: null, graceEndsAt: null } : demoLicenseView(),
      activeUsers: 1, orangeMoney: null, paymentInstructions: "Recette exclusivement fictive : aucun argent ne doit être envoyé." });
    if (path.startsWith("/saas/platform/module-access")) {
      if (!operator) return res.status(403).json({ error: { message: "Réservé au propriétaire fictif." } });
      const root = "/saas/platform/module-access";
      const row = { id: tenant.id, name: tenant.name, slug: tenant.slug, status: "ACTIVE", revision: fixtureModuleRevision, modules: fixtureModules };
      if (path === root && req.method === "GET") {
        const q = String(req.query.q ?? "").toLowerCase();
        const items = (tenant.name + " " + tenant.slug).toLowerCase().includes(q) ? [row] : [];
        return ok({ items, total: items.length, page: 1, limit: 15 });
      }
      if (path === root + "/" + tenant.id + "/history" && req.method === "GET") return ok(fixtureModuleHistory);
      if (path === root + "/" + tenant.id && req.method === "PATCH") {
        const { module, enabled, revision: expectedRevision, reason } = req.body;
        if (expectedRevision !== fixtureModuleRevision) return res.status(409).json({ error: { message: "Révision modifiée." } });
        if (!Object.hasOwn(fixtureModules, module) || typeof enabled !== "boolean" || typeof reason !== "string" || reason.trim().length < 3) return res.status(400).json({ error: { message: "Modification invalide." } });
        const key = module as keyof typeof fixtureModules;
        if (fixtureModules[key] !== enabled) {
          fixtureModules[key] = enabled; fixtureModuleRevision += 1;
          fixtureModuleHistory.unshift({ id: String(fixtureModuleRevision), createdAt: new Date().toISOString(), module, enabled, reason });
        }
        return ok({ modules: fixtureModules, revision: fixtureModuleRevision });
      }
      return res.sendStatus(404);
    }
    if (handleSaasOperationsFixture(req, res, path, operator, tenant, commercialLicense.maxUsers)) return;
    if (!isAdmin || (path.startsWith("/saas/platform/") && !operator)) return res.sendStatus(403);
    if (path === "/saas/invoices") return ok(demoInvoices);
    if (path === "/saas/subscription-options") return ok({ plans: demoPlans, policy: commercialPolicy, firstEligible: !demoInvoices.some(row => row.status === "PAID") });
    if (path === "/saas/platform/plans") return ok(demoPlans);
    if (path === "/saas/platform/alerts" && req.method === "GET") {
      const parsed = alertsQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.sendStatus(400);
      const now = new Date(), { kind, state, page, q, summary } = parsed.data, rows = demoCommercialAlerts(now);
      const counts = alertKinds.map(kind => ({ kind, total: rows.filter(row => row.kind === kind).length, unread: rows.filter(row => row.kind === kind && !row.read).length, urgent: rows.filter(row => row.kind === kind && !row.read && row.severity === 3).length }));
      const filtered = rows.filter(row => (kind === "ALL" || row.kind === kind) && (state === "ALL" || row.read === (state === "READ")) && `${row.companyName} ${row.reference ?? ""}`.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => Number(a.read) - Number(b.read) || b.severity - a.severity || a.date.localeCompare(b.date));
      return ok({ counts, active: rows.length, unread: rows.filter(row => !row.read).length, urgent: rows.filter(row => !row.read && row.severity === 3).length,
        items: summary === "1" ? [] : filtered.slice((page - 1) * ALERT_PAGE_SIZE, page * ALERT_PAGE_SIZE), total: summary === "1" ? rows.length : filtered.length, page, limit: ALERT_PAGE_SIZE, asOf: now.toISOString() });
    }
    if (path === "/saas/platform/alerts/state" && req.method === "POST") {
      const parsed = alertStateSchema.safeParse(req.body);
      if (!parsed.success) return res.sendStatus(400);
      const active = new Set(demoCommercialAlerts(new Date()).map(row => row.eventKey));
      const allowed = parsed.data.keys.filter(key => active.has(key));
      for (const key of allowed) { if (parsed.data.read) demoReadCommercialAlerts.add(key); else demoReadCommercialAlerts.delete(key); }
      return ok({ matched: allowed.length, skipped: parsed.data.keys.length - allowed.length });
    }
    if (path === "/saas/platform/strategy" && req.method === "GET") return ok(demoStrategyOverview(new Date()));
    if (path === "/saas/platform/strategy/risks" && req.method === "GET") {
      const parsed = strategyRiskQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.sendStatus(400);
      const { q, page, severity } = parsed.data, now = new Date(), limit = 20;
      const score = severity === "high" ? 3 : severity === "medium" ? 2 : severity === "low" ? 1 : 0;
      const rows = demoStrategyRisks(now).filter(row => (!score || score === row.severity) && `${row.name} ${tenant.slug}`.toLowerCase().includes(q.toLowerCase()));
      return ok({ items: rows.slice((page - 1) * limit, page * limit), total: rows.length, page, limit, asOf: now.toISOString() });
    }
    if (path === "/saas/platform/strategy/settings" && req.method === "GET") {
      const parsed = strategySettingsQuerySchema.safeParse(req.query), now = new Date();
      if (!parsed.success) return res.sendStatus(400);
      const month = parsed.data.month ?? strategyMonth(now);
      if (!editableStrategyMonth(month, now)) return res.sendStatus(400);
      return ok(demoStrategyFor(month));
    }
    if (path === "/saas/platform/strategy/settings" && req.method === "PATCH") {
      const parsed = strategySettingsSchema.safeParse(req.body);
      if (!parsed.success || !editableStrategyMonth(parsed.data.month, new Date())) return res.sendStatus(400);
      if (demoStrategyFor(parsed.data.month).revision !== parsed.data.revision) return res.sendStatus(409);
      const saved = { ...parsed.data, revision: parsed.data.revision + 1 }; demoStrategySettings.set(saved.month, saved); return ok(saved);
    }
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
    if ((path === "/saas/platform/finance/costs" || path === "/saas/platform/finance/costs/export") && req.method === "GET") {
      const parsed = costListQuery.safeParse(req.query);
      if (!parsed.success) return res.sendStatus(400);
      const { year, month, category, status, q, page } = parsed.data;
      const rows = demoCosts.filter(row => Number(row.spentAt.slice(0, 4)) === year && (!month || Number(row.spentAt.slice(5, 7)) === month)
        && (!category || row.category === category) && (status === "all" || row.status.toLowerCase() === status)
        && `${row.label} ${row.reference} ${row.planName ?? ""}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.spentAt.localeCompare(a.spentAt));
      const exporting = path.endsWith("/export");
      if (exporting && rows.length > 1000) return res.sendStatus(409);
      const limit = exporting ? 1000 : 25, currentPage = exporting ? 1 : page;
      return ok({ items: rows.slice((currentPage - 1) * limit, currentPage * limit), total: rows.length, page: currentPage, limit });
    }
    if (path === "/saas/platform/finance/costs" && req.method === "POST") {
      const parsed = costInput.safeParse(req.body);
      if (!parsed.success) return res.sendStatus(400);
      const { spentAt, planId, reference, ...fields } = parsed.data;
      const plan = demoPlans.find(item => item.id === planId);
      if (planId && !plan) return res.sendStatus(404);
      const row: OperatingCost = { ...fields, id: randomBytes(12).toString("hex"), spentAt: spentAt.toISOString().slice(0, 10), planId, planName: plan?.name ?? null, reference: reference ?? "", status: "RECORDED", revision: 0 };
      demoCosts.unshift(row); return ok(row);
    }
    const costMatch = path.match(/^\/saas\/platform\/finance\/costs\/([a-f\d]{24})(\/void)?$/);
    if (costMatch) {
      const row = demoCosts.find(item => item.id === costMatch[1]);
      if (!row) return res.sendStatus(404);
      if (row.status !== "RECORDED" || row.revision !== req.body.revision) return res.sendStatus(409);
      if (costMatch[2] && req.method === "POST") {
        const parsed = costVoid.safeParse(req.body);
        if (!parsed.success) return res.sendStatus(400);
        row.status = "VOID"; row.voidReason = parsed.data.reason; row.revision++; return ok(row);
      }
      if (!costMatch[2] && req.method === "PATCH") {
        const parsed = costEdit.safeParse(req.body);
        if (!parsed.success) return res.sendStatus(400);
        const { spentAt, planId, reference, revision, ...fields } = parsed.data;
        const plan = demoPlans.find(item => item.id === planId);
        if (planId && !plan) return res.sendStatus(404);
        Object.assign(row, fields, { spentAt: spentAt.toISOString().slice(0, 10), planId, planName: plan?.name ?? null, reference: reference ?? "", revision: revision + 1 });
        return ok(row);
      }
      return res.sendStatus(405);
    }
    if (path === "/saas/platform/finance" || path === "/saas/platform/finance/ledger" || path === "/saas/platform/finance/ledger/export") {
      const now = new Date();
      const year = Number(req.query.year ?? now.getUTCFullYear());
      if (!Number.isInteger(year) || year < 2000 || year > now.getUTCFullYear()) return res.sendStatus(400);
      const paid = demoInvoices.filter(row => row.status === "PAID" && row.paidAt?.getUTCFullYear() === year);
      const fiscal = (rows: typeof demoInvoices): FiscalAmounts => rows.reduce((sum, row) => {
        const valid = typeof row.netHtGnf === "number" && typeof row.vatGnf === "number" && row.netHtGnf + row.vatGnf === row.amountGnf;
        return { count: sum.count + 1, amountGnf: sum.amountGnf + row.amountGnf, htGnf: sum.htGnf + (valid ? row.netHtGnf! : 0),
          vatGnf: sum.vatGnf + (valid ? row.vatGnf! : 0), unallocatedGnf: sum.unallocatedGnf + (valid ? 0 : row.amountGnf), unallocatedCount: sum.unallocatedCount + (valid ? 0 : 1) };
      }, { count: 0, amountGnf: 0, htGnf: 0, vatGnf: 0, unallocatedGnf: 0, unallocatedCount: 0 });
      if (path.includes("/ledger")) {
        const scope = String(req.query.scope ?? "paid");
        const q = String(req.query.q ?? "").toLowerCase();
        const page = Math.max(1, Number(req.query.page ?? 1));
        const month = Number(req.query.month ?? 0), method = req.query.method;
        const rows = (scope === "paid" ? paid : demoInvoices.filter(row => row.open && (scope === "open" || row.status.toLowerCase() === scope)))
          .filter(row => (!month || row.paidAt?.getUTCMonth() === month - 1) && (!method || row.paymentMethod === method)
            && `${row.reference} ${row.planName} ${row.receiptClientName ?? tenant.name}`.toLowerCase().includes(q));
        const exporting = path.endsWith("/export"), limit = exporting ? 1000 : 25, currentPage = exporting ? 1 : page;
        if (exporting && rows.length > limit) return res.sendStatus(409);
        return ok({ total: rows.length, limit, page: currentPage, items: rows.slice((currentPage - 1) * limit, currentPage * limit).map(row => ({ id: row.id, tenantId: tenant.id,
          name: row.receiptClientName ?? tenant.name, reference: row.reference, planName: row.planName, status: row.status, amountGnf: row.amountGnf,
          htGnf: row.netHtGnf ?? null, vatGnf: row.vatGnf ?? null, createdAt: row.createdAt, paidAt: row.paidAt, paymentMethod: row.paymentMethod })) });
      }
      const months: MonthRow[] = Array.from({ length: 12 }, (_, i) => ({ _id: i + 1, ...fiscal(paid.filter(row => row.paidAt?.getUTCMonth() === i)) }));
      const offers: OfferRow[] = demoPlans.map(plan => ({ _id: plan.id, name: plan.name, ...fiscal(paid.filter(row => row.planId === plan.id)) })).filter(row => row.count > 0);
      const open: OpenRow[] = (["PENDING", "DECLARED"] as const).map(status => {
        const list = demoInvoices.filter(row => row.open && row.status === status);
        const aged = list.filter(row => now.getTime() - row.createdAt.getTime() >= 30 * 86_400_000);
        const recent = list.filter(row => now.getTime() - row.createdAt.getTime() < 7 * 86_400_000);
        return { _id: status, count: list.length, amountGnf: fiscal(list).amountGnf, agedCount: aged.length, agedAmountGnf: fiscal(aged).amountGnf, recentCount: recent.length, recentAmountGnf: fiscal(recent).amountGnf };
      });
      const current = demoInvoices.find(row => row.status === "PAID" && row.periodStart && row.periodEnd && row.periodStart <= now && row.periodEnd > now);
      const known = current ? fiscal([current]).unallocatedCount === 0 : false;
      const recurring = current ? [{ _id: current.planId, name: current.planName, contracts: 1, knownContracts: known ? 1 : 0, rawMonthlyHtGnf: known ? current.netHtGnf! / current.months : 0 }] : [];
      const recorded = demoCosts.filter(row => row.status === "RECORDED" && Number(row.spentAt.slice(0, 4)) === year);
      const sums = (rows: OperatingCost[]) => ({ count: rows.length, amountHtGnf: rows.reduce((sum, row) => sum + row.amountHtGnf, 0) });
      const costs: CostRows = {
        months: [...new Set(recorded.map(row => Number(row.spentAt.slice(5, 7))))].map(_id => ({ _id, ...sums(recorded.filter(row => Number(row.spentAt.slice(5, 7)) === _id)) })),
        offers: [...new Set(recorded.map(row => row.planId))].map(_id => ({ _id, name: recorded.find(row => row.planId === _id)?.planName ?? null, ...sums(recorded.filter(row => row.planId === _id)) })),
        categories: [...new Set(recorded.map(row => row.category))].map(_id => ({ _id, ...sums(recorded.filter(row => row.category === _id)) })),
      };
      const methods = [...new Set(paid.map(row => row.paymentMethod ?? "UNKNOWN"))].map(_id => {
        const rows = paid.filter(row => (row.paymentMethod ?? "UNKNOWN") === _id);
        return { _id, count: rows.length, amountGnf: fiscal(rows).amountGnf };
      });
      const discountRows = paid.filter(row => fiscal([row]).unallocatedCount === 0 && typeof row.grossAmountGnf === "number" && typeof row.discountGnf === "number" && row.discountGnf >= 0 && row.grossAmountGnf - row.netHtGnf! === row.discountGnf);
      const discounts = [{ grossHtGnf: discountRows.reduce((sum, row) => sum + row.grossAmountGnf!, 0), rebatesGnf: discountRows.reduce((sum, row) => sum + row.discountGnf!, 0), knownCount: discountRows.length, promotionalCount: discountRows.filter(row => (row.promotionBps ?? 0) > 0).length }];
      return ok(aggregateFinance(year, now, { months, offers, methods, discounts }, open, recurring, commercialLicense.endsAt > now && commercialLicense.endsAt.getTime() - now.getTime() <= 30 * 86_400_000 ? 1 : 0, costs));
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
        const parsed = paymentDeclarationSchema.safeParse(req.body);
        if (!parsed.success || parsed.data.revision !== invoice.revision || parsed.data.amountGnf !== invoice.amountGnf) return res.sendStatus(400);
        const data = parsed.data;
        invoice.status = "DECLARED"; invoice.paymentMethod = data.method; invoice.declaredAt = new Date();
        if ("payerPhone" in data) {
          invoice.paymentProvider = ORANGE_MONEY_PROVIDER; invoice.paymentPayerPhone = data.payerPhone;
        } else {
          invoice.paymentProvider = data.provider; invoice.paymentReference = data.reference; invoice.paymentDate = data.paymentDate;
        }
        invoice.revision++; return ok(null);
      }
      if (match[2] === "confirm" && operator && req.method === "POST" && invoice.status === "DECLARED") {
        const parsed = paymentConfirmationSchema.safeParse(req.body);
        if (!parsed.success || parsed.data.revision !== invoice.revision) return res.sendStatus(409);
        if (invoice.paymentPayerPhone) {
          if (!parsed.data.reference || !parsed.data.paymentDate) return res.sendStatus(409);
          invoice.paymentReference = parsed.data.reference; invoice.paymentDate = parsed.data.paymentDate;
        }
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
  if ((path === "/agents" || /^\/references\/(tasks|attendance|leaves|evaluations|attestations|certificats)\/agents$/.test(path)) && req.method === "GET") return ok({ items: [agent], pagination: { page: 1, limit: 40, total: 1, totalPages: 1 } });
  if (path === "/agents/stats") return ok({ stats: { total: 1, active: 1, inactive: 0, onLeave: 0, suspended: 0, left: 0 } });
  if (path === "/workspace-notices" && req.method === "GET") {
    if (!notificationMode) return ok({});
    const snapshot = new Date().toISOString();
    const modules = user.role === "AGENT" ? ["attestations"] : ["agents", "attestations", "reports", "tasks"];
    return ok(Object.fromEntries(modules.map(module => {
      const marker = fixtureReads.get(user!.id + ":" + module) ?? "";
      const items = fixtureNotices.filter(item => item.module === module && item.createdAt > marker && item.createdAt <= snapshot && !fixtureItemReads.has(user!.id + ":" + item._id));
      return [module, { unread: items.length, items: items.slice(0, 8), snapshot }];
    })));
  }
  if (notificationMode && /^\/workspace-notices\/[^/]+\/read-items$/.test(path) && req.method === "PUT") {
    const module = path.split("/")[2];
    const ids = fixtureNotices.filter(item => item.module === module && Array.isArray(req.body.ids) && req.body.ids.includes(item._id)).map(item => item._id);
    ids.forEach(id => fixtureItemReads.add(user!.id + ":" + id));
    return ok({ ids });
  }
  if (notificationMode && /^\/workspace-notices\/[^/]+\/read$/.test(path) && req.method === "PUT") {
    fixtureReads.set(user.id + ":" + path.split("/")[2], String(req.body.through));
    return res.sendStatus(204);
  }
  if (notificationMode && path === "/__recette/add-notice" && req.method === "POST") {
    fixtureNotices.push({ module: "attestations", _id: "f".repeat(24), actorName: "Autre utilisateur fictif", title: "Nouvelle attestation délivrée", createdAt: new Date().toISOString() });
    return ok(null);
  }
  if (notificationMode && path === "/tasks/notifications") {
    const items = user.role === "AGENT" && !popupRead ? ["8", "9"].map(id => ({
      id: id.repeat(24), taskId: "7".repeat(24), kind: "ASSIGNED", title: "Tâche fictive", message: "Notification personnelle", createdAt: auditTime, readAt: null,
    })) : [];
    return ok({ items, unreadCount: items.length ? 1 : 0, total: items.length, openTasks: items.length ? 1 : 0, asOf: new Date().toISOString(), page: 1, limit: 20 });
  }
  if (notificationMode && /^\/tasks\/notifications\/task\/[^/]+\/read$/.test(path) && req.method === "POST") {
    popupRead = true;
    return ok(null);
  }
  if (notificationMode && path === "/tasks/notifications/popups") {
    const items = user.role === "AGENT" && !popupRead ? ["8", "9"].map(id => ({
      id: id.repeat(24), taskId: "7".repeat(24), kind: "ASSIGNED", title: "Tâche fictive", message: "Notification personnelle de recette", createdAt: auditTime,
    })) : [];
    return ok({ items, total: items.length, unreadCount: items.length ? 1 : 0, page: 1, limit: 100, asOf: new Date().toISOString() });
  }
  if (notificationMode && /^\/tasks\/notifications\/[^/]+\/read$/.test(path) && req.method === "PATCH") {
    popupRead = true;
    return ok(null);
  }
  if (path === "/piece-transfers/notifications") return ok({ items: [], unreadMessages: 0, unreadCommunications: 0, unreadMentions: 0, mentionAlerts: [], pagination: { page: 1, pages: 1, total: 0 } });
  if (path === "/tasks/notifications/popups") return ok({ items: [], unreadCount: 0, total: 0, page: 1, limit: 100, asOf: new Date().toISOString() });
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
