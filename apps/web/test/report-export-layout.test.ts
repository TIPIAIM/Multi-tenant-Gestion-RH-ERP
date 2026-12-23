import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeReportText, normalizeReportParagraphs, reportColumnGroups, reportColumnWidths, safeReportBreaks, paginateReport } from "../src/pages/reports/report-export-layout.ts";

test("editorial text preserves reference codes, French typography and paragraph breaks", () => {
  assert.equal(normalizeReportText("  AOD/4RH-2026   98,5 % : validé "), "AOD/4RH-2026 98,5 % : validé");
  assert.deepEqual(normalizeReportParagraphs("Première ligne.\r\n\r\nDeuxième ligne."), ["Première ligne.", "", "Deuxième ligne."]);
});
test("wide tables retain every indicator and repeat only their identifying column", () => {
  assert.deepEqual(reportColumnGroups(5), [[0,1,2,3,4]]);
  assert.deepEqual(reportColumnGroups(7), [[0,1,2,3,4,5,6]]);
  assert.deepEqual(reportColumnGroups(11), [[0,1,2,3,4,5],[0,6,7,8,9,10]]);
  assert.deepEqual(reportColumnGroups(8), [[0,1,2,3,4],[0,5,6,7]]);
  for (const count of [1,3,5,6,7]) {
    assert.ok(Math.abs(reportColumnWidths(count).reduce((sum, width) => sum + width, 0)-100)<0.001);
  }
});
test("pagination avoids protected lines or intersecting card rows", () => {
  assert.deepEqual(safeReportBreaks([0,10,20,35,50,65,80], [{top:10,bottom:35},{top:20,bottom:50},{top:60,bottom:70}]), [0,10,50,80]);
  assert.deepEqual(safeReportBreaks([0,20,40], [{top:0,bottom:20},{top:20,bottom:40}]), [0,20,40]);
});
test("continued tables have an identical repeated heading and no missing content", () => {
  const pages = paginateReport(240,100,[0,40,80,120,160,200,240],[{top:10,bottom:220,header:{top:10,bottom:30}}]);
  assert.deepEqual(pages.map(page => [page.start,page.end]), [[0,80],[80,120],[120,160],[160,200],[200,240]]);
  assert.equal(pages[0].header,undefined);
  for (const page of pages.slice(1)) {
    assert.deepEqual(page.header,{top:10,bottom:30});
    assert.ok(page.end-page.start+26<=100);
  }
});
test("a very long paragraph falls back to a bounded cut and always advances", () => {
  assert.deepEqual(paginateReport(210,100,[]).map(page => [page.start,page.end]), [[0,100],[100,200],[200,210]]);
});
