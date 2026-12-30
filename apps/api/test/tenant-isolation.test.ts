import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";

// No database connection, Cloudinary request, or production credential is used.
Object.assign(process.env, {
  NODE_ENV: "development",
  WEB_URL: "http://localhost:5173",
  MONGODB_URI: "mongodb://127.0.0.1:27017/isolated_tenant_tests",
  JWT_ACCESS_SECRET: "isolated-tenant-test-access-secret-only",
  JWT_REFRESH_SECRET: "isolated-tenant-test-refresh-secret-only",
  JWT_ACCESS_EXPIRES_IN: "1h",
  JWT_REFRESH_EXPIRES_IN: "1h",
  AGENT_CONTRACT_ALERT_SCHEDULER: "false",
});
mongoose.set("bufferCommands", false);

const { app } = await import("../src/app.js");
const { TenantModel } = await import("../src/modules/tenants/tenant.model.js");
const { UserModel } = await import("../src/modules/users/user.model.js");
const { AuthSessionModel } = await import("../src/modules/auth/auth-session.model.js");
const { issueAuthTokens } = await import("../src/modules/auth/auth.tokens.js");
const { OrganizationUnitModel } = await import("../src/modules/organisation/organization.model.js");
const { AgentModel } = await import("../src/modules/agents/agent.model.js");
const { AgentDocumentFileModel } = await import("../src/modules/agent-documents/agent-document.model.js");
const { PieceTransferModel } = await import("../src/modules/piece-transfers/piece-transfer.model.js");
const { TenantSettingsModel } = await import("../src/modules/settings/settings.model.js");
const { buildDefaultTenantSettings } = await import("../src/modules/settings/settings.defaults.js");
const { PayrollModel } = await import("../src/modules/payroll/payroll.model.js");
const { BackupArchive } = await import("../src/modules/backups/backup.model.js");
const { FileExport } = await import("../src/modules/files/files.model.js");
const { TaskModel } = await import("../src/modules/tasks/task.models.js");
const { TaskNoticeModel } = await import("../src/modules/tasks/task-notifications.js");
const { AttendanceModel } = await import("../src/modules/attendance/attendance.models.js");
const { LeaveRequestModel } = await import("../src/modules/leaves/leave.model.js");
const { EvaluationModel } = await import("../src/modules/evaluations/evaluation.model.js");
const { ManagementReportModel } = await import("../src/modules/reports/report.model.js");
const { RoadmapModel } = await import("../src/modules/roadmaps/roadmap.model.js");
const { TrainingSessionModel } = await import("../src/modules/trainings/training.model.js");
const { RecruitmentApplicationModel } = await import("../src/modules/recruitment/recruitment.model.js");
const { TenantSettingsRevisionModel } = await import("../src/modules/settings/settings.model.js");
const { seal, unseal } = await import("../src/modules/backups/backup.crypto.js");
const { cloudOwned } = await import("../src/modules/files/files.rules.js");
const { SecurityAuditModel } = await import("../src/modules/audit/audit.model.js");
const EmploymentDocumentModel = mongoose.model("EmploymentDocument");

const id = (value: string) => new Types.ObjectId(value.repeat(24));
const tenant = (value: string, slug: string) => ({ _id: id(value), id: String(id(value)), slug, name: slug, legalName: slug, status: "ACTIVE", saasModuleAccess: { backups: true } });
const a = tenant("1", "company-a");
const b = tenant("2", "company-b");
const admin = { _id: id("3"), role: "TENANT_ADMIN" as const, tenantId: a._id, isActive: true, fullName: "Admin A" };
const otherAdmin = { _id: id("4"), role: "TENANT_ADMIN" as const, tenantId: b._id, isActive: true, fullName: "Admin B" };
const employee = { _id: id("5"), role: "AGENT" as const, tenantId: a._id, isActive: true, fullName: "Agent A" };
const direction = { _id: id("9"), role: "DIRECTION" as const, tenantId: a._id, isActive: true, fullName: "Direction A" };
const service = { _id: id("e"), role: "SERVICE_MANAGER" as const, tenantId: a._id, isActive: true, fullName: "Service A" };
const hr = { _id: id("f"), role: "RH_MANAGER" as const, tenantId: a._id, isActive: true, fullName: "RH A" };
const accounts = [admin, otherAdmin, employee, direction, service, hr];
const sessions = accounts.map((user, i) => ({ _id: id((6 + i).toString(16)), userId: user._id, tenantId: user.tenantId }));
const foreignId = String(id("a"));
const ownId = String(id("b"));

