import assert from "node:assert/strict";
import { test } from "node:test";
import { canAccessModulePath, getNavigationGroups } from "../src/config/navigation";
import type { UserRole } from "../src/features/auth/auth.types";

const roles: UserRole[] = ["TENANT_ADMIN", "RH_MANAGER", "DIRECTION", "SERVICE_MANAGER", "AGENT"];
test("security journal is available only to company administrators", () => {
  for (const role of roles) {
    assert.equal(canAccessModulePath(role, "/audit"), role === "TENANT_ADMIN");
    assert.equal(getNavigationGroups(role).some(group => group.items.some(item => item.to === "/audit")), role === "TENANT_ADMIN");
  }
});
const paths = ["/dashboard", "/reports", "/organisation", "/agents", "/users", "/files", "/piece-transfers", "/tasks", "/roadmaps", "/payroll", "/attendance", "/leaves", "/evaluations", "/attestations", "/certificats", "/trainings", "/recruitment", "/settings", "/backups", "/audit"];
test("all module URLs follow the exact sidebar role policy", () => {
  for (const role of roles) {
    const visible = new Set(getNavigationGroups(role).flatMap(g => g.items.map(i => i.to)));
    assert.equal(canAccessModulePath(role, "/"), true);
    for (const path of paths) {
      assert.equal(canAccessModulePath(role, path), visible.has(path), role + " " + path);
      assert.equal(canAccessModulePath(role, path + "/?q=test"), visible.has(path));
    }
    assert.equal(canAccessModulePath(role, "/not-a-module"), false);
  }
});
test("individual permissions remain usable while administrative URLs are blocked", () => {
  for (const path of ["/dashboard", "/piece-transfers", "/tasks", "/roadmaps", "/payroll", "/attendance", "/leaves", "/evaluations", "/trainings"])
    assert.equal(canAccessModulePath("AGENT", path), true);
  for (const path of ["/users", "/files", "/backups", "/settings", "/reports", "/recruitment", "/agents", "/organisation"])
    assert.equal(canAccessModulePath("AGENT", path), false);
  assert.equal(canAccessModulePath("RH_MANAGER", "/settings"), true);
  assert.equal(canAccessModulePath("RH_MANAGER", "/backups"), false);
  assert.equal(canAccessModulePath("DIRECTION", "/payroll"), false);
  assert.equal(canAccessModulePath("SERVICE_MANAGER", "/files"), false);
});

import { featureForPath } from "../src/features/settings/module-access";
import { modulePath } from "../src/config/module-path";
test("case-insensitive route aliases still enforce feature flags", () => {
  assert.equal(featureForPath("/REPORTS?x=1"), "reports");
  assert.equal(featureForPath("/PayRoll"), "payroll");
  assert.equal(featureForPath("/__proto__"), undefined);
  assert.equal(modulePath("/CERTIFICATS/"), "/certificats");
  assert.equal(modulePath("/ATTENDANCE/history?year=2026"), "/attendance");
  assert.equal(canAccessModulePath("AGENT", "/CERTIFICATS/"), true);
  assert.equal(canAccessModulePath("AGENT", "/AUDIT/"), false);
});
