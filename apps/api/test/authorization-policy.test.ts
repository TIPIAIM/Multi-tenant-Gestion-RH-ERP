import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { canReadRegistryEntry, canDeleteRegistryEntry, fileHistoryScope, FILE_ACCESS_POLICY_VERSION } from "../src/modules/files/files-access.js";
import { hasPermission } from "../src/modules/auth/permissions.js";
import type { Actor, Entry, Reference } from "../src/modules/files/files.types.js";
import { canDownloadRoadmapKpiFile, type RoadmapActor } from "../src/modules/roadmaps/roadmap.access.js";
import type { RoadmapDocument } from "../src/modules/roadmaps/roadmap.types.js";

const id = new Types.ObjectId();
const tenantId = new Types.ObjectId();
const entry = (...modules: string[]): Pick<Entry, "modules" | "references"> => ({
  modules,
  references: modules.map(module => ({module} as Reference)),
});
test("registry checks every grouped reference and denies unknown modules", () => {
  for (const module of ["agents", "tasks", "roadmaps", "evaluations", "training", "recruitment"])
    assert.equal(canReadRegistryEntry("RH_MANAGER", entry(module)), true);
  for (const module of ["tasks", "roadmaps", "communications", "branding", "unknown"])
    assert.equal(canDeleteRegistryEntry("RH_MANAGER", entry(module)), false);
  for (const module of ["communications", "branding", "unknown"]) {
    assert.equal(canReadRegistryEntry("RH_MANAGER", entry("agents", module)), false);
    assert.equal(canReadRegistryEntry("TENANT_ADMIN", entry("agents", module)), true);
  }
  assert.equal(canReadRegistryEntry("RH_MANAGER", { modules: ["agents"], references: [{module:"communications"} as Reference] }), false);
  assert.equal(canDeleteRegistryEntry("RH_MANAGER", entry("agents", "tasks")), false);
  assert.equal(canReadRegistryEntry("RH_MANAGER", entry()), false);
  assert.equal(canDeleteRegistryEntry("RH_MANAGER", entry("agents", "evaluations")), true);
  for (const role of ["AGENT", "DIRECTION", "SERVICE_MANAGER", "UNKNOWN"]) {
    assert.equal(canReadRegistryEntry(role, entry("agents")), false);
    assert.equal(canDeleteRegistryEntry(role, entry("agents")), false);
  }
});
test("HR export and history queries bind tenant, account and policy version", () => {
  const actor: Actor = { tenantId, userId:id, slug:"test", name:"HR", role:"RH_MANAGER" };
  assert.deepEqual(fileHistoryScope(actor), { tenantId, actorId:id, actorRole:"RH_MANAGER", accessPolicyVersion:FILE_ACCESS_POLICY_VERSION });
  assert.deepEqual(fileHistoryScope({...actor,role:"TENANT_ADMIN"}), { tenantId });
});
test("agent permissions are personal and do not include reports or administration", () => {
  assert.ok(hasPermission("AGENT", "DASHBOARD_VIEW"));
  assert.ok(hasPermission("AGENT", "EVALUATION_VIEW"));
  assert.equal(hasPermission("AGENT", "REPORT_VIEW"), false);
  assert.equal(hasPermission("AGENT", "USER_VIEW"), false);
  assert.equal(hasPermission("AGENT", "AGENT_MANAGE"), false);
  assert.equal(hasPermission("UNKNOWN" as never, "DASHBOARD_VIEW"), false);
  assert.equal(hasPermission("__proto__" as never, "DASHBOARD_VIEW"), false);
  assert.ok(hasPermission("RH_MANAGER", "FILES_VIEW"));
  assert.ok(hasPermission("RH_MANAGER", "ORG_DELETE"));
  assert.equal(hasPermission("RH_MANAGER", "BACKUP_MANAGE"), false);
  assert.equal(hasPermission("RH_MANAGER", "COMMUNICATION_SUPERVISE"), false);
  assert.equal(hasPermission("SERVICE_MANAGER", "PAYROLL_VIEW"), false);
  assert.ok(hasPermission("AGENT", "TRAINING_VIEW"));
  assert.equal(hasPermission("AGENT", "RECRUITMENT_VIEW"), false);
});

import { activeAgentAccountFilter } from "../src/modules/agents/agent-account-scope.js";

test("roadmap KPI downloads follow the authenticated user's scope", () => {
  const agentId = new Types.ObjectId();
  const directionId = new Types.ObjectId();
  const serviceId = new Types.ObjectId();
  const actor: RoadmapActor = { userId: id, fullName: "Agent", role: "AGENT", agentId, directionId, serviceId };
  const own = { agentId, directionId, serviceId } as RoadmapDocument;
  const colleague = { ...own, agentId: new Types.ObjectId() } as RoadmapDocument;
  const otherDepartment = { ...colleague, directionId: new Types.ObjectId(), serviceId: new Types.ObjectId() } as RoadmapDocument;

  assert.equal(canDownloadRoadmapKpiFile(actor, own), true);
  assert.equal(canDownloadRoadmapKpiFile(actor, colleague), false);
  for (const role of ["DIRECTION", "SERVICE_MANAGER"] as const) {
    assert.equal(canDownloadRoadmapKpiFile({ ...actor, role }, colleague), true);
    assert.equal(canDownloadRoadmapKpiFile({ ...actor, role }, otherDepartment), false);
  }
  for (const role of ["RH_MANAGER", "TENANT_ADMIN"] as const) {
    assert.equal(canDownloadRoadmapKpiFile({ ...actor, role }, otherDepartment), true);
  }
});
test("agent identity comes from an explicit tenant-bound link, never email", () => {
  const agentId = new Types.ObjectId();
  assert.deepEqual(activeAgentAccountFilter(tenantId, {_id:id, agentId}), {tenantId, employmentStatus:"ACTIVE", _id:agentId});
  const accountWithEmail = {_id:id, email:"unverified@example.test"};
  assert.deepEqual(activeAgentAccountFilter(tenantId, accountWithEmail), {tenantId, employmentStatus:"ACTIVE", userId:id});
});
