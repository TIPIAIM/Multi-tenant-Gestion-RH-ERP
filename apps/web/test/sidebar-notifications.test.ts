import assert from "node:assert/strict";
import { test } from "node:test";
import { unreadTaskCount, type TaskPopup } from "../src/features/tasks/task-popup-state";
import { acknowledgeNoticeItems, acknowledgeNoticeSnapshot, noticeModule, noticeDestination, type NoticeModule, type Notices } from "../src/features/notifications/workspace-notice-state";

test("one sidebar badge per unread task and no count when read or reassigned", () => {
  const notice = (id: string, taskId: string): TaskPopup => ({ id, taskId, kind: "ASSIGNED", title: "Test", message: "Test", createdAt: new Date().toISOString() });
  const first = notice("1", "a"), second = notice("2", "a"), third = notice("3", "b");
  assert.equal(unreadTaskCount([first, second, third]), 2);
  assert.equal(unreadTaskCount([second, third]), 2);
  assert.equal(unreadTaskCount([third]), 1);
  assert.equal(unreadTaskCount([]), 0);
  assert.equal(unreadTaskCount(), 0);
});

test("module mapping resolves nested paths without affecting communications and security journal", () => {
  for (const module of ["tasks", "attendance", "leaves", "roadmaps", "evaluations", "reports", "agents", "organisation", "users", "files", "payroll", "attestations", "certificats", "settings", "trainings", "recruitment", "backups"]) {
    assert.equal(noticeModule(`/${module}`), module);
    assert.equal(noticeModule(`/${module}/detail`), module);
  }
  assert.equal(noticeModule("/piece-transfers"), undefined);
  assert.equal(noticeModule("/audit"), undefined);
});

const existing: Notices = {
  unread: 12, snapshot: "2026-12-30T12:00:00.000Z",
  items: [
    { _id: "a", title: "Avis A", createdAt: "2026-12-30T11:00:00.000Z" },
    { _id: "b", title: "Avis B", createdAt: "2026-12-30T11:30:00.000Z" },
    { _id: "c", title: "Avis C", createdAt: "2026-12-30T11:40:00.000Z" },
  ],
};

test("reading displayed notices does not erase older undisplayed notices", () => {
  const next = acknowledgeNoticeItems(existing, ["a", "b", "b", "unknown"]);
  assert.equal(next.unread, 10);
  assert.deepEqual(next.items.map(item => item._id), ["c"]);
  assert.deepEqual(acknowledgeNoticeItems(next, ["a", "b"]), next);
  assert.equal(existing.unread, 12);
});

test("reading the last item clears the badge and repeated reads never go negative", () => {
  const last = { ...existing, unread: 1, items: existing.items.slice(0, 1) };
  const read = acknowledgeNoticeItems(last, ["a"]);
  assert.equal(read.unread, 0);
  assert.equal(acknowledgeNoticeItems(read, ["a"]).unread, 0);
});

test("bulk acknowledgement preserves notifications created after the acknowledged snapshot", () => {
  const newer: Notices = { ...existing, unread: 13, snapshot: "2026-12-30T12:05:00.000Z",
    items: [...existing.items, { _id: "d", title: "Nouveau", createdAt: "2026-12-30T12:04:00.000Z" }] };
  assert.deepEqual(acknowledgeNoticeSnapshot(existing, existing.snapshot).items, []);
  assert.equal(acknowledgeNoticeSnapshot(existing, existing.snapshot).unread, 0);
  const remaining = acknowledgeNoticeSnapshot(newer, existing.snapshot);
  assert.deepEqual(remaining.items.map(item => item._id), ["d"]);
  assert.ok(remaining.unread >= 1);
});
test("one clicked notification is removed even when multiple notices refer to the same record", () => {
  const resourceId = "a".repeat(24);
  const data: Notices = { ...existing, items: existing.items.map(item => ({ ...item, resourceId })) };
  const next = acknowledgeNoticeItems(data, ["b"]);
  assert.equal(next.unread, 11);
  assert.deepEqual(next.items.map(item => item._id), ["a", "c"]);
  assert.equal(noticeDestination("leaves", data.items[1]!).path, `/leaves?request=${resourceId}`);
});

test("notice navigation selects the allowlisted record and safely falls back for older notices", () => {
  const resourceId = "a".repeat(24);
  const item = { ...existing.items[0]!, resourceId };
  const expected: Partial<Record<NoticeModule, string>> = {
    tasks: "task", attendance: "attendance", leaves: "request", evaluations: "evaluation", roadmaps: "roadmap", reports: "report", agents: "agent", users: "user", organisation: "unit", payroll: "payroll", attestations: "document", certificats: "document",
  };
  for (const [module, key] of Object.entries(expected)) assert.deepEqual(noticeDestination(module as NoticeModule, item), { path: `/${module}?${key}=${resourceId}`, direct: true });
  assert.equal(noticeDestination("trainings", { ...item, resourceKind: "session" }).path, `/trainings?session=${resourceId}`);
  assert.equal(noticeDestination("trainings", { ...item, resourceKind: "need" }).path, `/trainings?tab=needs&need=${resourceId}`);
  assert.equal(noticeDestination("recruitment", { ...item, resourceKind: "job" }).path, `/recruitment?job=${resourceId}`);
  assert.equal(noticeDestination("recruitment", { ...item, resourceKind: "application" }).path, `/recruitment?application=${resourceId}`);
  assert.deepEqual(noticeDestination("leaves", { ...item, resourceKind: "balance" }), { path: "/leaves", direct: false });
  assert.deepEqual(noticeDestination("reports", existing.items[0]!), { path: "/reports", direct: false });
  assert.deepEqual(noticeDestination("reports", { ...item, resourceId: "https://example.com" }), { path: "/reports", direct: false });
});
