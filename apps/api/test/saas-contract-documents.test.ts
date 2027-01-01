import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { Types } from "mongoose";
import { ZodError } from "zod";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";
import { SaasBillingModel } from "../src/modules/saas/saas.models.js";
import { SaasContractModel, type SaasContract } from "../src/modules/saas/saas-contracts.model.js";
import { SaasPlatformSettingsModel } from "../src/modules/saas/saas-platform-settings.model.js";
import { contractCustomerRouter, contractOwnerRouter } from "../src/modules/saas/saas-contracts.routes.js";
import { contractExpiry, contractListSchema, contractTransitionSchema, createContractSchema, customerContractListSchema, customerContractScope, editContractSchema, literalSearch, mayPublishContract, ownerContractFilter } from "../src/modules/saas/saas-contracts.policy.js";
import { renderSaasContract } from "../src/modules/saas/saas-contracts.pdf.js";
import { vipLicense } from "../src/modules/saas/saas-policy.js";

const oid = (v: string) => new Types.ObjectId(v.repeat(24));
const ownerTenant = oid("1"), ownerUser = oid("2"), tenantA = oid("3"), adminA = oid("4"), tenantB = oid("5"), adminB = oid("6"), invoiceId = oid("7");
const input = { kind: "SUBSCRIPTION", title: "Contrat Essentiel", startsOn: "2027-01-01", endsOn: "2028-01-01", clauses: "Conditions contractuelles relues et approuvées pour publication.", issuerRepresentative: "Prestataire", clientRepresentative: "Client", invoiceId: String(invoiceId) };
const now = new Date("2027-01-01T12:00:00Z");

test("contract schemas enforce dates, source exclusivity, explicit approval and literal filters", () => {
  assert.equal(createContractSchema.safeParse(input).success, true);
  for (const dates of [{ startsOn: "2027-02-29" }, { endsOn: null }, { endsOn: "2026-01-01" }, { endsOn: input.startsOn }]) assert.equal(createContractSchema.safeParse({ ...input, ...dates }).success, false);
  assert.equal(createContractSchema.safeParse({ ...input, kind: "VIP" }).success, false);
  assert.equal(createContractSchema.safeParse({ ...input, kind: "VIP", invoiceId: undefined, endsOn: null }).success, true);
  assert.equal(createContractSchema.safeParse({ ...input, kind: "AMENDMENT", invoiceId: undefined, parentId: String(invoiceId) }).success, true);
  assert.equal(createContractSchema.safeParse({ ...input, tenantId: String(tenantB) }).success, false);
  assert.equal(editContractSchema.safeParse({ ...input, revision: 0 }).success, false);
  assert.equal(contractTransitionSchema.safeParse({ action: "publish", revision: 0, confirmReview: false }).success, false);
  assert.equal(contractTransitionSchema.safeParse({ action: "withdraw", revision: 0, reason: "" }).success, false);
  assert.equal(customerContractListSchema.safeParse({ tenantId: String(tenantB) }).success, false);
  assert.equal(contractListSchema.safeParse({ page: "1001" }).success, false);
  assert.equal(literalSearch("a.*[x]"), "a\\.\\*\\[x\\]");
  assert.equal(mayPublishContract("DRAFT", "court"), false);
  assert.equal(mayPublishContract("PUBLISHED", input.clauses), false);
  assert.equal(mayPublishContract("DRAFT", input.clauses), true);
});
test("contract expiry is descriptive, calendar-based and never applied to drafts or withdrawn documents", () => {
  const base = { status: "PUBLISHED" as const, startsOn: "2026-01-01", endsOn: "2027-01-31" };
  assert.equal(contractExpiry(base, now), "DUE");
  assert.equal(contractExpiry({ ...base, endsOn: "2026-12-31" }, now), "EXPIRED");
  assert.equal(contractExpiry({ ...base, endsOn: null }, now), "NO_END");
  assert.equal(contractExpiry({ ...base, startsOn: "2027-01-02" }, now), "UPCOMING");
  assert.equal(contractExpiry({ ...base, status: "WITHDRAWN" }, now), null);
  assert.deepEqual(ownerContractFilter("DUE", now), { status: "PUBLISHED", startsOn: { $lte: "2027-01-01" }, endsOn: { $gte: "2027-01-01", $lte: "2027-01-31" } });
  assert.deepEqual(customerContractScope(String(tenantA)), { tenantId: String(tenantA), publishedAt: { $type: "date" }, status: { $in: ["PUBLISHED", "WITHDRAWN"] } });
});

