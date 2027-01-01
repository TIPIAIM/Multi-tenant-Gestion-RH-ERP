import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { assignmentAllowed, assignmentSchema, incomingFields, MAX_SUPPORT_FILE_SIZE, messageFields, safeSupportFileName, supportReadSchema, ticketUnread, unreadExpression, validateSupportFiles } from "../src/modules/saas/saas-support.policy.js";
import type { SupportTicket } from "../src/modules/saas/saas-crm.models.js";
import { ticketsQuerySchema } from "../src/modules/saas/saas-crm.policy.js";

const oid = () => new Types.ObjectId();
const ticket = (): SupportTicket => ({
  tenantId: oid(), companyName: "Entreprise test", reference: "SUP-TEST", subject: "Demande test",
  category: "TECHNICAL", priority: "NORMAL", status: "OPEN", createdBy: oid(), createdAt: new Date(),
  updatedAt: new Date(), lastMessageAt: new Date(), revision: 0,
});

test("support: independent unread pointers and measured first response", () => {
  const row = ticket();
  assert.equal(ticketUnread(row, true), false);
  assert.equal(ticketUnread(row, false), false);
  row.trackingFromCreation = true;
  row.lastCustomerMessageId = oid();
  assert.equal(ticketUnread(row, true), true);
  assert.equal(ticketUnread(row, false), false);
  const now = new Date(), reply = oid();
  Object.assign(row, incomingFields(true, reply, row, now));
  assert.equal(row.firstReplyAt, now);
  assert.equal(ticketUnread(row, true), false);
  assert.equal(ticketUnread(row, false), true);
  const second = oid();
  Object.assign(row, incomingFields(false, second, row, new Date()));
  assert.equal(ticketUnread(row, true), true);
  assert.equal(ticketUnread(row, false), false);
  Object.assign(row, incomingFields(true, oid(), row, new Date(now.getTime() + 1000)));
  assert.equal(row.firstReplyAt, now);
  assert.deepEqual(messageFields(true), { incoming: "lastCustomerMessageId", read: "supportReadMessageId" });
  assert.ok(JSON.stringify(unreadExpression(false)).includes("customerReadMessageId"));
  assert.equal("firstReplyAt" in incomingFields(true, oid(), ticket(), now), false);
});

test("support: owner may assign, assigned operators may not seize others' tickets", () => {
  const self = oid() + ":" + oid(), other = oid() + ":" + oid();
  assert.equal(assignmentAllowed(null, self, self, false), true);
  assert.equal(assignmentAllowed(other, self, self, false), false);
  assert.equal(assignmentAllowed(other, null, self, false), false);
  assert.equal(assignmentAllowed(self, null, self, false), true);
  assert.equal(assignmentAllowed(null, other, self, false), false);
  assert.equal(assignmentAllowed(other, self, self, true), true);
  assert.equal(assignmentSchema.safeParse({ revision: 0, assigneeKey: other }).success, true);
  assert.equal(assignmentSchema.safeParse({ revision: 0, assigneeKey: "foreign" }).success, false);
  assert.equal(supportReadSchema.safeParse({ messageId: String(oid()), tenantId: String(oid()) }).success, false);
  assert.equal(ticketsQuerySchema.safeParse({ unread: "1", assignment: "MINE", priority: "HIGH" }).success, true);
  assert.equal(ticketsQuerySchema.safeParse({ unread: "true" }).success, false);
});

test("support: bounded uploads, signature validation and safe file names", () => {
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(16)]);
  const file = { buffer: png, size: png.length, originalname: "../capture.exe" };
  const [validated] = validateSupportFiles([file]);
  assert.equal(validated?.mime, "image/png");
  assert.equal(validated?.name, "capture.png");
  assert.equal(safeSupportFileName("..\\hidden.pdf", "application/pdf"), "hidden.pdf");
  assert.throws(() => validateSupportFiles([file, file, file]));
  assert.throws(() => validateSupportFiles([{ ...file, size: 1 }]));
  const html = Buffer.from("<html><script>alert(1)</script></html>");
  assert.throws(() => validateSupportFiles([{ buffer: html, size: html.length, originalname: "image.png" }]));
  const large = Buffer.concat([png, Buffer.alloc(MAX_SUPPORT_FILE_SIZE)]);
  assert.throws(() => validateSupportFiles([{ ...file, buffer: large, size: large.length }]));
});
