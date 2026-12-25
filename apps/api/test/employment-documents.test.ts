import assert from "node:assert/strict";
import { test } from "node:test";
import { assertEmploymentDocumentEligibility, renderPdf } from "../src/modules/employment-documents/employment-document.routes.js";

const start = new Date("2026-01-12T00:00:00Z");
const end = new Date("2026-06-12T00:00:00Z");
const issuedAt = new Date("2026-06-15T00:00:00Z");

test("attestations and certificates use the contract type and departure status", () => {
  const base = { contractType: "FIXED_TERM", employmentStatus: "ACTIVE", start, issuedAt, internship: false, certificate: false };
  assert.doesNotThrow(() => assertEmploymentDocumentEligibility(base));
  assert.throws(() => assertEmploymentDocumentEligibility({ ...base, end }));
  assert.throws(() => assertEmploymentDocumentEligibility({ ...base, internship: true }));
  assert.throws(() => assertEmploymentDocumentEligibility({ ...base, certificate: true, end }));
  assert.throws(() => assertEmploymentDocumentEligibility({ ...base, certificate: true, employmentStatus: "LEFT" }));
  assert.doesNotThrow(() => assertEmploymentDocumentEligibility({ ...base, certificate: true, end, employmentStatus: "LEFT" }));
});

test("a dummy internship certificate renders as a single landscape PDF", async () => {
  const dummyMark = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const pdf = await renderPdf({
    issuedAt, revision: 1, signature: dummyMark, logo: dummyMark,
    title: "Certificat de stage", company: "Société fictive", primaryColor: "#046242",
    agentName: "Camille Exemple", start, end, jobTitle: "Stagiaire", certificate: true, internship: true,
  }, { kind: "certificat-stage", agentId: "000000000000000000000001", director: "Direction Exemple", notes: "" }, false);
  const source = pdf.toString("latin1");
  assert.match(source, /^%PDF-/);
  assert.match(source, /\/Count 1\b/);
  assert.match(source, /\/MediaBox \[0 0 841\.89 595\.28\]/);
});