function query<T>(value: T, onPopulate?: (options: unknown) => void) {
  return {
    select: () => query(value, onPopulate),
    sort: () => query(value, onPopulate),
    skip: () => query(value, onPopulate),
    limit: () => query(value, onPopulate),
    session: () => query(value, onPopulate),
    lean: () => query(value, onPopulate),
    populate: (options: unknown) => { onPopulate?.(options); return query(value, onPopulate); },
    exec: async () => value,
    then: <R>(resolve: (result: T) => R) => Promise.resolve(value).then(resolve),
  };
}

test("two-tenant HTTP isolation: middleware, directory, cross-tenant IDs and files", async (t) => {
  let suspendA = false;
  const tenantQueries: Record<string, unknown>[] = [];
  t.mock.method(TenantModel, "findOne", (filter: Record<string, unknown>) => {
    tenantQueries.push(filter);
    const found = [a, b].find((item) => (String(filter._id) === item.id || filter.slug === item.slug) && !(suspendA && item === a));
    return query(found ?? null);
  });
  t.mock.method(AuthSessionModel, "exists", async (filter: Record<string, unknown>) => sessions.find((item) =>
    String(filter._id) === String(item._id) && String(filter.tenantId) === String(item.tenantId) && String(filter.userId) === String(item.userId)) ?? null);
  t.mock.method(UserModel, "findOne", (filter: Record<string, unknown>) => query(accounts.find((item) =>
    String(filter._id) === String(item._id) && String(filter.tenantId) === String(item.tenantId)) ?? null));
  const active = buildDefaultTenantSettings();
  active.featureFlags.payroll = true;
  active.featureFlags.documents = true;
  active.institution.hrManagerName = "Private HR Manager A";
  active.documents.footerText = "Private internal footer A";
  active.branding.appName = "Company A HR";
  t.mock.method(TenantSettingsModel, "findOne", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), a.id);
    return query({ active, activeVersion: 2 });
  });
  const publicSettingsWrite = t.mock.method(TenantSettingsModel, "findOneAndUpdate", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), a.id);
    return query({ active, activeVersion: 2 });
  });
  const units = [
    { _id: id("b"), id: ownId, tenantId: a._id, name: "Direction A", code: "A", type: "DIRECTION", status: "ACTIVE" },
    { _id: id("a"), id: foreignId, tenantId: b._id, name: "Direction B", code: "B", type: "DIRECTION", status: "ACTIVE" },
  ];
  const orgList = t.mock.method(OrganizationUnitModel, "find", (filter: Record<string, unknown>) => query(units.filter((u) => String(u.tenantId) === String(filter.tenantId))));
  const orgDetail = t.mock.method(OrganizationUnitModel, "findOne", (filter: Record<string, unknown>) => {
    if (String(filter.managerUserId) === String(direction._id)) return query({ _id: id("1"), type: "DIRECTION" });
    if (String(filter.managerUserId) === String(service._id)) return query({ _id: id("2"), type: "SERVICE", parentId: id("1") });
    return query(units.find((u) => u.id === String(filter._id) && String(u.tenantId) === String(filter.tenantId)) ?? null);
  });
  const agents = [
    { _id: id("c"), tenantId: a._id, fullName: "Personnel A", matricule: "A-01", employmentStatus: "ACTIVE" },
    { _id: id("d"), tenantId: b._id, fullName: "Personnel B", matricule: "B-01", employmentStatus: "ACTIVE" },
  ];
  const agentList = t.mock.method(AgentModel, "find", (filter: Record<string, unknown>) => query(agents.filter((v) => String(v.tenantId) === String(filter.tenantId)), (options) => {
    const o = options as { match?: { tenantId: unknown } };
    assert.equal(String(o.match?.tenantId), a.id);
  }));

  // Simulate the secret resource belonging to B, and verify each query scopes by A.
  const rejectForeign = (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), a.id, "resource lookup must be scoped to the authenticated company");
    assert.equal(String(filter._id), foreignId);
    return query(null);
  };
  const transfer = t.mock.method(PieceTransferModel, "findOne", rejectForeign);
  const document = t.mock.method(AgentDocumentFileModel, "findOne", rejectForeign);
  const payroll = t.mock.method(PayrollModel, "findOne", rejectForeign);
  const archive = t.mock.method(BackupArchive, "findOne", rejectForeign);
  const file = t.mock.method(FileExport, "findOne", rejectForeign);
  const task = t.mock.method(TaskModel, "findOne", rejectForeign);
  const attendance = t.mock.method(AttendanceModel, "findOne", rejectForeign);
  const leave = t.mock.method(LeaveRequestModel, "findOne", rejectForeign);
  const evaluation = t.mock.method(EvaluationModel, "findOne", rejectForeign);
  const report = t.mock.method(ManagementReportModel, "findOne", rejectForeign);
  const roadmap = t.mock.method(RoadmapModel, "findOne", rejectForeign);
  const training = t.mock.method(TrainingSessionModel, "findOne", rejectForeign);
  const recruitment = t.mock.method(RecruitmentApplicationModel, "findOne", rejectForeign);
  const revision = t.mock.method(TenantSettingsRevisionModel, "findOne", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), a.id);
    assert.equal(filter.version, 999);
    return query(null);
  });
  const agentDetail = t.mock.method(AgentModel, "findOne", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), a.id);
    if (String(filter.userId) === String(employee._id)) return query({ _id: id("c"), tenantId: a._id, directionId: id("3"), serviceId: id("4"), employmentStatus: "ACTIVE" });
    if (String(filter._id) === ownId) return query({ _id: id("b"), directionId: id("1"), serviceId: id("2"), tenantId: a._id });
    if (String(filter._id) === String(id("c"))) return query({ _id: id("c"), directionId: id("3"), serviceId: id("4"), tenantId: a._id });
    if (String(filter._id) === String(id("d"))) return query({ _id: id("d"), directionId: id("1"), serviceId: id("4"), tenantId: a._id });
    return query(null);
  });

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve())));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/api/v1`;
  const headersFor = (user: typeof accounts[number], selected = b.slug) => ({
    Authorization: `Bearer ${issueAuthTokens({ userId: String(user._id), tenantId: String(user.tenantId), sessionId: String(sessions[accounts.indexOf(user)]!._id), role: user.role }).accessToken}`,
    "x-tenant-slug": selected,
    Cookie: `fades_tenant_slug=${selected}`,
    Origin: "http://localhost:5173",
  });
  const headers = headersFor(admin);
  const auditList = t.mock.method(SecurityAuditModel, "find", (filter: Record<string, unknown>) => {
    assert.ok([a.id, b.id].includes(String(filter.tenantId)));
    return query([]);
  });
  const routes = ["/organisation", "/agents", "/tasks", "/attendance", "/admin-users", "/leaves/requests", "/roadmaps", "/evaluations", "/reports", "/settings", "/piece-transfers/recipients", "/payroll", "/trainings/dashboard", "/recruitment/dashboard", "/backups", "/files", "/admin-users/options/agents", "/admin-users/agent-options", "/workspace-notices"];

  // Every private route must reject anonymous access before tenant lookup.
  for (const route of routes) {
    const before = tenantQueries.length;
    const response = await fetch(`${base}${route}`, { headers: { "x-tenant-slug": b.slug } });
    assert.equal(response.status, 401, route);
    assert.equal(tenantQueries.length, before, `${route} resolved a tenant before authentication`);
    await response.text();
  }
  // Even when A is unavailable, the valid A session must never fall back to B.
  suspendA = true;
  for (const route of routes) {
    const before = tenantQueries.length;
    const response = await fetch(`${base}${route}`, { headers });
    assert.equal(response.status, 401, route);
    assert.equal((await response.json()).error.code, "AUTH_TENANT_NOT_FOUND", route);
    assert.equal(tenantQueries.length, before + 1, route);
    assert.equal(String(tenantQueries.at(-1)?._id), a.id, route);
  }
  suspendA = false;

  const loginAppearance = await fetch(`${base}/settings/public`, { headers: { "x-tenant-slug": a.slug } });
  assert.equal(loginAppearance.status, 200);
  const anonymousSettings = (await loginAppearance.json()).data;
  assert.equal(anonymousSettings.branding.appName, "Company A HR");
  assert.equal(anonymousSettings.institution.hrManagerName, "");
  assert.equal(anonymousSettings.featureFlags.payroll, false);
  assert.equal(anonymousSettings.documents.footerText, "");
  assert.equal(publicSettingsWrite.mock.callCount(), 0, "anonymous login appearance must not modify settings");

  const signedSettings = await fetch(`${base}/settings/public`, { headers });
  assert.equal(signedSettings.status, 200);
  const ownSettings = (await signedSettings.json()).data;
  assert.equal(ownSettings.institution.hrManagerName, "Private HR Manager A");
  assert.equal(ownSettings.featureFlags.payroll, true);
  assert.equal(ownSettings.documents.footerText, "Private internal footer A");
  assert.equal(publicSettingsWrite.mock.callCount(), 1);

  // A token carrying a user from A and a tenant from B does not match a session.
  const invalidTenantToken = issueAuthTokens({ userId: String(admin._id), tenantId: b.id, sessionId: String(sessions[0]!._id), role: "TENANT_ADMIN" }).accessToken;
  const invalidTenant = await fetch(`${base}/organisation`, { headers: { Authorization: `Bearer ${invalidTenantToken}` } });
  assert.equal(invalidTenant.status, 401);
  await invalidTenant.text();

  // The database role controls user-directory access, even if the token claims admin.
  const staleElevatedToken = issueAuthTokens({ userId: String(employee._id), tenantId: a.id, sessionId: String(sessions[2]!._id), role: "TENANT_ADMIN" }).accessToken;
  const staleRole = await fetch(`${base}/admin-users/options/agents`, { headers: { Authorization: `Bearer ${staleElevatedToken}` } });
  assert.equal(staleRole.status, 403);
  await staleRole.text();

  // Positive controls: each administrator sees their own company,
  // independent of the selected slug sent by the browser.
  const listA = await fetch(`${base}/organisation`, { headers });
  assert.equal(listA.status, 200);
  assert.equal(listA.headers.get("cache-control"), "no-store");
  assert.deepEqual((await listA.json()).data.units.map((u: { name: string }) => u.name), ["Direction A"]);
  const listB = await fetch(`${base}/organisation`, { headers: headersFor(otherAdmin, a.slug) });
  assert.equal(listB.status, 200);
  assert.deepEqual((await listB.json()).data.units.map((u: { name: string }) => u.name), ["Direction B"]);
  assert.equal(orgList.mock.callCount(), 2);

  for (const [account, own, foreign] of [[admin, a, b], [otherAdmin, b, a]] as const) {
    const response = await fetch(`${base}/audit?tenantId=${foreign.id}&module=payroll&outcome=DENIED`, { headers: headersFor(account, foreign.slug) });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const result = (await response.json()).data;
    assert.deepEqual(result.items, []);
    assert.ok(result.until);
    const filter = auditList.mock.calls.at(-1)?.arguments[0];
    assert.equal(String(filter?.tenantId), own.id);
    assert.equal(filter?.module, "payroll");
    assert.equal(filter?.outcome, "DENIED");
  }
  for (const account of [employee, hr, direction, service]) {
    const response = await fetch(`${base}/audit`, { headers: headersFor(account) });
    assert.equal(response.status, 403);
    await response.text();
  }
  const invalidPeriod = await fetch(`${base}/audit?since=2025-02-01T00:00:00.000Z&until=2025-01-01T00:00:00.000Z`, { headers });
  assert.equal(invalidPeriod.status, 400);
  await invalidPeriod.text();
  assert.equal(auditList.mock.callCount(), 2);

  // Attestations and certificates: the registry uses the session tenant and
  // a personal personnel link for users who are not allowed to issue documents.
  const employmentRows = [
    { _id: ownId, tenantId: a._id, agentId: id("c"), kind: "attestation-travail", title: "Attestation personnelle A" },
    { _id: String(id("e")), tenantId: a._id, agentId: id("d"), kind: "attestation-stage", title: "Attestation collègue A" },
    { _id: foreignId, tenantId: b._id, agentId: id("d"), kind: "attestation-travail", title: "Attestation confidentielle B" },
    { _id: String(id("f")), tenantId: a._id, agentId: id("c"), kind: "certificat-travail", title: "Certificat personnel A" },
  ];
  const matchEmployment = (filter: Record<string, unknown>) => {
    const kinds = (filter.kind as { $in: string[] }).$in;
    return employmentRows.filter(row => String(row.tenantId) === String(filter.tenantId)
      && (!Object.hasOwn(filter, "agentId") || String(row.agentId) === String(filter.agentId))
      && kinds.includes(row.kind));
  };
  const employmentList = t.mock.method(EmploymentDocumentModel, "find", (filter: Record<string, unknown>) => query(matchEmployment(filter)));
  t.mock.method(EmploymentDocumentModel, "countDocuments", (filter: Record<string, unknown>) => query(matchEmployment(filter).length));
  const employmentDetail = t.mock.method(EmploymentDocumentModel, "findOne", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), a.id);
    return query(employmentRows.find(row => String(row.tenantId) === String(filter.tenantId) && row._id === String(filter._id)) ?? null);
  });
  const employmentShare = t.mock.method(EmploymentDocumentModel, "findOneAndUpdate", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), a.id);
    assert.equal(String(filter._id), foreignId);
    assert.equal(filter.shareState, null);
    return query(null);
  });
  for (const [account, expected] of [
    [admin, ["Attestation personnelle A", "Attestation collègue A"]],
    [hr, ["Attestation personnelle A", "Attestation collègue A"]],
    [employee, ["Attestation personnelle A"]],
    [direction, []],
    [service, []],
    [otherAdmin, ["Attestation confidentielle B"]],
  ] as const) {
    const response = await fetch(`${base}/employment-documents?category=attestation&tenantId=${account === otherAdmin ? a.id : b.id}&agentId=${id("d")}`, { headers: headersFor(account) });
    assert.equal(response.status, 200, account.role);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual((await response.json()).data.items.map((item: { title: string }) => item.title), expected, account.role);
    assert.equal(String(employmentList.mock.calls.at(-1)?.arguments[0]?.tenantId), String(account.tenantId));
  }
  const certificate = await fetch(`${base}/employment-documents?category=certificat`, { headers: headersFor(employee) });
  assert.equal(certificate.status, 200);
  assert.deepEqual((await certificate.json()).data.items.map((item: { title: string }) => item.title), ["Certificat personnel A"]);
  for (const account of [employee, direction, service]) {
    for (const route of ["/employment-documents/preview", "/employment-documents", `/employment-documents/${foreignId}/share`]) {
      const denied = await fetch(`${base}${route}`, { method: "POST", headers: { ...headersFor(account), "Content-Type": "application/json" }, body: "{}" });
      assert.equal(denied.status, 403, `${account.role} ${route}`);
      await denied.text();
    }
  }
  assert.equal(employmentShare.mock.callCount(), 0);
  const foreignDownload = await fetch(`${base}/employment-documents/${foreignId}/file`, { headers });
  assert.equal(foreignDownload.status, 404);
  await foreignDownload.text();
  assert.equal(employmentDetail.mock.callCount(), 1);
  // Attestations and certificates must be separately revocable even on the shared API.
  Object.assign(a.saasModuleAccess, { attestations: false });
  const disabledAttestation = await fetch(base + "/employment-documents?category=attestation", { headers });
  assert.equal(disabledAttestation.status, 403);
  await disabledAttestation.text();
  const enabledCertificate = await fetch(base + "/employment-documents?category=certificat", { headers: headersFor(employee) });
  assert.equal(enabledCertificate.status, 200);
  await enabledCertificate.text();
  const disabledPreview = await fetch(base + "/employment-documents/preview", { method: "POST", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ agentId: String(id("c")), kind: "attestation-travail", director: "Direction A", notes: "" }) });
  assert.equal(disabledPreview.status, 403);
  await disabledPreview.text();
  Object.assign(a.saasModuleAccess, { attestations: true });
  // Attempt to share a document from another company: no storage or communication call.
  const foreignShare = await fetch(`${base}/employment-documents/${foreignId}/share`, { method: "POST", headers });
  assert.equal(foreignShare.status, 409);
  await foreignShare.text();
  assert.equal(employmentShare.mock.callCount(), 0); // category lookup rejects before any write

  for (const route of ["/admin-users/options/agents", "/admin-users/agent-options"]) {
    const response = await fetch(`${base}${route}`, { headers });
    assert.equal(response.status, 200, route);
    assert.deepEqual((await response.json()).data.items.map((u: { fullName: string }) => u.fullName), ["Personnel A"]);
    const denied = await fetch(`${base}${route}`, { headers: headersFor(employee) });
    assert.equal(denied.status, 403, route);
    await denied.text();
  }
  assert.equal(agentList.mock.callCount(), 2);

  for (const method of ["PATCH", "DELETE"]) {
    const response = await fetch(`${base}/organisation/${foreignId}`, { method, headers: { ...headers, "Content-Type": "application/json" }, ...(method === "PATCH" ? { body: JSON.stringify({ name: "Unauthorized edit", tenantId: b.id }) } : {}) });
    assert.equal(response.status, 404, method);
    await response.text();
  }
  assert.equal(orgDetail.mock.callCount(), 2);
  assert.ok(orgDetail.mock.calls.every((call) => String(call.arguments[0]?.tenantId) === a.id));

  for (const route of [
    `/admin-users/${String(otherAdmin._id)}`,
    `/piece-transfers/${foreignId}`, `/agents/${ownId}/documents/${foreignId}/download`,
    `/payroll/${foreignId}/pdf`, `/backups/${foreignId}/download`, `/files/exports/${foreignId}/${ownId}`,
    `/agents/${foreignId}`, `/tasks/${foreignId}`, `/attendance/${foreignId}`, `/leaves/requests/${foreignId}`,
    `/evaluations/${foreignId}`, `/reports/${foreignId}`, `/roadmaps/${foreignId}`, `/trainings/sessions/${foreignId}`,
    `/recruitment/applications/${foreignId}`, "/settings/history/999",
  ]) {
    const response = await fetch(`${base}${route}`, { headers });
    assert.equal(response.status, 404, route);
    await response.text();
  }
  for (const mock of [transfer, document, payroll, archive, file, task, attendance, leave, evaluation, report, roadmap, training, recruitment, revision]) assert.equal(mock.mock.callCount(), 1);
  assert.ok(agentDetail.mock.calls.some((call) => String(call.arguments[0]?._id) === foreignId));

  // Within a single company, management access must still follow the assigned unit.
  const priorDocs = document.mock.callCount();
  for (const [account, agentId] of [[direction, id("c")], [service, id("d")]] as const) {
    for (const suffix of ["", `/${foreignId}/view`, `/${foreignId}/download`]) {
      const denied = await fetch(`${base}/agents/${agentId}/documents${suffix}`, { headers: headersFor(account) });
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).error.code, "AGENT_SCOPE_FORBIDDEN");
    }
  }
  assert.equal(document.mock.callCount(), priorDocs);
  for (const account of [direction, service, hr]) {
    const allowed = await fetch(`${base}/agents/${ownId}/documents/${foreignId}/download`, { headers: headersFor(account) });
    assert.equal(allowed.status, 404); // scoped agent accepted; mock file does not exist
    await allowed.text();
  }
  assert.equal(document.mock.callCount(), priorDocs + 3);
  const hrDownload = await fetch(`${base}/files/exports/${foreignId}/${ownId}`, { headers: headersFor(hr) });
  assert.equal(hrDownload.status, 404);
  await hrDownload.text();
  const archiveFilter = file.mock.calls.at(-1)?.arguments[0] as Record<string, unknown>;
  assert.equal(String(archiveFilter.actorId), String(hr._id));
  assert.equal(archiveFilter.actorRole, "RH_MANAGER");
  assert.equal(archiveFilter.accessPolicyVersion, 2);
  for (const route of ["/files", "/backups", "/recruitment/dashboard", "/admin-users/options/agents", "/reports"]) {
    const denied = await fetch(`${base}${route}`, { headers: headersFor(employee) });
    assert.equal(denied.status, 403, route);
    await denied.text();
  }

  // The sidebar endpoint must use the authenticated tenant and an independent per-user read marker.
  const noticeModel = mongoose.model("WorkspaceNotice");
  const readModel = mongoose.model("WorkspaceNoticeRead");
  const reads = new Map<string, Date>();
  t.mock.method(readModel, "find", (filter: { tenantId: unknown; userId: unknown }) => {
    assert.equal(String(filter.tenantId), a.id);
    return query([...reads.entries()].filter(([key]) => key.startsWith(String(filter.userId) + ":"))
      .map(([key, seenThrough]) => ({ module: key.split(":")[1], seenThrough })));
  });
  const written = t.mock.method(readModel, "updateOne", async (filter: { tenantId: unknown; userId: unknown; module: string }, update: { $max: { seenThrough: Date } }) => {
    assert.equal(String(filter.tenantId), a.id);
    const key = String(filter.userId) + ":" + filter.module;
    const current = reads.get(key);
    if (!current || current < update.$max.seenThrough) reads.set(key, update.$max.seenThrough);
    return { acknowledged: true };
  });
  const firstEvent = new Date(Date.now() - 1000);
  let secondEvent: Date | undefined;
  const noticeAggregate = t.mock.method(noticeModel, "aggregate", async (pipeline: any[]) => {
    const match = pipeline[0].$match;
    assert.equal(String(match.tenantId), a.id);
    assert.ok(match.actorId.$ne);
    assert.ok(Array.isArray(match.$or));
    const module = match.$or.find((scope: any) => scope.module === "attestations");
    if (!module) return [];
    if (String(match.actorId.$ne) === String(employee._id)) assert.equal(String(module.recipientAgentId), String(id("c")));
    const times = [firstEvent, secondEvent].filter((date): date is Date => Boolean(date && date > module.createdAt.$gt && date <= module.createdAt.$lte));
    return times.length ? [{ _id: "attestations", unread: times.length, items: times.map((createdAt, index) => ({ _id: index, title: "Document RH délivré", createdAt })) }] : [];
  });
  const noticesFor = async (account: typeof accounts[number]) => {
    const response = await fetch(`${base}/workspace-notices`, { headers: headersFor(account) });
    assert.equal(response.status, 200);
    return (await response.json()).data;
  };
  const adminNotices = await noticesFor(admin);
  assert.equal(adminNotices.attestations.unread, 1);
  const personalNotices = await noticesFor(employee);
  assert.equal(personalNotices.attestations.unread, 1);
  assert.equal(personalNotices.users, undefined);
  assert.equal(personalNotices.tasks, undefined);
  const mark = (account: typeof accounts[number], module: string, through: string) => fetch(`${base}/workspace-notices/${module}/read`, {
    method: "PUT", headers: { ...headersFor(account), "Content-Type": "application/json" }, body: JSON.stringify({ through }),
  });
  assert.equal((await mark(admin, "attestations", adminNotices.attestations.snapshot)).status, 204);
  assert.equal((await noticesFor(admin)).attestations.unread, 0);
  assert.equal((await noticesFor(employee)).attestations.unread, 1);
  secondEvent = new Date(Date.now());
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal((await mark(admin, "attestations", adminNotices.attestations.snapshot)).status, 204);
  assert.equal((await noticesFor(admin)).attestations.unread, 1, "newer events must survive a stale read marker");
  assert.equal((await mark(employee, "users", new Date().toISOString())).status, 403);
  assert.equal((await mark(admin, "attestations", new Date(Date.now() + 60000).toISOString())).status, 400);
  assert.equal(written.mock.callCount(), 2);
  assert.ok(noticeAggregate.mock.callCount() >= 5);

  // The new notification query starts with personal notices and intersects
  // current task scope: a deleted or foreign task must never become visible.
  const visibleNotice = { _id: id("7"), taskId: id("b"), kind: "COMPLETED",
    title: "Own task", message: "Own notice", createdAt: new Date(0) };
  t.mock.method(TaskNoticeModel, "distinct", (field: string, filter: any) => {
    assert.equal(field, "taskId");
    assert.equal(String(filter.$and[0].tenantId), a.id);
    assert.equal(String(filter.$and[0].$or[0].recipientUserId), String(admin._id));
    assert.equal(filter.$and[1].readAt, null);
    return query([id("b"), id("a")]);
  });
  t.mock.method(TaskModel, "distinct", (field: string, filter: any) => {
    assert.equal(field, "_id");
    assert.equal(String(filter.tenantId), a.id);
    assert.deepEqual(filter.$and[1]._id.$in.map(String), [ownId, foreignId]);
    return query([id("b")]);
  });
  const checkNoticeScope = (filter: any) => {
    assert.equal(String(filter.$and[0].tenantId), a.id);
    assert.deepEqual(filter.$and[0].taskId.$in.map(String), [ownId]);
  };
  t.mock.method(TaskNoticeModel, "find", (filter: any) => { checkNoticeScope(filter); return query([visibleNotice]); });
  t.mock.method(TaskNoticeModel, "countDocuments", (filter: any) => { checkNoticeScope(filter); return query(1); });
  const population = await fetch(`${base}/tasks/notifications/popups`, { headers });
  assert.equal(population.status, 200);
  assert.equal((await population.json()).data.items[0].taskId, ownId);

  // Disable the directory, not tasks: a task selector still has a scoped, minimal reference.
  Object.assign(a.saasModuleAccess, { agents: false });
  const forbiddenDirectory = await fetch(base + "/agents", { headers });
  assert.equal(forbiddenDirectory.status, 403);
  await forbiddenDirectory.text();
  const referenceRow = { _id: id("c"), firstName: "Personnel", lastName: "A", matricule: "A-01", jobTitle: "Test",
    directionId: id("1"), serviceId: null, userId: null, employmentStatus: "ACTIVE", contractType: "PERMANENT",
    employmentStartDate: new Date(0), email: "private@example.test", documents: ["private"] };
  t.mock.method(AgentModel, "find", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), a.id);
    return query([referenceRow]);
  });
  t.mock.method(AgentModel, "countDocuments", (filter: Record<string, unknown>) => {
    assert.equal(String(filter.tenantId), a.id);
    return query(1);
  });
  const references = await fetch(base + "/references/tasks/agents", { headers });
  assert.equal(references.status, 200);
  const referenceItems = (await references.json()).data.items;
  assert.equal(referenceItems[0].fullName, "Personnel A");
  assert.equal(referenceItems[0].email, undefined);
  assert.equal(referenceItems[0].documents, undefined);
  Object.assign(a.saasModuleAccess, { tasks: false });
  assert.equal((await fetch(base + "/references/tasks/agents", { headers })).status, 403);
  Object.assign(a.saasModuleAccess, { agents: true, tasks: true });

  // Controlled loopback-only load: true application routes and JWT/session
  // middleware, mocked database, two companies, no external network or writes.
  const headersA = headersFor(admin, b.slug);
  const headersB = headersFor(otherAdmin, a.slug);
  for (const concurrent of [10, 25, 50, 100]) {
    const started = performance.now();
    const timings = await Promise.all(Array.from({ length: concurrent }, async (_, index) => {
      const begin = performance.now();
      const isA = index % 2 === 0;
      const resp = await fetch(`${base}/organisation`, { headers: isA ? headersA : headersB });
      assert.equal(resp.status, 200);
      assert.deepEqual((await resp.json()).data.units.map((unit: { name: string }) => unit.name), [isA ? "Direction A" : "Direction B"]);
      return performance.now() - begin;
    }));
    timings.sort((x, y) => x - y);
    const p95 = timings[Math.ceil(timings.length * 0.95) - 1]!;
    t.diagnostic(JSON.stringify({ scenario: "loopback-mock-db", concurrent, companies: 2,
      errors: 0, p95Ms: Math.round(p95), totalMs: Math.round(performance.now() - started) }));
  }
});

test("encrypted backup and Cloudinary storage identifiers are company-bound", async () => {
  const key = Buffer.alloc(32, 7); // deterministic test-only key
  const archive = await seal("company B confidential", b.id, key);
  assert.equal(await unseal(archive, b.id, key), "company B confidential");
  await assert.rejects(unseal(archive, a.id, key));
  const storage = { kind: "raw" as const, id: `rh-platform/tenants/${b.id}/private-document`, delivery: "private" as const, format: "pdf" };
  assert.equal(cloudOwned(storage, b.id, b.slug), true);
  assert.equal(cloudOwned(storage, a.id, a.slug), false);
});
