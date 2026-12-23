import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedOfficePart, hasPdfSignature, previewKind, spreadsheetColumn } from "../src/pages/piece-transfers/communication-document-utils.ts";

test("previews allow only supported raster, audio, document or text MIME types", () => {
  assert.equal(previewKind("application/pdf", "file.pdf"), "pdf");
  assert.equal(previewKind("image/png", "photo.png"), "image");
  assert.equal(previewKind("text/plain; charset=utf-8", "note.txt"), "text");
  assert.equal(previewKind("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "note.docx"), "docx");
  assert.equal(previewKind("application/octet-stream", "table.xlsx"), "xlsx");
  assert.equal(previewKind("text/html", "file.pdf"), "unsupported");
  assert.equal(previewKind("image/svg+xml", "photo.png"), "unsupported");
  assert.equal(previewKind("application/msword", "old.doc"), "unsupported");
});

test("PDF preview verifies the actual header before embedding", () => {
  const bytes = (value: string) => new TextEncoder().encode(value);
  assert.equal(hasPdfSignature(bytes("%PDF-1.7\n")), true);
  assert.equal(hasPdfSignature(bytes("<html>%PDF-1.7</html>")), false);
  assert.equal(hasPdfSignature(bytes("random data")), false);
});

test("office preview reads only known XML parts, never macros or external paths", () => {
  assert.equal(allowedOfficePart("docx", "word/document.xml"), true);
  assert.equal(allowedOfficePart("docx", "word/vbaProject.bin"), false);
  assert.equal(allowedOfficePart("xlsx", "xl/worksheets/sheet12.xml"), true);
  assert.equal(allowedOfficePart("xlsx", "xl/externalLinks/externalLink1.xml"), false);
  assert.equal(allowedOfficePart("xlsx", "../xl/worksheets/sheet1.xml"), false);
  assert.equal(allowedOfficePart("pptx", "ppt/slides/slide3.xml"), true);
});

test("spreadsheet column indexing preserves sparse cell positions", () => {
  assert.equal(spreadsheetColumn("A1"), 0);
  assert.equal(spreadsheetColumn("Z20"), 25);
  assert.equal(spreadsheetColumn("AA99"), 26);
  assert.equal(spreadsheetColumn("BH2"), 59);
  assert.equal(spreadsheetColumn(""), -1);
});
