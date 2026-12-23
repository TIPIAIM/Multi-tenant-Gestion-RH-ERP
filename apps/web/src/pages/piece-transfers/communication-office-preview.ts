import { unzipSync } from "fflate";
import { allowedOfficePart, MAX_PREVIEW_XML, spreadsheetColumn } from "./communication-document-utils";

export type OfficeSection = { title: string; paragraphs?: string[]; rows?: { number: string; cells: string[] }[] };
export type OfficePreview = { sections: OfficeSection[]; limited: boolean };
const elements = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS("*", name));
const text = (node: Document | Element, name: string) => elements(node, name).map(el => el.textContent ?? "").join("");
const numberInName = (name: string) => Number(name.match(/(\d+)\.xml$/)?.[1] ?? 0);

/** Read local OOXML text only: no macros, external relationships, embedded HTML or network. */
export async function readOfficePreview(blob: Blob, kind: "docx" | "xlsx" | "pptx"): Promise<OfficePreview> {
  let budget = 0, limited = false;
  const skipped = new Set<string>();
  const archive = unzipSync(new Uint8Array(await blob.arrayBuffer()), { filter: entry => {
    if (!allowedOfficePart(kind, entry.name)) return false;
    if (entry.originalSize > MAX_PREVIEW_XML || budget + entry.originalSize > MAX_PREVIEW_XML) { limited = true; skipped.add(entry.name); return false; }
    budget += entry.originalSize;
    return true;
  } });
  const parse = (path: string): Document | undefined => {
    const bytes = archive[path];
    if (!bytes || bytes.length > MAX_PREVIEW_XML) return;
    const source = new TextDecoder().decode(bytes);
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error("Ce document contient des structures XML non prises en charge.");
    const xml = new DOMParser().parseFromString(source, "application/xml");
    if (xml.querySelector("parsererror")) throw new Error("Le document est illisible ou endommagé.");
    return xml;
  };
  const paragraphs = (xml: Document) => {
    const parts = elements(xml, "p");
    if (parts.length > 2000) limited = true;
    return parts.slice(0, 2000).map(p => text(p, "t")).filter(Boolean);
  };
  if (kind === "docx") {
    const xml = parse("word/document.xml");
    if (!xml) throw new Error("L'aperçu du document Word est indisponible ou trop volumineux.");
    return { sections: [{ title: "Document", paragraphs: paragraphs(xml) }], limited };
  }
  if (kind === "pptx") {
    const names = Object.keys(archive).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => numberInName(a) - numberInName(b));
    if (names.length > 60) limited = true;
    return { sections: names.slice(0, 60).map(name => ({ title: `Diapositive ${numberInName(name)}`, paragraphs: paragraphs(parse(name)!) })), limited };
  }
  const stringsXml = parse("xl/sharedStrings.xml");
  const shared = stringsXml ? elements(stringsXml, "si").map(si => text(si, "t")) : [];
  const workbook = parse("xl/workbook.xml");
  const relationships = parse("xl/_rels/workbook.xml.rels");
  const targets = new Map<string, string>();
  if (relationships) for (const rel of elements(relationships, "Relationship")) {
    const target = rel.getAttribute("Target") ?? "";
    const full = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    if (rel.getAttribute("TargetMode") !== "External" && /^xl\/worksheets\/sheet\d+\.xml$/.test(full)) targets.set(rel.getAttribute("Id") ?? "", full);
  }
  const listed = workbook ? elements(workbook, "sheet").map(sheet => ({ title: sheet.getAttribute("name") ?? "Feuille", path: targets.get(sheet.getAttribute("r:id") ?? "") })).filter(sheet => sheet.path) : [];
  const fallback = Object.keys(archive).filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).sort((a,b) => numberInName(a) - numberInName(b)).map(path => ({ title: `Feuille ${numberInName(path)}`, path }));
  const sheets = listed.length ? listed : fallback;
  if (sheets.length > 25) limited = true;
  const sections: OfficeSection[] = [];
  for (const sheet of sheets.slice(0, 25)) {
    if (!sheet.path || skipped.has(sheet.path)) { limited = true; continue; }
    const xml = parse(sheet.path);
    if (!xml) continue;
    const sourceRows = elements(xml, "row");
    if (sourceRows.length > 250) limited = true;
    const rows = sourceRows.slice(0, 250).map((row, i) => {
      const cells: string[] = [];
      for (const [index, cell] of elements(row, "c").entries()) {
        const column = spreadsheetColumn(cell.getAttribute("r") ?? "");
        const position = column < 0 ? index : column;
        if (position >= 60) { limited = true; continue; }
        const raw = text(cell, "v");
        const type = cell.getAttribute("t");
        const value = type === "s" ? shared[Number(raw)] ?? "" : type === "inlineStr" ? text(cell, "t") : type === "b" ? (raw === "1" ? "VRAI" : "FAUX") : raw;
        const clipped = value.slice(0, 4000);
        if (value.length > clipped.length) limited = true;
        cells[position] = clipped;
      }
      return { number: row.getAttribute("r") ?? String(i + 1), cells: Array.from(cells, cell => cell ?? "") };
    });
    sections.push({ title: sheet.title, rows });
  }
  return { sections, limited };
}
