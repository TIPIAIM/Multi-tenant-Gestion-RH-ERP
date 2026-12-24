import type { Paragraph, Table, TableCell, TableRow } from 'docx';
const reportDateFormatter0=new Intl.DateTimeFormat("fr-FR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
import { useState } from "react";
import {
  Archive,
  BadgeCheck,
  Download,
  FilePenLine,
  FileText,
  LockKeyhole,
  LoaderCircle,
  Printer,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import type { ManagementReport } from "../../features/reports/report.types";
import "./report-page.css";
import "./reports-ui.css";
import { useReportDialog } from "./use-report-dialog";
import { normalizeReportText, normalizeReportParagraphs, reportColumnGroups, reportColumnWidths, safeReportBreaks, paginateReport, type ReportRange, type ReportTableRange } from "./report-export-layout";
type Props = {
  report: ManagementReport;
  isSubmitting: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onEdit: () => void;
  onRecompute: () => Promise<void>;
  onValidate: (comment?: string) => Promise<void>;
  onArchive: () => Promise<void>;
};

const reportTypeLabels = {
  MONTHLY: "Rapport mensuel",
  SEMIANNUAL: "Rapport semestriel",
  ANNUAL: "Rapport annuel",
} as const;
const statusLabels = {
  DRAFT: "Brouillon",
  READY: "Prêt pour validation",
  VALIDATED: "Validé",
  ARCHIVED: "Archivé",
} as const;
const riskLabels = {
  LOW: "Faible",
  MODERATE: "Modéré",
  HIGH: "Élevé",
  CRITICAL: "Critique",
} as const;
const governanceLabels = {
  MAITRISE: "Maîtrisée",
  SOUS_CONTROLE: "Sous contrôle",
  A_RENFORCER: "À renforcer",
  CRITIQUE: "Critique",
} as const;
const confidenceLabels = {
  LOW: "Limitée",
  MEDIUM: "Suffisante",
  HIGH: "Robuste",
} as const;
const leaveTypeLabels: Record<string, string> = {
  ANNUAL_LEAVE: "Congé annuel",
  SICK_LEAVE: "Congé maladie",
  MATERNITY_LEAVE: "Congé maternité",
  PATERNITY_LEAVE: "Congé paternité",
  SPECIAL_LEAVE: "Congé spécial",
  UNPAID_LEAVE: "Congé sans solde",
  TRAINING_LEAVE: "Congé de formation",
  OTHER: "Autre",
};

function formatDate(value?: string): string {
  if (!value) return "—";
  return reportDateFormatter0.format(new Date(value));
}
function formatNumber(value: number, digits = 1): string {
  return new Intl.NumberFormat("fr-FR", {
    maximumFractionDigits: digits,
  }).format(Number.isFinite(value) ? value : 0);
}
function formatHours(minutes: number): string {
  const total = Math.round(minutes || 0);
  const hours = Math.floor(total / 60);
  const remaining = total % 60;
  return hours
    ? `${hours} h${remaining ? ` ${remaining} min` : ""}`
    : `${remaining} min`;
}
function formatDelta(value: number): string {
  const normalized = Number.isFinite(value) ? value : 0;
  const sign = normalized > 0 ? "+" : "";
  return `${sign}${formatNumber(normalized)} pt`;
}

function deltaClass(value: number): string {
  if (value > 0) return "is-positive";
  if (value < 0) return "is-negative";
  return "is-neutral";
}
function scopeLabel(report: ManagementReport): string {
  if (report.scopeType === "INSTITUTION") return "Organisation";
  if (report.scopeType === "DIRECTION")
    return report.scopeSnapshot.directionName ?? "Direction";
  return `${report.scopeSnapshot.directionName ?? "Direction"} — ${
    report.scopeSnapshot.serviceName ?? "Service"
  }`;
}

function safeFileName(value: string): string {
  const normalized = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return normalized || "rapport-rh";
}

function decorateReportTables(root: HTMLElement): void {
  root.querySelectorAll<HTMLTableElement>(".report-table").forEach((table) => {
    table.style.width = "100%";
    table.style.maxWidth = "100%";
    table.style.minWidth = "0";
    table.style.tableLayout = "fixed";
    table.style.borderCollapse = "collapse";
    const columns = Math.max(0, ...Array.from(table.rows, row => row.cells.length));
    const group = document.createElement("colgroup");
    reportColumnWidths(columns).forEach(width => {
      const col = document.createElement("col");
      col.style.width = width + "%";
      group.appendChild(col);
    });
    table.querySelectorAll("colgroup").forEach(existing => existing.remove());
    table.insertBefore(group, table.caption?.nextSibling ?? table.firstChild);

    table.querySelectorAll<HTMLTableCellElement>("th, td").forEach((cell) => {
      cell.style.whiteSpace = "normal";
      cell.style.overflowWrap = "anywhere";
      cell.style.wordBreak = "normal";
      cell.style.textAlign = cell.cellIndex === 0 ? "left" : "right";
    });

    table
      .querySelectorAll<HTMLTableRowElement>("tbody tr")
      .forEach((row, index) => {
        row.style.backgroundColor = index % 2 === 0 ? "#ffffff" : "#f5f7f6";

        row.querySelectorAll<HTMLTableCellElement>("td, th[scope=row]").forEach((cell) => {
          cell.style.borderColor = "#d7dfdb";
          cell.style.borderWidth = "1px";
          cell.style.borderStyle = "solid";
        });

        const firstCell =
          row.querySelector<HTMLTableCellElement>(":is(td,th):first-child");

        if (firstCell) {
          firstCell.style.backgroundColor =
            index % 2 === 0 ? "#ffffff" : "#f5f7f6";
          firstCell.style.fontWeight = "700";
        }
      });
  });
}

function prepareExportClone(): HTMLElement | null {
  const source = document.querySelector<HTMLElement>(
    ".report-drawer .report-printable-document",
  );

  if (!source) {
    return null;
  }

  const clone = source.cloneNode(true) as HTMLElement;

  clone
    .querySelectorAll(
      ".report-screen-only",
    )
    .forEach((element) => element.remove());

  clone.classList.add("report-export-clone");

  // A4: retain the unit identifier and all indicators in balanced groups.
  clone.querySelectorAll<HTMLTableElement>(".report-table").forEach(table => {
    const columnCount = Math.max(0, ...Array.from(table.rows, row => row.cells.length));
    const groups = reportColumnGroups(columnCount);
    const wrapper = table.closest(".report-table-wrap");
    if (groups.length <= 1 || !wrapper) return;
    groups.forEach((group, index) => {
      const copy = wrapper.cloneNode(true) as HTMLElement;
      const part = copy.querySelector<HTMLTableElement>("table");
      if (!part) return;
      Array.from(part.rows).forEach(row => {
        Array.from(row.cells).forEach((cell, column) => {
          if (!group.includes(column)) cell.remove();
        });
      });
      const caption = part.createCaption();
      caption.textContent = "Indicateurs — " + (index + 1) + "/" + groups.length;
      copy.removeAttribute("tabindex");
      wrapper.before(copy);
    });
    wrapper.remove();
  });
  decorateReportTables(clone);

  clone
    .querySelectorAll<HTMLElement>(".report-table-wrap")
    .forEach((wrapper) => {
      wrapper.style.width = "100%";
      wrapper.style.maxWidth = "100%";
      wrapper.style.overflow = "visible";
    });

  return clone;
}

function exportDocumentCss(): string {
  return `
    @page {
      size: A4 portrait;
      margin: 13mm 12mm 14mm 12mm;
    }

    * {
      box-sizing: border-box;
    }

    html,
    body {
      width: 100%;
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #173841;
      font-family: Aptos, Calibri, Arial, Helvetica, sans-serif;
      font-size: 10pt;
      line-height: 1.5;
    }

    .report-printable-document,
    .report-export-clone {
      display: block;
      width: 100%;
      max-width: 100%;
      margin: 0;
      padding: 0;
      border: 0;
      background: #ffffff;
      box-shadow: none;
    }

    .report-official-letterhead,
    .report-document-footer,
    .report-screen-only {
      display: none !important;
    }

    .report-document-title {
      width: 100%;
      margin: 0 0 12pt;
      padding: 13pt;
      border: 1pt solid #bdd8c7;
      background: #eef8f2;
      page-break-inside: avoid;
    }

    .report-document-kicker {
      display: block;
      margin-bottom: 4pt;
      color: #046242;
      font-size: 7.5pt;
      font-weight: 700;
      letter-spacing: .05em;
    }

    .report-document-title h1 {
      margin: 4pt 0 5pt;
      color: #0b2536;
      font-size: 17pt;
      line-height: 1.16;
    }

    .report-document-title p {
      margin: 0;
      color: #536d74;
      font-size: 8.5pt;
      line-height: 1.5;
    }

    .report-index-badge {
      width: fit-content;
      margin-top: 8pt;
      padding: 6pt 10pt;
      border: 1pt solid #046242;
      background: #046242;
      color: #ffffff;
      font-size: 11pt;
      font-weight: 700;
    }

    .report-section {
      width: 100%;
      margin-top: 12pt;
    }

    .report-section-title {
      margin: 0 0 7pt;
      padding: 6pt 8pt;
      border-left: 4pt solid #e9b521;
      background: #f2f7f4;
      color: #0b2536;
      font-size: 9pt;
      font-weight: 700;
      line-height: 1.25;
      text-transform: uppercase;
      page-break-after: avoid;
    }

    .report-section p {
      margin: 0 0 7pt;
      color: #405e66;
      line-height: 1.58;
      text-align: justify;
      white-space: pre-line;
    }

    .report-meta-grid,
    .report-kpi-grid,
    .report-module-grid,
    .report-analysis-grid,
    .report-comparison-grid {
      display: grid;
      width: 100%;
      gap: 7pt;
    }

    .report-meta-grid,
    .report-module-grid,
    .report-analysis-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .report-kpi-grid,
    .report-comparison-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .report-meta-card,
    .report-kpi-card,
    .report-module-card,
    .report-analysis-card,
    .report-editorial-block,
    .report-comparison-grid article {
      min-width: 0;
      padding: 8pt;
      border: 1pt solid #c8ddd0;
      background: #ffffff;
      page-break-inside: avoid;
      break-inside: avoid;
    }

    .report-meta-card span,
    .report-kpi-card span,
    .report-module-card span,
    .report-comparison-grid span {
      display: block;
      margin-bottom: 3pt;
      color: #60777f;
      font-size: 7pt;
      font-weight: 700;
    }

    .report-meta-card strong,
    .report-kpi-card strong,
    .report-module-card strong,
    .report-comparison-grid strong {
      display: block;
      color: #173841;
      font-size: 9pt;
      line-height: 1.35;
    }

    .report-module-card small,
    .report-meta-card small,
    .report-kpi-card small {
      display: block;
      margin-top: 4pt;
      color: #60777f;
      font-size: 7pt;
      line-height: 1.4;
    }

    .report-executive-summary,
    .report-director-note,
    .report-warning-box,
    .report-editorial-block {
      padding: 9pt;
      border: 1pt solid #c8ddd0;
      background: #f8fbf9;
      white-space: pre-line;
      page-break-inside: avoid;
      break-inside: avoid;
    }

    .report-director-note {
      border-color: #dfc877;
      background: #fff9e9;
    }

    .report-editorial-block {
      margin-bottom: 7pt;
      background: #ffffff;
    }

    .report-editorial-block h4 {
      margin: 0 0 5pt;
      color: #046242;
      font-size: 9pt;
    }

    .report-editorial-block.is-confidential {
      border-color: #d8c06c;
      background: #fffaf0;
    }

    .report-table-wrap {
      width: 100% !important;
      max-width: 100% !important;
      overflow: visible !important;
    }

    .report-table {
      width: 100% !important;
      min-width: 0 !important;
      max-width: 100% !important;
      margin-top: 5pt;
      border-collapse: collapse;
      table-layout: fixed;
      font-size: 6.8pt;
    }

    .report-table thead {
      display: table-header-group;
    }

    .report-table tr {
      page-break-inside: avoid;
      break-inside: avoid;
    }

    .report-table th,
    .report-table td {
      padding: 4.5pt 3pt;
      border: 1pt solid #9fbea9;
      vertical-align: middle;
      white-space: normal !important;
      overflow-wrap: anywhere;
      word-break: normal;
    }

    .report-table th {
      background: #046242;
      color: #ffffff;
      font-weight: 700;
      line-height: 1.25;
      text-align: center;
    }

    .report-table td {
      color: #173841;
      line-height: 1.3;
      text-align: center;
    }

    .report-table td:first-child,
    .report-table th:first-child {
      text-align: left;
    }

    .report-table tbody tr:nth-child(odd) {
      background: #ffffff;
    }

    .report-table tbody tr:nth-child(even) {
      background: #eef7f1;
    }

    .report-table tbody tr:nth-child(even) td:first-child {
      background: #e5f2e9;
    }

    .report-list,
    .report-source-list {
      margin: 4pt 0 7pt;
      padding-left: 18pt;
    }

    .report-list li,
    .report-source-list li {
      margin: 2pt 0;
      line-height: 1.45;
    }

    .report-signatures {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12pt;
      width: 100%;
      margin-top: 22pt;
      page-break-inside: avoid;
    }

    .report-signature {
      min-height: 42pt;
      padding-top: 7pt;
      border-top: 1pt solid #173841;
    }

    .report-signature strong,
    .report-signature span {
      display: block;
    }

    .report-signature span {
      margin-top: 3pt;
      color: #60777f;
      font-size: 7pt;
    }

    h1,
    h2,
    h3,
    h4 {
      page-break-after: avoid;
    }
  `;
}


/* Editorial styles shared by printed and PDF exports. */
const editorialDocumentCss = `
  @page { size: A4 portrait; margin: 18mm 16mm 18mm; }
  :root:root .report-export-clone {
    display: block !important; background: white !important; color: #24343a;
    font-family: Georgia, "Times New Roman", serif; font-size: 11.5pt; font-variant-numeric: tabular-nums;
    line-height: 1.48; border: 0 !important; box-shadow: none !important;
  }
  :root:root .report-export-host { width: 720px !important; }
  :root:root .report-export-host .report-export-clone { width: 720px !important; max-width: 720px !important; padding: 0 !important; }
  :root:root .report-export-clone .report-document-title {
    display: block; padding: 0 0 12pt; margin: 0 0 12pt; border: 0;
    border-bottom: 2pt solid #195941; border-radius: 0; background: white;
    break-inside: avoid;
  }
  :root:root .report-export-clone .report-document-kicker { font-family: Arial,sans-serif; font-size: 8pt; letter-spacing: .06em; color:#195941; }
  :root:root .report-export-clone .report-document-title h1 { font-family: Georgia,serif; font-size: 22pt; font-weight: 700; color: #172f36; margin: 6pt 0; line-height: 1.18; }
  :root:root .report-export-clone .report-document-title p { font-size: 10pt; color: #475b60; }
  :root:root .report-export-clone .report-index-badge {
    display: inline-block; width: auto; height: auto; margin-top: 7pt; font: 700 10pt Arial,sans-serif;
    background: #eef3ef; color: #195941; border: 0; border-radius: 0; padding: 5pt 8pt;
  }
  :root:root .report-export-clone .report-index-badge::before { content: "Indice de performance : "; }
  :root:root .report-export-clone .report-section {
    display: block; margin: 17pt 0 0; break-inside: auto; page-break-inside: auto;
  }
  :root:root .report-export-clone .report-section-title {
    display: block; font: 700 13pt/1.3 Georgia,serif; color: #195941;
    background: white; border: 0; border-bottom: 1pt solid #cbd8d0;
    padding: 0 0 5pt; margin: 0 0 9pt; text-transform: none; letter-spacing: normal;
    break-after: avoid; page-break-after: avoid;
  }
  :root:root .report-export-clone :is(.report-section p,.report-executive-summary,.report-director-note,.report-list,.report-source-list) {
    font-size: 11pt; line-height: 1.55; color: #24343a; text-align: left;
    white-space: pre-line; margin-bottom: 7pt; overflow-wrap: anywhere; orphans: 3; widows: 3;
  }
  :root:root .report-export-clone :is(.report-meta-grid,.report-kpi-grid,.report-module-grid,.report-analysis-grid,.report-comparison-grid) {
    display: grid; gap: 7pt; margin-bottom: 9pt; break-inside: auto;
  }
  :root:root .report-export-clone :is(.report-meta-grid,.report-module-grid,.report-analysis-grid) { grid-template-columns: repeat(2,minmax(0,1fr)) !important; }
  :root:root .report-export-clone :is(.report-kpi-grid,.report-comparison-grid) { grid-template-columns: repeat(3,minmax(0,1fr)) !important; }
  :root:root .report-export-clone :is(.report-meta-card,.report-kpi-card,.report-module-card,.report-analysis-card,.report-comparison-grid article) {
    padding: 7pt 8pt; border: 1pt solid #d9e1dc; border-radius: 0; background: white;
    font-family: Arial,sans-serif; break-inside: avoid; page-break-inside: avoid;
  }
  :root:root .report-export-clone :is(.report-meta-card,.report-kpi-card,.report-module-card,.report-comparison-grid article) span { color: #536563; font-size: 9pt; }
  :root:root .report-export-clone :is(.report-meta-card,.report-kpi-card,.report-module-card,.report-comparison-grid article,.report-analysis-card) strong {
    display: block; font-size: 11pt; line-height: 1.4; color: #172f36;
  }
  :root:root .report-export-clone :is(.report-meta-card,.report-kpi-card,.report-module-card) small { font-size: 9pt; line-height: 1.4; color: #475b60; }
  :root:root .report-export-clone :is(.report-editorial-block,.report-executive-summary,.report-director-note,.report-warning-box) {
    padding: 4pt 0; border: 0; border-radius: 0; background: white;
    break-inside: auto; page-break-inside: auto;
  }
  :root:root .report-export-clone .report-editorial-block.is-confidential { border-left: 2pt solid #a88635; padding-left: 8pt; }
  :root:root .report-export-clone .report-editorial-block h4 { font: 700 11pt/1.4 Georgia,serif; color: #195941; margin: 4pt 0; break-after: avoid; }
  :root:root .report-export-clone .report-table-wrap { margin: 8pt 0 12pt; overflow: visible !important; min-width:0; max-width:100%; }
  :root:root .report-export-clone .report-table {
    width: 100% !important; min-width: 0 !important; table-layout: fixed !important;
    font-family: Arial,sans-serif; font-size: 9.5pt !important; border-collapse: collapse !important;
  }
  :root:root .report-export-clone .report-table :is(th,td) {
    font-size: 9.5pt !important; padding: 5.5pt 5pt !important; white-space:normal !important;
    overflow-wrap:anywhere !important; border: .5pt solid #d7dfdb !important; line-height: 1.35 !important;
  }
  :root:root .report-export-clone .report-table caption { text-align: left; font: 700 9pt/1.35 Arial,sans-serif; margin: 5pt 0; color: #475b60; break-after: avoid; }
  :root:root .report-export-clone .report-table thead th { color: #195941 !important; background: #e9f0eb !important; box-shadow: none !important; font-weight: 700; }
  :root:root .report-export-clone .report-table tbody th[scope=row] { color: #24343a !important; background: white !important; box-shadow: none !important; font-weight: 600; }
  :root:root .report-export-clone .report-table tbody tr:nth-child(even) th[scope=row] { background: #f5f7f6 !important; }
  :root:root .report-export-clone .report-table tbody td { color: #24343a; font-variant-numeric: tabular-nums; }
  :root:root .report-export-clone .report-table :is(th,td):first-child { text-align: left; }
  :root:root .report-export-clone .report-table :is(th,td):not(:first-child) { text-align: right; }
  :root:root .report-export-clone .report-table tbody tr:nth-child(even) { background: #f5f7f6 !important; }
  :root:root .report-export-clone .report-table tbody tr:nth-child(even) td:first-child { background: #f5f7f6 !important; }
  :root:root .report-export-clone .report-table thead { display: table-header-group; }
  :root:root .report-export-clone .report-table tr { break-inside: avoid; }
  :root:root .report-export-clone .report-signatures {
    display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12pt; margin-top: 28pt; break-inside: avoid;
  }
  :root:root .report-export-clone .report-signature { min-height: 64pt; padding-top: 6pt; border-top: .7pt solid #536563; }
  :root:root .report-export-clone .report-signature strong { font-size: 10pt; }
  :root:root .report-export-clone .report-signature span { font-size: 9pt; color: #536563; }
`;

function buildStandaloneHtml(report: ManagementReport): string | null {
  const clone = prepareExportClone();

  if (!clone) {
    return null;
  }

  const safeTitle = `${report.reference} - Rapport de gestion`;

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${safeTitle.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</title>
  <style>${exportDocumentCss()}
${editorialDocumentCss}</style>
</head>
<body>
  ${clone.outerHTML}
</body>
</html>`;
}

/* ------------------------------------------------------------------
   WORD (.docx)
   ------------------------------------------------------------------ */

function directChildText(element: Element, selector: string): string {
  return normalizeReportText(element.querySelector(selector)?.textContent);
}

function createDocxTextParagraph(
  docx: typeof import("docx"),
  text: string,
  options: {
    bold?: boolean;
    color?: string;
    size?: number;
    italic?: boolean;
    align?: (typeof import("docx").AlignmentType)[keyof typeof import("docx").AlignmentType];
    shading?: string;
    borderColor?: string;
    before?: number;
    after?: number;
    keepNext?: boolean;
    font?: string;
    heading?: import("docx").IParagraphOptions["heading"];
    line?: number;
  } = {},
) {
  const lines = normalizeReportParagraphs(text);

  return new docx.Paragraph({
    alignment: options.align,
    heading: options.heading,
    keepNext: options.keepNext,
    keepLines: options.keepNext,
    widowControl: true,
    spacing: {
      before: options.before ?? 0,
      after: options.after ?? 120,
      line: options.line ?? 300,
    },
    shading: options.shading
      ? {
          fill: options.shading,
        }
      : undefined,
    border: options.borderColor
      ? {
          left: {
            style: docx.BorderStyle.SINGLE,
            size: 18,
            color: options.borderColor,
            space: 6,
          },
        }
      : undefined,
    children: lines.map((line, index) => new docx.TextRun({
      text: line,
      break: index === 0 ? undefined : 1,
      bold: options.bold,
      italics: options.italic,
      color: options.color ?? "24343A",
      size: options.size ?? 22,
      font: options.font ?? "Aptos",
    })),
  });
}

function createDocxCell(
  docx: typeof import("docx"),
  element: Element | null,
  options: {
    widthPercent: number;
    fill?: string;
    header?: boolean;
  },
) {
  const paragraphs: Paragraph[] = [];

  if (element) {
    const isSignature = element.classList.contains("report-signature");
    const label = directChildText(element, isSignature ? ":scope > strong" : ":scope > span");
    const value = directChildText(element, isSignature ? ":scope > span" : ":scope > strong");

    const details = Array.from(
      element.querySelectorAll(":scope > small, :scope > p"),
    )
      .map((node) => normalizeReportText(node.textContent))
      .filter(Boolean);

    if (label) {
      paragraphs.push(
        createDocxTextParagraph(docx, label, {
          bold: true,
          color: options.header ? "FFFFFF" : "60777F",
          size: 18,
          after: 50,
        }),
      );
    }

    if (value) {
      paragraphs.push(
        createDocxTextParagraph(docx, value, {
          bold: true,
          color: options.header ? "FFFFFF" : "173841",
          size: 19,
          after: 55,
        }),
      );
    }

    for (const detail of details) {
      paragraphs.push(
        createDocxTextParagraph(docx, detail, {
          color: options.header ? "FFFFFF" : "60777F",
          size: 18,
          after: 45,
        }),
      );
    }

    if (isSignature) paragraphs.push(createDocxTextParagraph(docx, "", { size: 22, after: 660 }));

    const listItems = Array.from(
      element.querySelectorAll(":scope > ul > li, :scope > ol > li"),
    );

    for (const item of listItems) {
      const text = normalizeReportText(item.textContent);

      if (!text) continue;

      paragraphs.push(
        new docx.Paragraph({
          bullet: {
            level: 0,
          },
          spacing: {
            after: 45,
          },
          children: [
            new docx.TextRun({
              text,
              font: "Aptos",
              size: 18,
              color: "405E66",
            }),
          ],
        }),
      );
    }
  }

  if (!paragraphs.length) {
    paragraphs.push(
      new docx.Paragraph({
        children: [
          new docx.TextRun({
            text: "",
          }),
        ],
      }),
    );
  }

  return new docx.TableCell({
    width: {
      size: options.widthPercent,
      type: docx.WidthType.PERCENTAGE,
    },
    verticalAlign: docx.VerticalAlign.CENTER,
    shading: {
      fill: options.fill ?? "FFFFFF",
    },
    margins: {
      top: 90,
      right: 100,
      bottom: 90,
      left: 100,
    },
    children: paragraphs,
  });
}

function createDocxCardGrid(docx: typeof import("docx"), grid: Element, columns: number) {
  const cards = Array.from(grid.children);

  const rows: TableRow[] = [];

  for (let index = 0; index < cards.length; index += columns) {
    const rowCells: TableCell[] = [];

    for (let column = 0; column < columns; column += 1) {
      const card = cards[index + column] ?? null;

      rowCells.push(
        createDocxCell(docx, card, {
          widthPercent: 100 / columns,
          fill: Math.floor(index / columns) % 2 === 0 ? "FFFFFF" : "F3F8F5",
        }),
      );
    }

    rows.push(
      new docx.TableRow({
        cantSplit: true,
        children: rowCells,
      }),
    );
  }

  return new docx.Table({
    width: {
      size: 100,
      type: docx.WidthType.PERCENTAGE,
    },
    rows,
    borders: {
      top: {
        style: docx.BorderStyle.SINGLE,
        size: 5,
        color: "C8DDD0",
      },
      bottom: {
        style: docx.BorderStyle.SINGLE,
        size: 5,
        color: "C8DDD0",
      },
      left: {
        style: docx.BorderStyle.SINGLE,
        size: 5,
        color: "C8DDD0",
      },
      right: {
        style: docx.BorderStyle.SINGLE,
        size: 5,
        color: "C8DDD0",
      },
      insideHorizontal: {
        style: docx.BorderStyle.SINGLE,
        size: 4,
        color: "D8E5DD",
      },
      insideVertical: {
        style: docx.BorderStyle.SINGLE,
        size: 4,
        color: "D8E5DD",
      },
    },
  });
}

function createDocxDataTable(docx: typeof import("docx"), htmlTable: HTMLTableElement) {
  const htmlRows = Array.from(htmlTable.rows);

  const columnCount = Math.max(1, ...htmlRows.map((row) => row.cells.length));
  const widths = reportColumnWidths(columnCount);
  const columnWidth = (index: number) => widths[index] ?? 0;

  const rows = htmlRows.map((row, rowIndex) => {
    const headerRow =
      row.parentElement?.tagName === "THEAD" ||
      (rowIndex === 0 && htmlTable.tHead?.rows[0] === row);

    const cells = Array.from(row.cells).map((htmlCell, cellIndex) => {
      const text = normalizeReportText(htmlCell.textContent);

      const fill = headerRow ? "E9F0EB" : rowIndex % 2 === 0 ? "F5F7F6" : "FFFFFF";

      const firstColumnFill =
        !headerRow && cellIndex === 0
          ? rowIndex % 2 === 0
            ? "F5F7F6"
            : "FFFFFF"
          : fill;

      return new docx.TableCell({
        width: {
          size: columnWidth(cellIndex),
          type: docx.WidthType.PERCENTAGE,
        },
        verticalAlign: docx.VerticalAlign.CENTER,
        shading: {
          fill: firstColumnFill,
        },
        margins: {
          top: 105,
          right: 95,
          bottom: 105,
          left: 95,
        },
        children: [
          createDocxTextParagraph(docx, text, {
            bold: headerRow || cellIndex === 0,
            color: headerRow ? "195941" : "24343A",
            size: 20,
            line: 260,
            align:
              cellIndex === 0
                ? docx.AlignmentType.LEFT
                : docx.AlignmentType.RIGHT,
            after: 0,
          }),
        ],
      });
    });

    while (cells.length < columnCount) {
      cells.push(
        createDocxCell(docx, null, {
          widthPercent: columnWidth(cells.length),
        }),
      );
    }

    return new docx.TableRow({
      tableHeader: headerRow,
      cantSplit: true,
      children: cells,
    });
  });

  return new docx.Table({
    width: {
      size: 100,
      type: docx.WidthType.PERCENTAGE,
    },
    rows,
    layout: docx.TableLayoutType.FIXED,
    columnWidths: widths.map(width => Math.round(width * 10106 / 100)),
    borders: {
      top: {
        style: docx.BorderStyle.SINGLE,
        size: 6,
        color: "D7DFDB",
      },
      bottom: {
        style: docx.BorderStyle.SINGLE,
        size: 6,
        color: "D7DFDB",
      },
      left: {
        style: docx.BorderStyle.SINGLE,
        size: 6,
        color: "D7DFDB",
      },
      right: {
        style: docx.BorderStyle.SINGLE,
        size: 6,
        color: "D7DFDB",
      },
      insideHorizontal: {
        style: docx.BorderStyle.SINGLE,
        size: 5,
        color: "D7DFDB",
      },
      insideVertical: {
        style: docx.BorderStyle.SINGLE,
        size: 5,
        color: "D7DFDB",
      },
    },
  });
}

function buildDocxBlocks(docx: typeof import("docx"), root: HTMLElement) {
  const blocks: (Paragraph | Table)[] = [];

  const processElement = (element: Element): void => {
    if (element.classList.contains("report-document-title")) {
      const kicker = directChildText(element, ".report-document-kicker");

      const title = directChildText(element, "h1");

      const subtitle = directChildText(element, "p");

      const index = directChildText(element, ".report-index-badge");

      if (kicker) {
        blocks.push(
          createDocxTextParagraph(docx, kicker, {
            bold: true,
            color: "046242",
            size: 18,
            after: 70,
          }),
        );
      }

      if (title) {
        blocks.push(
          createDocxTextParagraph(docx, title, {
            bold: true,
            color: "0B2536",
            size: 42,
            font: "Georgia",
            heading: docx.HeadingLevel.TITLE,
            line: 260,
            after: 110,
            keepNext: true,
          }),
        );
      }

      if (subtitle) {
        blocks.push(
          createDocxTextParagraph(docx, subtitle, {
            color: "536D74",
            size: 21,
            after: 90,
          }),
        );
      }

      if (index) {
        blocks.push(
          createDocxTextParagraph(docx, `Indice de performance : ${index}`, {
            bold: true,
            color: "195941",
            size: 20,
            shading: "E9F0EB",
            after: 180,
          }),
        );
      }

      return;
    }

    if (element.classList.contains("report-section")) {
      const title = directChildText(element, ":scope > .report-section-title");

      if (title) {
        blocks.push(
          createDocxTextParagraph(docx, title, {
            bold: true,
            color: "195941",
            size: 26,
            font: "Georgia",
            heading: docx.HeadingLevel.HEADING_1,
            line: 280,
            borderColor: "195941",
            before: 220,
            after: 130,
            keepNext: true,
          }),
        );
      }

      Array.from(element.children).forEach((child) => {
        if (child.classList.contains("report-section-title")) {
          return;
        }

        processElement(child);
      });

      return;
    }

    if (element.classList.contains("report-meta-grid")) {
      blocks.push(createDocxCardGrid(docx, element, 2));

      return;
    }

    if (element.classList.contains("report-kpi-grid")) {
      blocks.push(createDocxCardGrid(docx, element, 3));

      return;
    }

    if (
      element.classList.contains("report-module-grid") ||
      element.classList.contains("report-analysis-grid")
    ) {
      blocks.push(createDocxCardGrid(docx, element, 2));

      return;
    }

    if (element.classList.contains("report-comparison-grid")) {
      blocks.push(createDocxCardGrid(docx, element, 3));

      return;
    }

    if (element.classList.contains("report-table-wrap")) {
      const table = element.querySelector<HTMLTableElement>(".report-table");

      if (table) {
        const caption = table.caption?.textContent?.trim();
        if (caption) blocks.push(createDocxTextParagraph(docx, caption, { bold: true, size: 19, color: "536563", before: 120, after: 90, keepNext: true }));
        blocks.push(createDocxDataTable(docx, table));
        blocks.push(createDocxTextParagraph(docx, "", { size: 6, after: 80 }));
      }

      return;
    }

    if (element.classList.contains("report-warning-box")) {
      Array.from(element.children).forEach(processElement);
      return;
    }

    if (
      element.classList.contains("report-executive-summary") ||
      element.classList.contains("report-director-note") ||
      element.classList.contains("report-editorial-block")
    ) {
      const heading = directChildText(element, ":scope > h4");

      if (heading) {
        blocks.push(
          createDocxTextParagraph(docx, heading, {
            bold: true,
            color: element.classList.contains("is-confidential")
              ? "86620F"
              : "046242",
            size: 22,
            font: "Georgia",
            heading: docx.HeadingLevel.HEADING_2,
            after: 60,
            keepNext: true,
          }),
        );
      }

      const paragraphs = Array.from(element.querySelectorAll(":scope > p"));

      if (paragraphs.length) {
        for (const paragraph of paragraphs) {
          const text = paragraph.textContent?.trim() ?? "";

          if (!text) continue;

          blocks.push(
            createDocxTextParagraph(docx, text, {
              color: "405E66",
              size: 22,
              font: "Georgia",
              shading: element.classList.contains("is-confidential")
                ? "FFFAF0"
                : element.classList.contains("report-director-note")
                  ? "FFF9E9"
                  : "F8FBF9",
              after: 100,
            }),
          );
        }
      } else {
        const text = element.textContent?.trim() ?? "";

        if (text) {
          blocks.push(
            createDocxTextParagraph(docx, text, {
              color: "405E66",
              size: 22,
              font: "Georgia",
              shading: "F8FBF9",
              after: 100,
            }),
          );
        }
      }

      return;
    }

    if (
      element.matches("ul.report-list, ul.report-source-list, ol.report-list")
    ) {
      const ordered = element.tagName === "OL";

      Array.from(element.querySelectorAll(":scope > li")).forEach(
        (item, index) => {
          const text = normalizeReportText(item.textContent);

          if (!text) return;

          blocks.push(
            new docx.Paragraph({
              bullet: ordered
                ? undefined
                : {
                    level: 0,
                  },
              spacing: {
                after: 60,
                line: 260,
              },
              children: [
                new docx.TextRun({
                  text: ordered ? `${index + 1}. ${text}` : text,
                  font: "Aptos",
                  size: 21,
                  color: "405E66",
                }),
              ],
            }),
          );
        },
      );

      return;
    }

    if (element.classList.contains("report-signatures")) {
      const signatures = Array.from(
        element.querySelectorAll(":scope > .report-signature"),
      );

      blocks.push(
        createDocxCardGrid(docx, element, Math.max(1, signatures.length)),
      );

      return;
    }

    if (element.matches("p.report-comparison-reference, p")) {
      const text = element.textContent?.trim() ?? "";

      if (text) {
        blocks.push(
          createDocxTextParagraph(docx, text, {
            color: "405E66",
            size: 21,
            after: 90,
          }),
        );
      }

      return;
    }

    Array.from(element.children).forEach(processElement);
  };

  Array.from(root.children).forEach(processElement);

  return blocks;
}

async function downloadWordReport(report: ManagementReport): Promise<void> {
  const clone = prepareExportClone();

  if (!clone) {
    throw new Error("Le contenu du rapport est introuvable.");
  }

  const docx = await import("docx");

  const blocks = buildDocxBlocks(docx, clone);

  const document = new docx.Document({
    creator: report.preparedByName || "RH",
    title: report.title,
    subject: report.reference,
    description: "Rapport de gestion ",
    styles: {
      default: {
        document: {
          run: {
            font: "Aptos",
            size: 22,
            color: "24343A",
          },
          paragraph: {
            spacing: {
              after: 120,
              line: 276,
            },
          },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            size: {
              width: 11906,
              height: 16838,
              orientation: docx.PageOrientation.PORTRAIT,
            },
            margin: {
              top: 1150,
              right: 900,
              bottom: 1150,
              left: 900,
              header: 460,
              footer: 460,
            },
          },
        },
        headers: { default: new docx.Header({ children: [
          createDocxTextParagraph(docx, report.reference, { size: 18, color: "536563", borderColor: "195941", after: 80 }),
        ] }) },
        footers: { default: new docx.Footer({ children: [new docx.Paragraph({
          alignment: docx.AlignmentType.RIGHT,
          children: [new docx.TextRun({ text: "Page ", size: 18, color: "536563" }), new docx.TextRun({ children: [docx.PageNumber.CURRENT], size: 18, color: "536563" }), new docx.TextRun({ text: " / ", size: 18, color: "536563" }), new docx.TextRun({ children: [docx.PageNumber.TOTAL_PAGES], size: 18, color: "536563" })],
        })] }) },
        children: blocks,
      },
    ],
  });

  const blob = await docx.Packer.toBlob(document);

  triggerBlobDownload(blob, `${safeFileName(report.reference)}.docx`);
}

/* ------------------------------------------------------------------
   PDF - rendu intégral avec découpage contrôlé des pages
   ------------------------------------------------------------------ */

function collectPdfGeometry(root: HTMLElement, pageHeight: number): { breakpoints: number[]; tables: ReportTableRange[] } {
  const origin = root.getBoundingClientRect().top;
  const points: number[] = [0];
  const protectedRanges: ReportRange[] = [];
  const tables: ReportTableRange[] = [];
  const rangeFor = (rect: DOMRect): ReportRange => ({
    top: Math.floor(rect.top - origin),
    bottom: Math.ceil(rect.bottom - origin),
  });
  const addRect = (rect: DOMRect, protect = false) => {
    const range = rangeFor(rect);
    if (range.bottom <= range.top) return;
    points.push(range.top, range.bottom);
    if (protect) protectedRanges.push(range);
  };

  root.querySelectorAll<HTMLElement>(".report-section,.report-table-wrap,.report-document-title,.report-meta-card,.report-kpi-card,.report-module-card,.report-analysis-card,.report-comparison-grid article,.report-signatures,.report-table tr").forEach(node => {
    const rect = node.getBoundingClientRect();
    const protect = !node.matches(".report-section,.report-table-wrap") && rect.height < pageHeight * 0.85;
    addRect(rect, protect);
  });

  // Keep section titles next to at least the first line of their content.
  root.querySelectorAll<HTMLElement>("h1,h2,h4,caption").forEach(node => {
    const rect = node.getBoundingClientRect();
    addRect(rect, true);
    protectedRanges.push({ top: Math.floor(rect.top-origin), bottom: Math.ceil(rect.bottom-origin)+24 });
  });

  root.querySelectorAll<HTMLTableElement>(".report-table").forEach(table => {
    if (!table.tHead) return;
    const header = rangeFor(table.tHead.getBoundingClientRect());
    const tableRange = rangeFor(table.getBoundingClientRect());
    const firstRow = table.tBodies[0]?.rows[0];
    const firstBottom = firstRow ? rangeFor(firstRow.getBoundingClientRect()).bottom : header.bottom;
    // A table heading never appears alone at the bottom of a page.
    if (firstBottom - header.top < pageHeight * 0.85) protectedRanges.push({top: header.top, bottom: firstBottom});
    tables.push({ ...tableRange, header });
  });

  // Capture actual text-line boundaries, including long written observations.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let textNode = walker.nextNode();
  while (textNode) {
    if (textNode.textContent?.trim()) {
      range.selectNodeContents(textNode);
      Array.from(range.getClientRects()).forEach(rect => addRect(rect, true));
    }
    textNode = walker.nextNode();
  }
  return { breakpoints: safeReportBreaks(points, protectedRanges), tables };
}

async function downloadPdfReport(report: ManagementReport): Promise<void> {
  const clone = prepareExportClone();

  if (!clone) {
    throw new Error("Le contenu du rapport est introuvable.");
  }

  const html2canvasModule = await import("html2canvas");

  const html2canvas = html2canvasModule.default;

  const { jsPDF } = await import("jspdf");

  const host = document.createElement("div");

  host.className = "report-export-host";

  host.setAttribute("aria-hidden", "true");

  const style = document.createElement("style");
  style.textContent = editorialDocumentCss;
  host.append(style, clone);
  document.body.appendChild(host);

  try {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    const exportWidthPx = 720;

    clone.style.width = `${exportWidthPx}px`;
    clone.style.maxWidth = `${exportWidthPx}px`;

    await document.fonts.ready;
    const contentHeight = Math.ceil(Math.max(clone.scrollHeight, clone.getBoundingClientRect().height));
    if (contentHeight <= 0) throw new Error("Le rapport ne contient aucune page.");

    const renderScale = 2;
    const capture = (start: number, height: number) => html2canvas(clone, {
      backgroundColor: "#ffffff",
      scale: renderScale,
      useCORS: true,
      logging: false,
      x: 0,
      y: start,
      width: exportWidthPx,
      height,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
    });
    // Render short reports just once; long reports are captured page by page,
    // avoiding the browser's very large canvas memory and dimension limits.
    const canvas = contentHeight * renderScale <= 16000
      ? await capture(0, contentHeight)
      : null;

    const pdf = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
      compress: true,
      putOnlyUsedFonts: true,
    });

    pdf.setProperties({
      title: report.title,
      subject: `${report.reference} — Rapport de gestion `,
      author: report.preparedByName,
      creator: "RH",
    });

    const marginLeftMm = 16;
    const marginTopMm = 21;
    const marginBottomMm = 19;
    const contentWidthMm = 210 - marginLeftMm * 2;

    const contentHeightMm = 297 - marginTopMm - marginBottomMm;

    const maxSliceHeightPx = Math.floor(exportWidthPx * contentHeightMm / contentWidthMm);
    const geometry = collectPdfGeometry(clone, maxSliceHeightPx);
    const slices = paginateReport(contentHeight, maxSliceHeightPx, geometry.breakpoints, geometry.tables);

    async function drawRange(context: CanvasRenderingContext2D, start: number, height: number, offset: number) {
      if (canvas) {
        context.drawImage(canvas, 0, start * renderScale, canvas.width, height * renderScale,
          0, offset * renderScale, canvas.width, height * renderScale);
      } else {
        const image = await capture(start, height);
        context.drawImage(image, 0, offset * renderScale);
      }
    }

    for (const [pageIndex, slice] of slices.entries()) {
      const bodyHeight = slice.end - slice.start;
      const headerHeight = slice.header ? slice.header.bottom - slice.header.top : 0;
      const offset = slice.header ? headerHeight + 6 : 0;
      const pageCanvas = document.createElement("canvas");
      pageCanvas.width = exportWidthPx * renderScale;
      pageCanvas.height = (offset + bodyHeight) * renderScale;
      const context = pageCanvas.getContext("2d");
      if (!context) throw new Error("Impossible de préparer une page PDF.");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      if (slice.header) await drawRange(context, slice.header.top, headerHeight, 0);
      await drawRange(context, slice.start, bodyHeight, offset);

      if (pageIndex > 0) pdf.addPage("a4", "portrait");
      pdf.addImage(
        pageCanvas.toDataURL("image/png"),
        "PNG",
        marginLeftMm,
        marginTopMm,
        contentWidthMm,
        (offset + bodyHeight) * contentWidthMm / exportWidthPx,
        undefined,
        "FAST",
      );
      pageCanvas.width = 0;
      pageCanvas.height = 0;
    }

    const pages = pdf.getNumberOfPages();
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9);
    const headerReference = pdf.splitTextToSize(report.reference, 178)[0] ?? report.reference;
    for (let page = 1; page <= pages; page++) {
      pdf.setPage(page);
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
      pdf.setTextColor(83, 101, 99);
      pdf.text(headerReference, 16, 12, { maxWidth: 178 });
      pdf.setDrawColor(195, 208, 199);
      pdf.line(16, 16, 194, 16);
      pdf.line(16, 281, 194, 281);
      pdf.text(`Page ${page} / ${pages}`, 194, 287, { align: "right" });
    }
    pdf.save(`${safeFileName(report.reference)}.pdf`);
  } finally {
    host.remove();
  }
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);

  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";

  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  window.setTimeout(() => URL.revokeObjectURL(url), 1_500);
}

async function printReport(report: ManagementReport): Promise<void> {
  const html = buildStandaloneHtml(report);

  if (!html) {
    throw new Error("Le contenu du rapport est introuvable.");
  }

  const popup = window.open("", "_blank", "width=1120,height=900");

  if (!popup) {
    throw new Error("La fenêtre d'impression a été bloquée par le navigateur.");
  }

  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.opener = null;

  window.setTimeout(() => {
    popup.focus();
    popup.print();
  }, 180);
}

export default function ReportDetailsDrawer({
  report,
  isSubmitting,
  errorMessage,
  onClose,
  onEdit,
  onRecompute,
  onValidate,
  onArchive,
}: Props) {
  const [validationOpen, setValidationOpen] = useState(false);
  const [validationComment, setValidationComment] = useState(
    report.validationComment ?? "",
  );
  const [exporting, setExporting] = useState<"PDF" | "WORD" | "PRINT" | null>(
    null,
  );
  const [exportError, setExportError] = useState<string | null>(null);

  useReportDialog(
    isSubmitting || Boolean(exporting),
    onClose,
    ".report-drawer",
  );
  useReportDialog(
    isSubmitting,
    () => setValidationOpen(false),
    ".report-validation-modal",
    validationOpen,
  );

  const {
    isOwner,
    canEdit,
    canRecompute,
    canValidate,
    canArchive,
    canDownload,
  } = report.permissions;

  async function runExport(kind: "PDF" | "WORD" | "PRINT"): Promise<void> {
    setExportError(null);
    setExporting(kind);

    try {
      if (kind === "PDF") {
        await downloadPdfReport(report);
      } else if (kind === "WORD") {
        await downloadWordReport(report);
      } else {
        await printReport(report);
      }
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : "L'export du rapport a échoué.",
      );
    } finally {
      setExporting(null);
    }
  }
  const w = report.snapshot.workforce;
  const t = report.snapshot.tasks;
  const a = report.snapshot.attendance;
  const l = report.snapshot.leaves;
  const r = report.snapshot.roadmaps;
  const e = report.snapshot.evaluations;

  return (
    <div className="report-drawer-layer">
      <button
        className="report-drawer-backdrop"
        type="button"
        disabled={isSubmitting || Boolean(exporting)}
        onClick={onClose}
        aria-label="Fermer"
      />
      <aside
        className="report-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-drawer-title"
      >
        <header className="report-drawer-header report-screen-only">
          <div>
            <p>RAPPORT DE PILOTAGE</p>
            <h3 id="report-drawer-title">{report.reference}</h3>
          </div>
          <button
            data-ui-action="compact"
            type="button"
            className="report-icon-button"
            autoFocus
            aria-label="Fermer les détails"
            disabled={isSubmitting || Boolean(exporting)}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        <div className="report-drawer-actions report-screen-only">
          {canDownload && (
            <>
              <button
                data-ui-action="compact"
                type="button"
                className="report-secondary-button"
                disabled={Boolean(exporting)}
                onClick={() => void runExport("PDF")}
                aria-label="Télécharger ce rapport en PDF"
              >
                {exporting === "PDF" ? (
                  <LoaderCircle size={17} className="is-spinning" />
                ) : (
                  <Download size={17} />
                )}
                PDF
              </button>

              <button
                data-ui-action="compact"
                type="button"
                className="report-secondary-button"
                disabled={Boolean(exporting)}
                onClick={() => void runExport("WORD")}
                aria-label="Télécharger un véritable document Microsoft Word (.docx)"
              >
                {exporting === "WORD" ? (
                  <LoaderCircle size={17} className="is-spinning" />
                ) : (
                  <FileText size={17} />
                )}
                Word
              </button>

              <button
                data-ui-action="compact"
                aria-label="Imprimer le rapport"
                type="button"
                className="report-secondary-button"
                disabled={Boolean(exporting)}
                onClick={() => void runExport("PRINT")}
              >
                {exporting === "PRINT" ? (
                  <LoaderCircle size={17} className="is-spinning" />
                ) : (
                  <Printer size={17} />
                )}
                Imprimer
              </button>
            </>
          )}
          {canEdit && (
            <button
              data-ui-action="compact"
              aria-label="Compléter le rapport"
              type="button"
              className="report-secondary-button"
              onClick={onEdit}
            >
              <FilePenLine size={17} /> Compléter
            </button>
          )}
          {canRecompute && (
            <button
              data-ui-action="compact"
              aria-label={report.status === "VALIDATED" ? "Réouvrir et recalculer" : "Recalculer le rapport"}
              type="button"
              className="report-secondary-button"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              onClick={() => void onRecompute()}
            >
              {isSubmitting ? (
                <LoaderCircle size={17} className="is-spinning" />
              ) : (
                <RefreshCw size={17} />
              )}{" "}
              {report.status === "VALIDATED"
                ? "Réouvrir et recalculer"
                : "Recalculer"}
            </button>
          )}
          {canValidate && report.status === "READY" && (
            <button
              data-ui-action="compact"
              aria-label="Valider le rapport"
              data-ui-tone="primary"
              type="button"
              className="report-primary-button"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              onClick={() => setValidationOpen(true)}
            >
              <BadgeCheck size={17} /> Valider
            </button>
          )}
          {canArchive && report.status === "VALIDATED" && (
            <button
              data-ui-action="compact"
              aria-label="Archiver le rapport"
              type="button"
              className="report-secondary-button"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
              onClick={() => void onArchive()}
            >
              <Archive size={17} /> Archiver
            </button>
          )}
        </div>
        <div className="report-drawer-body">
        {(errorMessage || exportError) && (
          <div className="report-error report-screen-only" role="alert">
            {errorMessage ?? exportError}
          </div>
        )}

        <div
          className={`report-access-banner report-screen-only ${
            isOwner ? "is-owner" : "is-readonly"
          }`}
        >
          {isOwner ? <FilePenLine size={18} /> : <LockKeyhole size={18} />}

          <div>
            <strong>
              {isOwner
                ? "Vous êtes le rédacteur de ce rapport"
                : canValidate
                  ? "Validation autorisée — contenu protégé"
                  : "Consultation du rapport — lecture seule"}
            </strong>

            <p>
              {isOwner
                ? report.status === "VALIDATED" || report.status === "ARCHIVED"
                  ? "Le rapport est figé après validation. Son contenu ne peut plus être modifié ni recalculé."
                  : "Vous seul pouvez compléter ou recalculer le contenu de ce rapport avant sa validation."
                : canValidate
                  ? "Vous pouvez examiner et valider le rapport, mais seul son rédacteur peut modifier ou recalculer son contenu."
                  : "Vous pouvez consulter et exporter ce document, sans pouvoir modifier le contenu rédigé par son auteur."}
            </p>
          </div>
        </div>

        <article className="report-printable-document">
          <section className="report-document-title">
            <div>
              <span className="report-document-kicker">
                RH · GOUVERNANCE · PERFORMANCE · DÉCISION
              </span>
              <h1>{report.title}</h1>
              <p>
                {reportTypeLabels[report.reportType]} · {scopeLabel(report)} ·
                Données arrêtées au {formatDate(report.calculationEndDate)}
              </p>
            </div>
            <div className="report-index-badge">
              {report.intelligence.performanceIndex}/100
            </div>
          </section>

          <div className="report-meta-grid">
            <article className="report-meta-card">
              <span>Référence</span>
              <strong>{report.reference}</strong>
            </article>
            <article className="report-meta-card">
              <span>Période</span>
              <strong>
                {formatDate(report.periodStartDate)} —{" "}
                {formatDate(report.periodEndDate)}
              </strong>
            </article>
            <article className="report-meta-card">
              <span>Statut</span>
              <strong>{statusLabels[report.status]}</strong>
            </article>
            <article className="report-meta-card">
              <span>Préparé par</span>
              <strong>{report.preparedByName}</strong>
            </article>
          </div>

          {(report.editorial.introduction ||
            report.editorial.highlights ||
            report.editorial.difficulties ||
            report.editorial.actionsTaken ||
            report.editorial.outlook ||
            report.editorial.confidentialNote) && (
            <section className="report-section report-editorial-section">
              <h2 className="report-section-title">
                Contribution du rédacteur
              </h2>

              <div className="report-editorial-stack">
                {report.editorial.introduction && (
                  <article className="report-editorial-block">
                    <h4>Introduction </h4>
                    <p>{report.editorial.introduction}</p>
                  </article>
                )}

                {report.editorial.highlights && (
                  <article className="report-editorial-block">
                    <h4>Faits marquants et réalisations</h4>
                    <p>{report.editorial.highlights}</p>
                  </article>
                )}

                {report.editorial.difficulties && (
                  <article className="report-editorial-block">
                    <h4>Difficultés et contraintes</h4>
                    <p>{report.editorial.difficulties}</p>
                  </article>
                )}

                {report.editorial.actionsTaken && (
                  <article className="report-editorial-block">
                    <h4>Mesures prises</h4>
                    <p>{report.editorial.actionsTaken}</p>
                  </article>
                )}

                {report.editorial.outlook && (
                  <article className="report-editorial-block">
                    <h4>Perspectives de la période suivante</h4>
                    <p>{report.editorial.outlook}</p>
                  </article>
                )}

                {report.editorial.confidentialNote && (
                  <article className="report-editorial-block is-confidential">
                    <h4>Note confidentielle interne</h4>
                    <p>{report.editorial.confidentialNote}</p>
                  </article>
                )}
              </div>
            </section>
          )}

          <section className="report-section">
            <h2 className="report-section-title">Synthèse exécutive</h2>
            <div className="report-executive-summary">
              {report.intelligence.executiveSummary}
            </div>
          </section>

          <div className="report-kpi-grid">
            <article className="report-kpi-card">
              <span>Indice global</span>
              <strong>{report.intelligence.performanceIndex}/100</strong>
            </article>
            <article className="report-kpi-card">
              <span>Exécution</span>
              <strong>{report.intelligence.executionIndex}/100</strong>
            </article>
            <article className="report-kpi-card">
              <span>Assiduité</span>
              <strong>{report.intelligence.attendanceIndex}/100</strong>
            </article>
            <article className="report-kpi-card">
              <span>Feuilles de route</span>
              <strong>{report.intelligence.roadmapIndex}/100</strong>
            </article>
            <article className="report-kpi-card">
              <span>Évaluations</span>
              <strong>{report.intelligence.evaluationIndex}/100</strong>
            </article>
            <article className="report-kpi-card">
              <span>Qualité données</span>
              <strong>{report.intelligence.dataQualityIndex}/100</strong>
            </article>
          </div>

          {report.snapshot.comparison && (
            <section className="report-section report-avoid-break">
              <h2 className="report-section-title">
                Évolution par rapport au rapport précédent
              </h2>
              <p className="report-comparison-reference">
                Référence de comparaison :{" "}
                <strong>{report.snapshot.comparison.previousReference}</strong>{" "}
                ·{" "}
                {formatDate(report.snapshot.comparison.previousPeriodStartDate)}{" "}
                — {formatDate(report.snapshot.comparison.previousPeriodEndDate)}
              </p>
              <div className="report-comparison-grid">
                <article>
                  <span>Indice global</span>
                  <strong
                    className={deltaClass(
                      report.snapshot.comparison.performanceIndexDelta,
                    )}
                  >
                    {formatDelta(
                      report.snapshot.comparison.performanceIndexDelta,
                    )}
                  </strong>
                </article>
                <article>
                  <span>Clôture des tâches</span>
                  <strong
                    className={deltaClass(
                      report.snapshot.comparison.taskCompletionRateDelta,
                    )}
                  >
                    {formatDelta(
                      report.snapshot.comparison.taskCompletionRateDelta,
                    )}
                  </strong>
                </article>
                <article>
                  <span>Présence</span>
                  <strong
                    className={deltaClass(
                      report.snapshot.comparison.attendancePresenceRateDelta,
                    )}
                  >
                    {formatDelta(
                      report.snapshot.comparison.attendancePresenceRateDelta,
                    )}
                  </strong>
                </article>
                <article>
                  <span>Couverture pointage</span>
                  <strong
                    className={deltaClass(
                      report.snapshot.comparison.attendanceCoverageRateDelta,
                    )}
                  >
                    {formatDelta(
                      report.snapshot.comparison.attendanceCoverageRateDelta,
                    )}
                  </strong>
                </article>
                <article>
                  <span>Feuille de route</span>
                  <strong
                    className={deltaClass(
                      report.snapshot.comparison.roadmapProgressDelta,
                    )}
                  >
                    {formatDelta(
                      report.snapshot.comparison.roadmapProgressDelta,
                    )}
                  </strong>
                </article>
                <article>
                  <span>Score évaluations</span>
                  <strong
                    className={deltaClass(
                      report.snapshot.comparison.evaluationScoreDelta,
                    )}
                  >
                    {formatDelta(
                      report.snapshot.comparison.evaluationScoreDelta,
                    )}
                  </strong>
                </article>
              </div>
            </section>
          )}

          {(report.snapshot.monthlyTrend ?? []).length > 0 && (
            <section className="report-section">
              <h2 className="report-section-title">
                Évolution mensuelle des indicateurs
              </h2>
              <div className="report-table-wrap" role="region" tabIndex={0} aria-label="Évolution mensuelle des indicateurs — tableau défilant">
                <table className="report-table report-trend-table">
                  <thead>
                    <tr>
                      <th scope="col">Période</th>
                      <th scope="col">Tâches créées</th>
                      <th scope="col">Tâches clôturées</th>
                      <th scope="col">Présence</th>
                      <th scope="col">Couverture</th>
                      <th scope="col">Congés approuvés</th>
                      <th scope="col">Retards</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(report.snapshot.monthlyTrend ?? []).map((item) => (
                      <tr key={item.periodKey}>
                        <th scope="row">{item.label}</th>
                        <td>{item.tasksCreated}</td>
                        <td>{item.tasksCompleted}</td>
                        <td>{item.attendancePresenceRate}%</td>
                        <td>{item.attendanceCoverageRate}%</td>
                        <td>{formatNumber(item.approvedLeaveDays)} j</td>
                        <td>{formatHours(item.lateMinutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="report-section report-avoid-break">
            <h2 className="report-section-title">Lecture décisionnelle</h2>
            <div className="report-module-grid">
              <article className="report-module-card">
                <span>Gouvernance</span>
                <strong>
                  {governanceLabels[report.intelligence.governanceLevel]}
                </strong>
                <small>Niveau de maîtrise du périmètre</small>
              </article>
              <article className="report-module-card">
                <span>Risque</span>
                <strong>{riskLabels[report.intelligence.riskLevel]}</strong>
                <small>Risque consolidé</small>
              </article>
              <article className="report-module-card">
                <span>Fiabilité</span>
                <strong>
                  {confidenceLabels[report.intelligence.dataConfidence]}
                </strong>
                <small>Confiance des données</small>
              </article>
              <article className="report-module-card">
                <span>Validation</span>
                <strong>{report.validatedByName ?? "En attente"}</strong>
                <small>
                  {report.validatedAt
                    ? formatDate(report.validatedAt)
                    : "Document non validé"}
                </small>
              </article>
            </div>
          </section>

          <section className="report-section">
            <h2 className="report-section-title">
              Note prête pour la Direction générale
            </h2>
            <div className="report-director-note">
              {report.intelligence.directorGeneralNote}
            </div>
          </section>

          <section className="report-section">
            <h2 className="report-section-title">
              1. Effectifs, organisation et conformité documentaire
            </h2>
            <div className="report-module-grid">
              <article className="report-module-card">
                <span>Agents actifs</span>
                <strong>
                  {w.agentsActive}/{w.agentsTotal}
                </strong>
                <small>
                  {w.newHires} arrivée(s) · {w.departures} départ(s)
                </small>
              </article>
              <article className="report-module-card">
                <span>Contrats</span>
                <strong>{w.permanentContracts} permanents</strong>
                <small>
                  {w.fixedTermContracts} durée déterminée · {w.otherContracts}{" "}
                  autres
                </small>
              </article>
              <article className="report-module-card">
                <span>Comptes</span>
                <strong>
                  {w.usersActive}/{w.usersTotal} actifs
                </strong>
                <small>{w.verifiedUsers} adresse(s) vérifiée(s)</small>
              </article>
              <article className="report-module-card">
                <span>Documents RH</span>
                <strong>{w.documentsActive} actifs</strong>
                <small>
                  {w.documentsExpired} expiré(s) · {w.documentsExpiringSoon} à
                  renouveler
                </small>
              </article>
            </div>
          </section>

          <section className="report-section">
            <h2 className="report-section-title">
              2. Tâches et exécution opérationnelle
            </h2>
            <div className="report-module-grid">
              <article className="report-module-card">
                <span>Tâches suivies</span>
                <strong>{t.total}</strong>
                <small>
                  {t.inProgress} en cours · {t.todo} à démarrer
                </small>
              </article>
              <article className="report-module-card">
                <span>Terminées</span>
                <strong>{t.completed}</strong>
                <small>Taux de clôture {t.completionRate} %</small>
              </article>
              <article className="report-module-card">
                <span>Retards / blocages</span>
                <strong>
                  {t.overdue} / {t.blocked}
                </strong>
                <small>À qualifier et arbitrer</small>
              </article>
              <article className="report-module-card">
                <span>Progression moyenne</span>
                <strong>{t.averageProgress} %</strong>
                <small>
                  {t.criticalPriority} critique(s) · {t.highPriority} haute(s)
                </small>
              </article>
            </div>
          </section>

          <section className="report-section">
            <h2 className="report-section-title">
              3. Pointage, présence et charge de travail
            </h2>
            <div className="report-module-grid">
              <article className="report-module-card">
                <span>Couverture pointage</span>
                <strong>{a.coverageRate} %</strong>
                <small>
                  {formatNumber(a.unrecordedDays)} journée(s)-agent non
                  tracée(s)
                </small>
              </article>
              <article className="report-module-card">
                <span>Taux de présence</span>
                <strong>{a.presenceRate} %</strong>
                <small>
                  {a.presentDays} présent(s) · {a.absentDays} absence(s)
                </small>
              </article>
              <article className="report-module-card">
                <span>Ponctualité</span>
                <strong>{a.punctualityRate} %</strong>
                <small>
                  {a.lateDays} retard(s) · {formatHours(a.lateMinutes)}
                </small>
              </article>
              <article className="report-module-card">
                <span>Charge enregistrée</span>
                <strong>{formatHours(a.overtimeMinutes)}</strong>
                <small>
                  Heures supplémentaires : signal, pas bonus automatique
                </small>
              </article>
            </div>
          </section>

          <section className="report-section">
            <h2 className="report-section-title">
              4. Congés et absences autorisées
            </h2>
            <div className="report-module-grid">
              <article className="report-module-card">
                <span>Demandes</span>
                <strong>{l.requestsTotal}</strong>
                <small>
                  {formatNumber(l.requestedDays)} jour(s) demandé(s)
                </small>
              </article>
              <article className="report-module-card">
                <span>Approuvés</span>
                <strong>{l.approvedRequests}</strong>
                <small>
                  {formatNumber(l.approvedDays)} jour(s) neutralisé(s)
                </small>
              </article>
              <article className="report-module-card">
                <span>En validation</span>
                <strong>
                  {l.submittedRequests + l.managerApprovedRequests}
                </strong>
                <small>{formatNumber(l.pendingDays)} jour(s)</small>
              </article>
              <article className="report-module-card">
                <span>Taux d’approbation</span>
                <strong>{l.approvalRate} %</strong>
                <small>
                  {l.rejectedRequests} refus · {l.cancelledRequests}{" "}
                  annulation(s)
                </small>
              </article>
            </div>
            {l.byType.length > 0 && (
              <div className="report-table-wrap" role="region" tabIndex={0} aria-label="Répartition des congés par type — tableau défilant">
                <table className="report-table">
                  <thead>
                    <tr>
                      <th scope="col">Type de congé</th>
                      <th scope="col">Demandes</th>
                      <th scope="col">Jours demandés</th>
                      <th scope="col">Approuvées</th>
                      <th scope="col">Jours approuvés</th>
                    </tr>
                  </thead>
                  <tbody>
                    {l.byType.map((item) => (
                      <tr key={item.leaveType}>
                        <th scope="row">
                          {leaveTypeLabels[item.leaveType] ?? item.leaveType}
                        </th>
                        <td>{item.requests}</td>
                        <td>{formatNumber(item.requestedDays)}</td>
                        <td>{item.approvedRequests}</td>
                        <td>{formatNumber(item.approvedDays)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="report-section">
            <h2 className="report-section-title">
              5. Feuilles de route et objectifs annuels
            </h2>
            <div className="report-module-grid">
              <article className="report-module-card">
                <span>Feuilles suivies</span>
                <strong>{r.total}</strong>
                <small>
                  {r.approved} approuvée(s) · {r.closed} clôturée(s)
                </small>
              </article>
              <article className="report-module-card">
                <span>Progression moyenne</span>
                <strong>{r.averageProgress} %</strong>
                <small>État actuel figé lors de la génération</small>
              </article>
              <article className="report-module-card">
                <span>Éléments réalisés</span>
                <strong>
                  {r.completedItemCount}/{r.itemCount}
                </strong>
                <small>Taux {r.completionRate} %</small>
              </article>
              <article className="report-module-card">
                <span>Reste à réaliser</span>
                <strong>{r.remainingItemCount}</strong>
                <small>{r.returned} feuille(s) retournée(s)</small>
              </article>
            </div>
          </section>

          <section className="report-section">
            <h2 className="report-section-title">
              6. Évaluations et décisions RH
            </h2>
            <div className="report-module-grid">
              <article className="report-module-card">
                <span>Évaluations</span>
                <strong>{e.total}</strong>
                <small>{e.hrValidated} validée(s) RH</small>
              </article>
              <article className="report-module-card">
                <span>Score moyen</span>
                <strong>{formatNumber(e.averageScore)}/100</strong>
                <small>
                  {e.excellent + e.veryGood} niveau(x) excellent ou très bon
                </small>
              </article>
              <article className="report-module-card">
                <span>Risques</span>
                <strong>{e.highRisk + e.criticalRisk}</strong>
                <small>{e.criticalRisk} critique(s)</small>
              </article>
              <article className="report-module-card">
                <span>Décisions</span>
                <strong>{e.promotionRecommended} promotion(s)</strong>
                <small>
                  {e.trainingPlans} formation(s) · {e.improvementPlans}{" "}
                  amélioration(s)
                </small>
              </article>
            </div>
          </section>

          {(report.snapshot.unitBreakdown ?? []).length > 0 && (
            <section className="report-section report-break-before">
              <h2 className="report-section-title">
                7. Analyse comparative par unité
              </h2>
              <div className="report-table-wrap" role="region" tabIndex={0} aria-label="Analyse comparative par unité — tableau défilant">
                <table className="report-table">
                  <thead>
                    <tr>
                      <th scope="col">Unité</th>
                      <th scope="col">Agents</th>
                      <th scope="col">Tâches</th>
                      <th scope="col">Clôture</th>
                      <th scope="col">Retards</th>
                      <th scope="col">Présence</th>
                      <th scope="col">Couverture</th>
                      <th scope="col">Congés</th>
                      <th scope="col">Roadmap</th>
                      <th scope="col">Évaluation</th>
                      <th scope="col">Alertes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(report.snapshot.unitBreakdown ?? []).map((item) => (
                      <tr key={item.unitId}>
                        <th scope="row">{item.unitName}</th>
                        <td>{item.agentsActive}</td>
                        <td>
                          {item.tasksCompleted}/{item.tasksTotal}
                        </td>
                        <td>{item.taskCompletionRate}%</td>
                        <td>{item.tasksOverdue}</td>
                        <td>{item.attendancePresenceRate}%</td>
                        <td>{item.attendanceCoverageRate}%</td>
                        <td>{formatNumber(item.approvedLeaveDays)} j</td>
                        <td>{item.roadmapAverageProgress}%</td>
                        <td>{formatNumber(item.evaluationAverageScore)}/100</td>
                        <td>{item.alertsCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="report-section">
            <h2 className="report-section-title">
              8. Acquis, alertes et plan d’action
            </h2>
            <div className="report-analysis-grid">
              <article className="report-analysis-card">
                <strong>Acquis de la période</strong>
                <ul className="report-list">
                  {report.intelligence.keyAchievements.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </article>
              <article className="report-analysis-card">
                <strong>Points de vigilance</strong>
                <ul className="report-list">
                  {report.intelligence.alerts.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </article>
              <article className="report-analysis-card">
                <strong>Recommandations</strong>
                <ul className="report-list">
                  {report.intelligence.recommendations.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </article>
              <article className="report-analysis-card">
                <strong>Priorités prochaine période</strong>
                <ul className="report-list">
                  {report.intelligence.nextPeriodPriorities.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </article>
            </div>
          </section>

          <section className="report-section report-avoid-break">
            <h2 className="report-section-title">
              <ShieldCheck size={15} /> Décisions attendues de la Direction
            </h2>
            <ol className="report-list">
              {report.intelligence.decisionsRequired.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ol>
            {report.validationComment && (
              <p>
                <strong>Observation de validation :</strong>{" "}
                {report.validationComment}
              </p>
            )}
          </section>

          {(report.snapshot.warnings ?? []).length > 0 && (
            <section className="report-section">
              <h2 className="report-section-title">Réserves méthodologiques</h2>
              <div className="report-warning-box">
                <ul className="report-list">
                  {(report.snapshot.warnings ?? []).map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </section>
          )}
          <section className="report-section">
            <h2 className="report-section-title">Sources consolidées</h2>
            <ul className="report-source-list">
              {(report.snapshot.sources ?? []).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </section>

          <div className="report-signatures" aria-label="Visa et signatures">
            <div className="report-signature">
              <strong>Rédacteur / Responsable du rapport</strong>
              <span>Nom, fonction, date et signature</span>
            </div>
            <div className="report-signature">
              <strong>Responsable RH / Direction</strong>
              <span>Visa, observations et signature</span>
            </div>
            <div className="report-signature">
              <strong>Direction générale</strong>
              <span>Décision, date, cachet et signature</span>
            </div>
          </div>
        </article>
        </div>

        {validationOpen && (
          <div className="report-validation-layer report-screen-only">
            <button
              type="button"
              className="report-validation-backdrop"
              aria-label="Fermer"
              disabled={isSubmitting}
              onClick={() => setValidationOpen(false)}
            />
            <section
              className="report-validation-modal"
              aria-labelledby="report-validation-title"
              role="dialog"
              aria-modal="true"
            >
              <header>
                <div>
                  <p>VALIDATION </p>
                  <h3 id="report-validation-title">
                    Valider le rapport {report.reference}
                  </h3>
                </div>
                <button
                  type="button"
                  className="report-icon-button"
                  aria-label="Fermer la validation"
                  disabled={isSubmitting}
                  onClick={() => setValidationOpen(false)}
                >
                  <X size={18} />
                </button>
              </header>
              <p>
                La validation fige cette version pour diffusion. Vérifiez le
                contenu avant de confirmer.
              </p>
              <label className="report-field">
                <span>Observation de validation — facultative</span>
                <textarea
                  rows={5}
                  value={validationComment}
                  disabled={isSubmitting}
                  onChange={(event) => setValidationComment(event.target.value)}
                  placeholder="Décision, réserves, instructions ou échéances arrêtées..."
                />
              </label>
              <footer>
                <button
                  type="button"
                  className="report-cancel-button"
                  onClick={() => setValidationOpen(false)}
                  disabled={isSubmitting}
                  aria-busy={isSubmitting}
                >
                  Annuler
                </button>
                <button
                  type="button"
                  className="report-primary-button"
                  disabled={isSubmitting}
                  aria-busy={isSubmitting}
                  onClick={async () => {
                    await onValidate(validationComment.trim() || undefined);
                    setValidationOpen(false);
                  }}
                >
                  {isSubmitting ? (
                    <LoaderCircle size={17} className="is-spinning" />
                  ) : (
                    <BadgeCheck size={17} />
                  )}{" "}
                  Confirmer la validation
                </button>
              </footer>
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}
