import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import {
  createRelationshipSchema, updateRelationshipSchema, relationshipTransition, createTicketSchema, replyTicketSchema,
  rateTicketSchema, canRateTicket, ticketReplyStatus, ticketStatusAllowed, followUpFilter, literalSearch, relationshipsQuerySchema,
} from "../src/modules/saas/saas-crm.policy.js";
import { SaasRelationshipModel, SaasSupportMessageModel } from "../src/modules/saas/saas-crm.models.js";

const base = { companyName: "Entreprise test", contactName: "Contact", email: "test@example.invalid", phone: "+224 600 000 000", source: "DIRECT" as const, nextFollowUpAt: null };
const update = { ...base, stage: "NEW", relation: "NORMAL", relationReason: "", lostReason: "", revision: 0 };
test("CRM contact data and UTC follow-up dates are strict; clients cannot forge internal fields", () => {
  assert.equal(createRelationshipSchema.safeParse({ ...base, stage: "LINKED" }).success, false);
  assert.equal(createRelationshipSchema.safeParse({ ...base, email: "wrong" }).success, false);
  assert.equal(createRelationshipSchema.safeParse({ ...base, nextFollowUpAt: "2026-02-30" }).success, false);
  const valid = createRelationshipSchema.parse({ ...base, nextFollowUpAt: "2026-12-30" });
  assert.equal(valid.nextFollowUpAt?.toISOString(), "2026-12-30T00:00:00.000Z");
  assert.equal(relationshipsQuerySchema.safeParse({ q: "test", page: "10001" }).success, false);
  assert.equal(literalSearch("test.*"), "test\\.\\*");
});
test("CRM linking is explicit and loss/non-renewal require reasons; no CRM transition activates a license", () => {
  const current = { stage: "NEW" as const };
  assert.equal(relationshipTransition(current, updateRelationshipSchema.parse(update)), null);
  assert.ok(relationshipTransition(current, updateRelationshipSchema.parse({ ...update, stage: "LINKED" })));
  assert.ok(relationshipTransition(current, updateRelationshipSchema.parse({ ...update, stage: "LOST" })));
  assert.equal(relationshipTransition(current, updateRelationshipSchema.parse({ ...update, stage: "LOST", lostReason: "Pas de budget" })), null);
  const linked = { stage: "LINKED" as const, tenantId: new Types.ObjectId() };
  assert.ok(relationshipTransition(linked, updateRelationshipSchema.parse(update)));
  assert.ok(relationshipTransition(linked, updateRelationshipSchema.parse({ ...update, stage: "LINKED", relation: "NON_RENEWAL" })));
  assert.equal(relationshipTransition(linked, updateRelationshipSchema.parse({ ...update, stage: "LINKED", relation: "NON_RENEWAL", relationReason: "Décision annoncée" })), null);
});
test("Follow-up due means today's UTC date or earlier and excludes lost prospects", () => {
  const now = new Date("2026-12-29T20:30:00Z");
  const due = followUpFilter("DUE", now);
  assert.deepEqual(due, { nextFollowUpAt: { $lt: new Date("2026-12-30T00:00:00Z"), $type: "date" }, stage: { $ne: "LOST" } });
  assert.deepEqual(followUpFilter("UPCOMING", now), { nextFollowUpAt: { $gte: new Date("2026-12-30T00:00:00Z"), $lt: new Date("2027-01-06T00:00:00Z") }, stage: { $ne: "LOST" } });
});
test("Support replies and ratings respect ticket lifecycle and reject spoofed authors and tenants", () => {
  assert.equal(createTicketSchema.safeParse({ subject: "Help!", category: "TECHNICAL", priority: "NORMAL", body: "Je sollicite une assistance.", tenantId: "other" }).success, false);
  assert.equal(replyTicketSchema.safeParse({ revision: 0, body: "Bonjour", author: "SUPPORT" }).success, false);
  assert.equal(rateTicketSchema.safeParse({ revision: 0, rating: 6 }).success, false);
  assert.equal(ticketReplyStatus({ status: "OPEN" }, true), "IN_PROGRESS");
  assert.equal(ticketReplyStatus({ status: "WAITING_CUSTOMER" }, false), "OPEN");
  assert.equal(ticketReplyStatus({ status: "RESOLVED" }, false), null);
  assert.equal(canRateTicket({ status: "RESOLVED" }), true);
  assert.equal(canRateTicket({ status: "RESOLVED", rating: 5 }), false);
  assert.equal(canRateTicket({ status: "OPEN" }), false);
  assert.equal(ticketStatusAllowed({ status: "RESOLVED", rating: 4 }, "OPEN"), false);
});
test("CRM database indexes declare a single dossier per linked tenant and scoped ticket conversations", () => {
  const relationships = SaasRelationshipModel.schema.indexes();
  assert.ok(relationships.some(([keys, options]) => keys.tenantId === 1 && options.unique && options.partialFilterExpression));
  assert.ok(SaasSupportMessageModel.schema.indexes().some(([keys]) => keys.tenantId === 1 && keys.ticketId === 1));
});
