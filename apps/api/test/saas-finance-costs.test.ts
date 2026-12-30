import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose, { Types } from "mongoose";
import { strFromU8, unzipSync } from "fflate";
import { costAnalysis, costEdit, costInput, costListQuery, costVoid, emptyCostRows, getOperatingCostRows, listOperatingCosts, SaasOperatingCostModel, type CostRows } from "../src/modules/saas/saas-finance-costs.js";
import { aggregateFinance, financeLedgerSchema, getFinanceLedger } from "../src/modules/saas/saas-finance.js";
import { TenantModel } from "../src/modules/tenants/tenant.model.js";
import { SaasBillingModel, SaasEventModel, SaasPlanModel } from "../src/modules/saas/saas.models.js";
import { costReportTables, financeReportTables, financeWorkbook, ledgerReportTables, reportWorkbook } from "../../web/src/features/saas/saas-finance-export.js";

const now = new Date("2026-12-30T12:00:00Z");
const id = new Types.ObjectId("a".repeat(24));
const ownerId = "b".repeat(24);
const draft = { label: "Hébergement fictif", category: "HOSTING", amountHtGnf: 50000, spentAt: "2024-01-10", planId: null, reference: "TEST" };
const costs: CostRows = { months: [{ _id: 1, amountHtGnf: 100000, count: 2 }], offers: [{ _id: String(id), name: "Essentiel", amountHtGnf: 60000, count: 1 }, { _id: null, name: null, amountHtGnf: 40000, count: 1 }], categories: [{ _id: "HOSTING", amountHtGnf: 100000, count: 2 }] };
const income = { count: 1, amountGnf: 236000, htGnf: 200000, vatGnf: 36000, unallocatedGnf: 0, unallocatedCount: 0 };

test("charges accept only whole GNF, real dates and strict allocation; cancellation has revision and reason", () => {
  assert.equal(costInput.parse(draft).spentAt.toISOString(), "2024-01-10T00:00:00.000Z");
  for (const candidate of [{ ...draft, amountHtGnf: -1 }, { ...draft, amountHtGnf: 1.5 }, { ...draft, spentAt: "2024-02-30" }, { ...draft, spentAt: "9999-01-01" }, { ...draft, planId: "other" }, { ...draft, tenantId: "forged" }, { ...draft, status: "VOID" }]) assert.equal(costInput.safeParse(candidate).success, false);
  assert.equal(costEdit.safeParse({ ...draft, revision: 0 }).success, true);
  assert.equal(costVoid.safeParse({ revision: 0, reason: "" }).success, false);
  assert.equal(costListQuery.safeParse({ year: 2026, page: 10001 }).success, false);
});

test("operating analysis separates shared cost, recorded direct cost and unverifiable legacy revenue", () => {
  const analysis = costAnalysis([{ month: 1, htGnf: 200000, unallocatedCount: 0 }], [{ id: String(id), name: "Essentiel", htGnf: 200000, unallocatedCount: 0 }, { id: "other", name: "Autre offre", htGnf: 0, unallocatedCount: 1 }], costs);
  assert.equal(analysis.totalCostHtGnf, 100000); assert.equal(analysis.directCostHtGnf, 60000); assert.equal(analysis.sharedCostHtGnf, 40000);
  assert.equal(analysis.balanceHtGnf, 100000); assert.equal(analysis.offers[0]?.contributionGnf, 140000);
  assert.equal(analysis.offers[0]?.contributionRatePct, 70);
  assert.equal(analysis.offers[1]?.contributionGnf, null); assert.equal(analysis.offers[1]?.unallocatedCount, 1);
  assert.equal(costAnalysis([{ month: 1, htGnf: 200000, unallocatedCount: 0 }], [], emptyCostRows()).balanceHtGnf, null);
  const expenseOnly = costAnalysis([{ month: 1, htGnf: 0, unallocatedCount: 0 }], [], costs);
  assert.equal(expenseOnly.offers[0]?.contributionGnf, -60000);
});

test("expense reads aggregate only recorded expenses; exports reject excess rows and preserve a single snapshot", async t => {
  const pipelines: any[][] = [];
  let result: unknown = costs;
  t.mock.method(SaasOperatingCostModel, "aggregate", (pipeline: any[]) => { pipelines.push(pipeline); return { exec: async () => [result] }; });
  await getOperatingCostRows(2026, now);
  assert.equal(pipelines[0]![0].$match.status, "RECORDED");
  result = { total: [{ count: 1001 }], items: [] };
  await assert.rejects(listOperatingCosts(costListQuery.parse({ year: 2026, q: "[a]" }), now, true), { code: "SAAS_FINANCE_EXPORT_LIMIT" });
  assert.equal(pipelines[1]![0].$match.$or[0].label.$regex, "\\[a\\]");
  assert.equal(pipelines[1]![2].$facet.items[1].$limit, 1000);
});

