import assert from "node:assert/strict";
import { test } from "node:test";
import { canManageParticipants } from "../src/modules/piece-transfers/piece-transfer-participant-policy.ts";
import { computeCommunicationReadStats } from "../src/modules/piece-transfers/piece-transfer-read-stats.ts";
import { discussionSearchPattern } from "../src/modules/piece-transfers/piece-transfer-search.ts";

test("discussion search handles French accents and treats regex syntax as literal text", () => {
  assert.equal(discussionSearchPattern("reunion").test("Réunion du comité"), true);
  assert.equal(discussionSearchPattern("déjà").test("DEJA envoyé"), true);
  assert.equal(discussionSearchPattern("a.b").test("aXb"), false);
  assert.equal(discussionSearchPattern("a.b").test("a.b"), true);
  assert.equal(discussionSearchPattern("[.*]").test("[.*]"), true);
});

test("only a creator or an active participating administrator may expand an active discussion", () => {
  const active = { status: "ACTIVE", senderUserId: "creator" };
  assert.equal(canManageParticipants(active, { userId: "creator", role: "AGENT" }, false), true);
  assert.equal(canManageParticipants(active, { userId: "admin", role: "TENANT_ADMIN" }, true), true);
  assert.equal(canManageParticipants(active, { userId: "admin", role: "TENANT_ADMIN" }, false), false);
  assert.equal(canManageParticipants(active, { userId: "member", role: "AGENT" }, true), false);
  assert.equal(canManageParticipants({ ...active, status: "REVOKED" }, { userId: "creator", role: "TENANT_ADMIN" }, true), false);
});

test("opening the initial discussion does not falsely mark historical messages read for a newly added member", () => {
  const transfers = [{ _id: "thread", senderUserId: "creator", status: "ACTIVE" }];
  const addedAt = new Date("2026-11-02T12:00:00Z");
  const recipients = [{ transferId: "thread", recipientUserId: "new-member", status: "ACTIVE", isRead: true, firstReadAt: addedAt, addedAt }];
  const messages = [
    { _id: "old", transferId: "thread", senderUserId: "creator", status: "ACTIVE", createdAt: new Date("2026-11-01T10:00:00Z") },
    { _id: "deleted", transferId: "thread", senderUserId: "creator", status: "DELETED", createdAt: new Date("2026-11-01T12:00:00Z") },
  ];
  assert.deepEqual(computeCommunicationReadStats(transfers, recipients, messages, []).get("new-member"), {
    activeMessagesReceived: 2, messagesRead: 1, messagesUnread: 1, unreadCommunications: 1,
  });
  assert.deepEqual(computeCommunicationReadStats(transfers, recipients, messages, [{
    transferId: "thread", userId: "new-member", lastReadMessageAt: messages[0]!.createdAt, lastReadMessageId: "old",
  }]).get("new-member"), {
    activeMessagesReceived: 2, messagesRead: 2, messagesUnread: 0, unreadCommunications: 0,
  });
});

test("discussion search tolerates French accents but treats special characters literally", () => {
  assert.equal(discussionSearchPattern("reunion").test("Réunion du personnel"), true);
  assert.equal(discussionSearchPattern("équipe").test("EQUIPE"), true);
  assert.equal(discussionSearchPattern("plan (1).pdf").test("plan (1).pdf"), true);
  assert.equal(discussionSearchPattern(".*").test("un message"), false);
});

test("reading a root and one reply preserves subsequent messages and personal unread counts", () => {
  const transfers = [{ _id: "thread", senderUserId: "sender", status: "ACTIVE" }];
  const joined = new Date("2026-12-30T10:00:00Z");
  const recipients = [
    { transferId: "thread", recipientUserId: "reader", status: "ACTIVE", isRead: true, addedAt: joined, firstReadAt: joined },
    { transferId: "thread", recipientUserId: "other", status: "ACTIVE", isRead: false, addedAt: joined },
  ];
  const messages = [
    { _id: "a", transferId: "thread", senderUserId: "sender", status: "ACTIVE", createdAt: new Date("2026-12-30T11:00:00Z") },
    { _id: "b", transferId: "thread", senderUserId: "other", status: "ACTIVE", createdAt: new Date("2026-12-30T11:01:00Z") },
    { _id: "c", transferId: "thread", senderUserId: "reader", status: "ACTIVE", createdAt: new Date("2026-12-30T11:02:00Z") },
  ];
  const counts = computeCommunicationReadStats(transfers, recipients, messages, [
    { transferId: "thread", userId: "reader", lastReadMessageAt: messages[0]!.createdAt, lastReadMessageId: "a" },
  ]);
  assert.equal(counts.get("reader")?.messagesUnread, 1);
  assert.equal(counts.get("reader")?.unreadCommunications, 1);
  assert.equal(counts.get("other")?.messagesUnread, 3);
  assert.equal(counts.get("sender")?.messagesUnread, 2);
});