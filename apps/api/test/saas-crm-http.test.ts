import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import mongoose, { Types, type ClientSession } from "mongoose";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";
import { SaasSupportTicketModel, SaasSupportMessageModel, type SupportTicket } from "../src/modules/saas/saas-crm.models.js";
import { crmCustomerRouter, crmOperatorRouter } from "../src/modules/saas/saas-crm.routes.js";

const oid = (ch: string) => new Types.ObjectId(ch.repeat(24));
// Isolated router fixture: authentication is simulated; no real database or network beyond loopback.
test("CRM HTTP: operator-only management; tenant-scoped reads, replies, resolution and ratings", async t => {
  const ownerTenant = oid("1"), owner = oid("2"), a = oid("3"), b = oid("4"), admin = oid("5"), ticketId = oid("6");
  const prev = process.env.SAAS_OPERATOR_ACCOUNTS; process.env.SAAS_OPERATOR_ACCOUNTS = String(ownerTenant) + ":" + String(owner);
  t.after(() => { if (prev === undefined) delete process.env.SAAS_OPERATOR_ACCOUNTS; else process.env.SAAS_OPERATOR_ACCOUNTS = prev; });
  const query = (value: unknown) => { const q = { select: () => q, lean: () => q, sort: () => q, skip: () => q, limit: () => q, session: () => q, exec: async () => value }; return q; };
  const row: SupportTicket & { _id: Types.ObjectId } = { _id: ticketId, tenantId: a, companyName: "Entreprise A", reference: "SUP-TEST", subject: "Assistance test", category: "TECHNICAL", priority: "NORMAL", status: "OPEN", revision: 0, createdAt: new Date(), updatedAt: new Date(), lastMessageAt: new Date(), createdBy: admin };
  const fakeSession = {} as ClientSession;
  const writes: { tenantId: unknown; ticketId: unknown; author: unknown; actorId: unknown }[] = [];
  t.mock.method(mongoose.connection, "transaction", async (callback: (session: ClientSession) => Promise<unknown>) => callback(fakeSession));
  t.mock.method(TenantModel, "distinct", () => query([ownerTenant]));
  t.mock.method(SaasSupportTicketModel, "findOne", (filter: { _id?: unknown; tenantId?: unknown }) => {
    const value = filter.tenantId;
    const allowed = String(value) === String(a) || (typeof value === "object" && value !== null && "$nin" in value);
    return query(allowed && String(filter._id) === String(ticketId) ? row : null);
  });
  t.mock.method(SaasSupportMessageModel, "find", (filter: { ticketId?: unknown; tenantId?: unknown }) => {
    assert.equal(String(filter.tenantId), String(a)); assert.equal(String(filter.ticketId), String(ticketId));
    return query([{ _id: oid("7"), author: "CUSTOMER", actorId: admin, body: "Message test", createdAt: new Date() }]);
  });
  t.mock.method(SaasSupportMessageModel, "countDocuments", () => query(1));
  t.mock.method(SaasSupportTicketModel, "findOneAndUpdate", (filter: { _id?: unknown; tenantId?: unknown; revision?: number }, update: { $set: Partial<SupportTicket>; $inc: { revision: number } }) => {
    const value = filter.tenantId;
    const allowed = String(value) === String(a) || (typeof value === "object" && value !== null && "$nin" in value);
    if (!allowed || String(filter._id) !== String(ticketId) || filter.revision !== row.revision) return query(null);
    Object.assign(row, update.$set); row.revision += update.$inc.revision;
    return query(row);
  });
  t.mock.method(SaasSupportMessageModel, "create", async (rows: typeof writes, options: { session: ClientSession }) => {
    assert.equal(options.session, fakeSession);
    for (const message of rows) { assert.equal(String(message.tenantId), String(a)); assert.equal(String(message.ticketId), String(ticketId)); writes.push(message); }
    return rows;
  });
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const as = req.header("x-test-user");
    const tenant = as === "owner" ? ownerTenant : as === "other" ? b : a;
    Object.assign(req, { auth: { tenantId: String(tenant), userId: String(as === "owner" ? owner : admin), role: as === "agent" ? "AGENT" : "TENANT_ADMIN" }, tenant: { _id: tenant, name: "Test", saasInternal: as === "owner" } });
    next();
  });
  app.use("/crm", crmOperatorRouter); app.use("/tickets", crmCustomerRouter);
  app.use((error: { statusCode?: number; status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(error.statusCode ?? error.status ?? 400).json({ error: true }); });
  const server = app.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => server.close());
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const get = (path: string, as: string) => fetch("http://127.0.0.1:" + address.port + path, { headers: { "x-test-user": as } });
  assert.equal((await get("/crm/tickets/" + ticketId, "client")).status, 403);
  assert.equal((await get("/tickets/" + ticketId, "agent")).status, 403);
  assert.equal((await get("/tickets/" + ticketId, "owner")).status, 403);
  assert.equal((await get("/tickets/" + ticketId, "other")).status, 404);
  assert.equal((await get("/tickets/" + ticketId + "/messages", "other")).status, 404);
  const customer = await get("/tickets/" + ticketId + "/messages", "client"); assert.equal(customer.status, 200);
  assert.equal(customer.headers.get("cache-control"), "private, no-store"); const data = await customer.json() as { data: { items: Record<string, unknown>[] } };
  assert.equal(data.data.items[0]?.body, "Message test"); assert.equal(data.data.items[0]?.actorId, undefined);
  assert.equal((await get("/crm/tickets/" + ticketId, "owner")).status, 200);
  const send = (path: string, as: string, body: unknown, method = "POST") => fetch("http://127.0.0.1:" + address.port + path, { method, headers: { "x-test-user": as, "content-type": "application/json" }, body: JSON.stringify(body) });
  const clientTicket = "/tickets/" + ticketId, ownerTicket = "/crm/tickets/" + ticketId;
  assert.equal((await send(clientTicket + "/messages", "other", { revision: 0, body: "Message étranger" })).status, 404);
  assert.equal((await send(clientTicket + "/messages", "client", { revision: 0, body: "Faux support", author: "SUPPORT" })).status, 400);
  assert.equal(writes.length, 0);
  assert.equal((await send(clientTicket + "/messages", "client", { revision: 0, body: "Demande client" })).status, 201);
  assert.equal(writes[0]?.author, "CUSTOMER"); assert.equal(String(writes[0]?.actorId), String(admin));
  assert.equal((await send(clientTicket + "/messages", "client", { revision: 0, body: "Révision ancienne" })).status, 409);
  assert.equal((await send(ownerTicket + "/messages", "owner", { revision: 1, body: "Réponse du support" })).status, 201);
  assert.equal(writes[1]?.author, "SUPPORT"); assert.equal(String(writes[1]?.actorId), String(owner)); assert.equal(row.status, "IN_PROGRESS");
  assert.equal((await send(clientTicket + "/rating", "client", { revision: 2, rating: 5 })).status, 409);
  assert.equal((await send(ownerTicket, "owner", { revision: 2, status: "RESOLVED", priority: "NORMAL" }, "PATCH")).status, 200);
  assert.equal((await send(clientTicket + "/rating", "other", { revision: 3, rating: 1 })).status, 404);
  assert.equal((await send(ownerTicket + "/rating", "owner", { revision: 3, rating: 5 })).status, 404);
  assert.equal((await send(clientTicket + "/rating", "client", { revision: 3, rating: 5, feedback: "Merci" })).status, 200);
  assert.equal(row.rating, 5);
  assert.equal((await send(clientTicket + "/rating", "client", { revision: 4, rating: 1 })).status, 409);
  assert.equal((await send(ownerTicket, "owner", { revision: 4, status: "OPEN", priority: "NORMAL" }, "PATCH")).status, 409);
  assert.equal((await send(clientTicket + "/messages", "client", { revision: 4, body: "Ticket fermé" })).status, 409);
  assert.equal(writes.length, 2);
});