function query<T>(value: T) { const q = { select: () => q, lean: () => q, limit: () => q, skip: () => q, sort: () => q, exec: async () => value }; return q; }
type Stored = SaasContract & { _id: Types.ObjectId };
function matches(row: Stored, f: Record<string, unknown>) {
  if (String(row.tenantId) !== String(f.tenantId) || (f._id && String(row._id) !== String(f._id))) return false;
  if (f.publishedAt && !row.publishedAt) return false;
  if (typeof f.status === "string" && row.status !== f.status) return false;
  if (typeof f.status === "object" && f.status && !(f.status as { $in: string[] }).$in.includes(row.status)) return false;
  return f.revision === undefined || f.revision === row.revision;
}
test("contract HTTP: explicit publication, tenant isolation, immutable publication, source checks and historical withdrawal", async t => {
  const previous = process.env.SAAS_OPERATOR_ACCOUNTS;
  process.env.SAAS_OPERATOR_ACCOUNTS = `${ownerTenant}:${ownerUser}`;
  t.after(() => { if (previous === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = previous; });
  const a = { _id: tenantA, name: "Entreprise A", legalName: "Entreprise A SA", address: "Conakry", saasInternal: false, saasLicense: vipLicense(8, false, now) };
  const b = { _id: tenantB, name: "Entreprise B", saasInternal: false };
  const owner = { _id: ownerTenant, name: "Propriétaire", saasInternal: true };
  const rows: Stored[] = [];
  let invoiceCancelled = false, amount = 236000;
  t.mock.method(TenantModel, "findOne", (f: Record<string, unknown>) => query([a, b, owner].find(item => String(item._id) === String(f._id) && !item.saasInternal) ?? null));
  t.mock.method(SaasPlatformSettingsModel, "findById", () => ({ session: () => query(null) }));
  t.mock.method(SaasBillingModel, "findOne", (f: Record<string, unknown>) => {
    assert.equal(f.archivedAt, null); assert.deepEqual(f.status, { $in: ["PENDING", "DECLARED", "PAID"] });
    return query(!invoiceCancelled && String(f.tenantId) === String(tenantA) && String(f._id) === String(invoiceId) ? { _id: invoiceId, reference: "REAL-001", planName: "Essentiel", maxUsers: 8, months: 12, monthlyPriceGnf: 200000, amountGnf: amount, netHtGnf: 200000, vatGnf: 36000, taxRateBps: 1800 } : null);
  });
  t.mock.method(SaasContractModel, "create", async (value: Stored) => { const row = { publishedAt: null, withdrawnAt: null, withdrawReason: "", ...value, createdAt: now, updatedAt: now }; rows.push(row); return row; });
  t.mock.method(SaasContractModel, "find", (f: Record<string, unknown>) => query(rows.filter(row => matches(row, f))));
  t.mock.method(SaasContractModel, "countDocuments", (f: Record<string, unknown>) => query(rows.filter(row => matches(row, f)).length));
  t.mock.method(SaasContractModel, "findOne", (f: Record<string, unknown>) => query(rows.find(row => matches(row, f)) ?? null));
  t.mock.method(SaasContractModel, "findOneAndUpdate", (f: Record<string, unknown>, u: { $set: Partial<Stored>; $inc: { revision: number }; $push: { history: Stored["history"][number] } }) => {
    const row = rows.find(item => matches(item, f)); if (!row) return query(null);
    Object.assign(row, u.$set); row.revision += u.$inc.revision; row.history.push(u.$push.history); return query(row);
  });
  // These endpoints must never write payment or licence records.
  t.mock.method(SaasBillingModel, "create", () => { throw new Error("unexpected invoice write"); });
  t.mock.method(TenantModel, "findOneAndUpdate", () => { throw new Error("unexpected licence write"); });
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const role = req.get("x-test-role"), tenant = role === "owner" ? owner : role === "b" ? b : a;
    Object.assign(req, { tenant, auth: { tenantId: String(tenant._id), userId: String(role === "owner" ? ownerUser : role === "b" ? adminB : adminA), role: role === "agent" ? "AGENT" : "TENANT_ADMIN" } }); next();
  });
  app.use("/owner", contractOwnerRouter); app.use("/customer", contractCustomerRouter);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(error instanceof ZodError ? 400 : (error as { statusCode?: number }).statusCode ?? 500).json({ error: String(error) }));
  const server = app.listen(0, "127.0.0.1"); t.after(() => server.close()); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string"); const base = `http://127.0.0.1:${address.port}`;
  const request = (route: string, role = "owner", method = "GET", data?: unknown) => fetch(base + route, { method, headers: { "x-test-role": role, "content-type": "application/json" }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
  const path = `/owner/${tenantA}`;
  assert.equal((await request(path, "a")).status, 403);
  assert.equal((await request("/customer", "agent")).status, 403);
  assert.equal((await request(`/owner/${ownerTenant}`)).status, 404);
  assert.equal((await request(`/owner/${tenantB}`, "owner", "POST", input)).status, 409);
  assert.equal((await request(path, "owner", "POST", { ...input, invoiceId: String(oid("8")) })).status, 409);
  const response = await request(path, "owner", "POST", input); assert.equal(response.status, 201);
  const created = (await response.json() as { data: { id: string } }).data;
  const url = `${path}/${created.id}`;
  assert.equal((await request(`/customer/${created.id}/pdf`, "a")).status, 404);
  assert.equal((await request(`${url}/transition`, "owner", "POST", { action: "publish", revision: 1, confirmReview: true })).status, 409);
  invoiceCancelled = true;
  assert.equal((await request(`${url}/transition`, "owner", "POST", { action: "publish", revision: 0, confirmReview: true })).status, 409);
  invoiceCancelled = false; amount = 240000;
  assert.equal((await request(`${url}/transition`, "owner", "POST", { action: "publish", revision: 0, confirmReview: true })).status, 409);
  const { invoiceId: _invoice, kind: _kind, ...content } = input;
  assert.equal((await request(url, "owner", "PATCH", { ...content, revision: 0 })).status, 200);
  assert.equal((await request(`${url}/transition`, "owner", "POST", { action: "publish", revision: 1, confirmReview: true })).status, 200);
  assert.equal((await request(url, "owner", "PATCH", { ...content, revision: 2 })).status, 409);
  assert.equal((await request(`/customer/${created.id}/pdf`, "b")).status, 404);
  const pdf = await request(`/customer/${created.id}/pdf`, "a"); assert.equal(pdf.status, 200); assert.equal(pdf.headers.get("content-type"), "application/pdf");
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
  assert.equal((await request(`/owner/${tenantB}`, "owner", "POST", { ...content, kind: "AMENDMENT", parentId: created.id })).status, 409);
  assert.equal((await request(path, "owner", "POST", { ...content, kind: "AMENDMENT", parentId: created.id })).status, 201);
  assert.equal((await request(path, "owner", "POST", { ...content, kind: "VIP", endsOn: null })).status, 201);
  assert.equal((await request(`${url}/transition`, "owner", "POST", { action: "withdraw", revision: 2, reason: "Correction du document" })).status, 200);
  const published = await (await request("/customer", "a")).json() as { data: { items: { id: string; status: string; withdrawReason?: string }[] } };
  assert.deepEqual(published.data.items.map(item => item.status), ["WITHDRAWN"]); assert.equal(published.data.items[0]?.withdrawReason, undefined);
  assert.equal((await request(`/customer/${created.id}/pdf`, "a")).status, 200);
  assert.equal(rows[0]?.history.length, 4);
});

test("PDF supports long documents, including explicit non-signed and historical states", async () => {
  const party = { name: "RH Plateforme", taxId: "NIF 123", registration: "", address: "Conakry" };
  const row: SaasContract = { ...input, kind: "VIP", tenantId: tenantA, status: "WITHDRAWN", revision: 3, reference: "CTR-2027-TEST", endsOn: null, source: { kind: "VIP", planName: "VIP", maxUsers: 8, grantedOn: "2027-01-01", suspended: false }, issuer: party, client: party, publishedAt: now, withdrawnAt: now, withdrawReason: "Interne", createdAt: now, updatedAt: now, history: [], clauses: "Article. Conditions de mise à disposition et obligations des parties.\n".repeat(140) };
  const bytes = await renderSaasContract(row); assert.equal(bytes.subarray(0, 4).toString(), "%PDF");
  assert.ok((bytes.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length >= 3);
});
