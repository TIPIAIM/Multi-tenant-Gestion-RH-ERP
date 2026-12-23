import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeEvaluationInline, normalizeEvaluationParagraphs, wrapEvaluationParagraphs, evaluationLinesThatFit, EVALUATION_DOCUMENT_LAYOUT } from "../src/pages/evaluations/evaluation-export-layout.ts";

test("evaluation export retains identifiers, links and French punctuation", () => {
  assert.equal(normalizeEvaluationInline("RH2026/4A   98,5 % : validé"), "RH2026/4A 98,5 % : validé");
  assert.equal(normalizeEvaluationInline("https://exemple.org/A4B"), "https://exemple.org/A4B");
  assert.deepEqual(normalizeEvaluationParagraphs("Première ligne.\r\n\r\nDeuxième."), ["Première ligne.", "", "Deuxième."]);
});
test("paragraph wrapping preserves blank lines and all text", () => {
  assert.deepEqual(wrapEvaluationParagraphs("A B\n\nC", line => line.split(" ")), ["A","B","","C"]);
  assert.deepEqual(wrapEvaluationParagraphs(" \n ", line => [line]), []);
});
test("page capacity reserves margin and padding, never returns a negative line count", () => {
  assert.equal(evaluationLinesThatFit(30,5,5),5);
  assert.equal(evaluationLinesThatFit(4,5,5),0);
  assert.equal(evaluationLinesThatFit(100,0),0);
  assert.ok(evaluationLinesThatFit(EVALUATION_DOCUMENT_LAYOUT.pageBottom-EVALUATION_DOCUMENT_LAYOUT.pageTop,5,12)>40);
});
