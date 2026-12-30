import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregateFinance, financeLedgerSchema, financeQuerySchema } from "../src/modules/saas/saas-finance.js";
import { buildFinancePdf, financeReportTables, financeWorkbook } from "../../web/src/features/saas/saas-finance-export.js";
import { strFromU8, unzipSync } from "fflate";

const now = new Date("2026-12-29T18:00:00Z");
const known = { count: 1, amountGnf: 2747040, htGnf: 2328000, vatGnf: 419040, unallocatedGnf: 0, unallocatedCount: 0 };
const historic = { count: 1, amountGnf: 500000, htGnf: 0, vatGnf: 0, unallocatedGnf: 500000, unallocatedCount: 1 };
const finance = aggregateFinance(2026, now, { months: [{ _id: 1, ...known }, { _id: 12, ...historic }],
  offers: [{ _id: "a", name: "=1+2 & <Offre>", ...known }, { _id: "b", name: "Historique", ...historic }] },
  [{ _id: "PENDING", count: 3, amountGnf: 800000, agedCount: 2, agedAmountGnf: 600000 }],
  [{ _id: "a", name: "Essentiel", contracts: 2, knownContracts: 1, rawMonthlyHtGnf: 194000 }], 2);

test("financial summary reconciles known HT + VAT + unallocated to confirmed cash, excludes legacy from MRR", () => {
  assert.equal(finance.totals.amountGnf, 3247040);
  assert.equal(finance.totals.htGnf + finance.totals.vatGnf + finance.totals.unallocatedGnf, finance.totals.amountGnf);
  assert.equal(finance.totals.unallocatedCount, 1);
  assert.equal(finance.months.length, 12);
  assert.equal(finance.months[1]?.amountGnf, 0);
  assert.equal(finance.currentMonth?.amountGnf, 500000);
  assert.equal(finance.recurring.mrrHtGnf, 194000);
  assert.equal(finance.recurring.arrHtGnf, 2328000);
  assert.equal(finance.recurring.unallocatedContracts, 1);
  assert.equal(finance.open[0]?.agedAmountGnf, 600000);
  assert.equal(finance.open[1]?.amountGnf, 0);
  assert.equal(finance.renewalsDue, 2);
});

test("historical year has no current-month figure, invalid finance filters are rejected", () => {
  const empty = aggregateFinance(2025, now, { months: [], offers: [] }, [], [], 0);
  assert.equal(empty.currentMonth, null);
  assert.equal(empty.totals.amountGnf, 0);
  assert.equal(financeQuerySchema.safeParse({ year: "2026", tenantId: "arbitrary" }).success, false);
  assert.equal(financeLedgerSchema.safeParse({ page: "10001" }).success, false);
  assert.equal(financeLedgerSchema.safeParse({ scope: "unknown" }).success, false);
  assert.deepEqual(financeLedgerSchema.parse({ year: "2026" }), { year: 2026, scope: "paid", page: 1, q: "" });
});

test("actual Excel workbook has numeric amounts, four sheets and literal untrusted offer names", () => {
  assert.equal(financeReportTables(finance).length, 4);
  const archive = unzipSync(financeWorkbook(finance));
  const months = strFromU8(archive["xl/worksheets/sheet2.xml"]!);
  const offers = strFromU8(archive["xl/worksheets/sheet3.xml"]!);
  const workbook = strFromU8(archive["xl/workbook.xml"]!);
  assert.ok(workbook.includes("Offres - contrats actifs"));
  assert.ok(months.includes("<v>2747040</v>"));
  assert.ok(offers.includes("=1+2 &amp; &lt;Offre&gt;"));
  assert.ok(!offers.includes("<f>"));
});

test("financial PDF is generated as a paginated internal report", async () => {
  const doc = await buildFinancePdf(finance);
  assert.ok(doc.getNumberOfPages() >= 4);
  const bytes = Buffer.from(doc.output("arraybuffer"));
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(bytes.length > 3000);
});
