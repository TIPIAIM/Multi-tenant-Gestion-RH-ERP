import assert from "node:assert/strict";
import { test } from "node:test";
import { unreadTaskCount, type TaskPopup } from "../src/features/tasks/task-popup-state";
import { noticeModule } from "../src/features/notifications/workspace-notice-state";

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