test("ledger restricts the paid period and mode, searches tenant names literally, and caps export", async t => {
  t.mock.method(TenantModel, "distinct", () => ({ exec: async () => [id] }));
  let pipeline: any[] = [];
  let total = 0;
  t.mock.method(SaasBillingModel, "aggregate", (p: any[]) => { pipeline = p; return { exec: async () => [{ items: [], total: [{ count: total }] }] }; });
  const input = financeLedgerSchema.parse({ year: 2026, month: 12, method: "MOBILE_MONEY", q: "A+B" });
  await getFinanceLedger({ ...input, year: 2026 }, now);
  assert.equal(pipeline[0].$match.paymentMethod, "MOBILE_MONEY");
  assert.equal(pipeline[0].$match.paidAt.$gte.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.ok(pipeline[0].$match.tenantId.$nin.some((x: Types.ObjectId) => String(x) === String(id)));
  assert.equal(pipeline[3].$match.$or.find((x: any) => x["tenant.name"])["tenant.name"].$regex, "A\\+B");
  total = 1001;
  await assert.rejects(getFinanceLedger({ ...input, year: 2026 }, now, true), { code: "SAAS_FINANCE_EXPORT_LIMIT" });
  await assert.rejects(getFinanceLedger({ ...input, year: 2026, scope: "open" }, now), { code: "SAAS_FINANCE_FILTER" });
});

test("expense updates and cancellation are transactional and traced, never delete a cost", async t => {
  // Mock persistence only: no DB connection or production credentials are used.
  const { createOperatingCost, editOperatingCost, voidOperatingCost } = await import("../src/modules/saas/saas-finance-costs.js");
  const session = {};
  t.mock.method(mongoose.connection, "transaction", async (work: (s: unknown) => Promise<unknown>) => work(session));
  const chain = (value: unknown) => ({ session: () => chain(value), lean: () => chain(value), select: () => chain(value), exec: async () => value });
  t.mock.method(SaasPlanModel, "findById", () => chain({ _id: id, name: "Essentiel" }));
  const audit: any[] = []; let row: any = null;
  t.mock.method(SaasEventModel, "create", async (rows: any[], options: any) => { assert.equal(options.session, session); audit.push(...rows); return rows; });
  t.mock.method(SaasOperatingCostModel, "create", async (rows: any[], options: any) => { assert.equal(options.session, session); row = { _id: new Types.ObjectId(), revision: 0, status: "RECORDED", ...rows[0] }; return [row]; });
  t.mock.method(SaasOperatingCostModel, "findOne", (filter: any) => chain(row?.revision === filter.revision && row?.status === filter.status ? { ...row } : null));
  t.mock.method(SaasOperatingCostModel, "findOneAndUpdate", (filter: any, update: any, options: any) => {
    assert.equal(options.session, session); if (row?.revision !== filter.revision || row?.status !== filter.status) return chain(null);
    Object.assign(row, update.$set); row.revision += update.$inc.revision; return chain(row);
  });
  const created = await createOperatingCost(costInput.parse({ ...draft, planId: String(id).toUpperCase() }), ownerId);
  assert.equal(created.planId, String(id));
  const edited = await editOperatingCost(created.id, costEdit.parse({ ...draft, amountHtGnf: 60000, revision: 0 }), ownerId);
  assert.equal(edited.revision, 1); assert.equal(edited.amountHtGnf, 60000);
  await assert.rejects(editOperatingCost(created.id, costEdit.parse({ ...draft, revision: 0 }), ownerId), { code: "SAAS_COST_CONFLICT" });
  const cancelled = await voidOperatingCost(created.id, costVoid.parse({ revision: 1, reason: "Rectification fictive" }), ownerId);
  assert.equal(cancelled.status, "VOID"); assert.equal(row.amountHtGnf, 60000); assert.equal(cancelled.revision, 2);
  assert.deepEqual(audit.map(r => r.action), ["FINANCE_COST_CREATED", "FINANCE_COST_UPDATED", "FINANCE_COST_VOIDED"]);
});

test("expanded native workbook and journals preserve numeric GNF and literal labels", () => {
  const summary = aggregateFinance(2026, now, { months: [{ _id: 1, ...income }], offers: [{ _id: String(id), name: "Essentiel", ...income }], methods: [{ _id: "MOBILE_MONEY", count: 1, amountGnf: 236000 }], discounts: [{ grossHtGnf: 204000, rebatesGnf: 4000, knownCount: 1, promotionalCount: 0 }] }, [], [], 0, costs);
  assert.equal(summary.operating?.balanceHtGnf, 100000);
  assert.ok(financeReportTables(summary).some(sheet => sheet.name === "Contribution par offre"));
  const archive = unzipSync(financeWorkbook(summary));
  assert.ok(strFromU8(archive["xl/workbook.xml"]!).includes("Charges mensuelles"));
  const ledger = ledgerReportTables([{ id: "i", tenantId: "t", reference: "RH-TEST", name: "=SUM(1,2)", planName: "Essentiel", status: "PAID", amountGnf: 236000, htGnf: 200000, vatGnf: 36000, createdAt: "2026-01-01", paidAt: "2026-01-02", paymentMethod: "BANK_TRANSFER" }]);
  const sheet = strFromU8(unzipSync(reportWorkbook(ledger))["xl/worksheets/sheet1.xml"]!);
  assert.ok(sheet.includes("<v>236000</v>")); assert.ok(sheet.includes("=SUM(1,2)")); assert.ok(!sheet.includes("<f>")); assert.ok(sheet.includes('autoFilter ref="A1:I2"'));
  const voidSheet = costReportTables([{ id: "i", label: "Test", category: "OTHER", amountHtGnf: 50000, spentAt: "2026-01-01", planId: null, planName: null, reference: "TEST", status: "VOID", revision: 1, voidReason: "Rectification" }]);
  assert.ok(voidSheet[0]?.rows[1]?.includes("Annulée - exclue"));
});
