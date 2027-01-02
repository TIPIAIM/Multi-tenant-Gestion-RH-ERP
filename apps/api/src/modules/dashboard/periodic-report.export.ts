import PDFDocument from "pdfkit";
import { fileURLToPath } from "node:url";
import type { PeriodicReport, ReportRow } from "./periodic-report.service.js";
import { reportScopeLabels } from "./periodic-report.service.js";
import { reportPeriodLabels } from "./periodic-report.policy.js";

const sourceLabels = { tasks: "Tâches", roadmaps: "Objectifs", evaluations: "Évaluations" };
const date = (value: string) => new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value));
export const reportFilename = (report: PeriodicReport, format: "pdf" | "csv") => "rapport-performances-" + report.period.kind + "-" + report.period.start + "." + format;

export function reportSections(report: PeriodicReport): { title: string; rows: ReportRow[] }[] {
  const total = { id: "total", label: "Total du périmètre", detail: undefined, tasks: report.tasks, roadmaps: report.roadmaps, evaluations: report.evaluations };
  return [
    { title: "Synthèse", rows: [total] },
    ...(report.scope === "company" ? [{ title: "Par département", rows: report.departments }, { title: "Par service", rows: report.rows }] :
      report.scope === "department" ? [{ title: "Par service", rows: report.rows }] :
      report.scope === "service" ? [{ title: "Par agent du service", rows: report.rows }] : []),
  ];
}
export function csvCell(value: string | number | null | undefined) {
  let text = value == null ? "" : String(value);
  // A name/reference may be user-supplied. Neutralize spreadsheet formula injection.
  if (typeof value === "string" && (/^[\s]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text))) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
const rate = (done: number, total: number) => total > 0 ? Math.round(100 * done / total) : null;
const pair = (done: number, total: number) => total ? done + "/" + total + " (" + rate(done, total) + "%)" : "0/0";
const sumRetards = (row: ReportRow) => row.tasks || row.roadmaps ? (row.tasks?.overdue ?? 0) + (row.roadmaps?.overdue ?? 0) : null;
const missing = (row: ReportRow) => row.tasks ? Math.max(0, row.tasks.kpiTotal - row.tasks.kpiDone) : null;

export function renderPeriodicReportCsv(report: PeriodicReport) {
  const headers = ["Organisation", "Périmètre", "Périodicité", "Début", "Fin incluse", "Généré le (UTC)", "Sources indisponibles", "Rattachement configuré", "Méthode", "Ventilation", "Unité", "Département",
    "Tâches prévues", "Tâches terminées", "Taux tâches (%)", "Tâches en retard", "Tâches bloquées", "KPI tâches obligatoires", "KPI tâches renseignés", "KPI tâches manquants",
    "Objectifs prévus", "Objectifs réalisés", "Taux objectifs (%)", "Objectifs en retard", "KPI objectifs attendus", "KPI objectifs validés", "KPI objectifs à vérifier", "KPI objectifs à corriger",
    "Évaluations", "Évaluations validées RH"];
  const prefix = [report.organization, reportScopeLabels[report.scope], reportPeriodLabels[report.period.kind], report.period.start, report.period.end, report.generatedAt, report.errors.map(key => sourceLabels[key]).join(", "), report.configured ? "Oui" : "Non", report.basis];
  const lines = [headers.map(csvCell).join(";")];
  for (const section of reportSections(report)) for (const row of section.rows) {
    const t = row.tasks, r = row.roadmaps, e = row.evaluations;
    lines.push([...prefix, section.title, row.label, row.detail,
      t?.total, t?.completed, t ? rate(t.completed, t.total) : null, t?.overdue, t?.blocked, t?.kpiTotal, t?.kpiDone, missing(row),
      r?.total, r?.completed, r ? rate(r.completed, r.total) : null, r?.overdue, r?.kpiTotal, r?.kpiDone, r?.kpiPending, r?.kpiDiscussion,
      e?.total, e?.validated].map(csvCell).join(";"));
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export function renderPeriodicReportPdf(report: PeriodicReport, primaryColor?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36, bufferPages: true,
      info: { Title: "Rapport périodique de performances", Author: report.organization, Subject: report.period.start + " - " + report.period.end } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.registerFont("Body", fileURLToPath(new URL("../../../assets/fonts/DejaVuSans.ttf", import.meta.url)));
    doc.registerFont("Bold", fileURLToPath(new URL("../../../assets/fonts/DejaVuSans-Bold.ttf", import.meta.url)));
    const accent = primaryColor && /^#[0-9a-f]{6}$/i.test(primaryColor) ? primaryColor : "#046242";
    const ink = "#172f3b", muted = "#526774", line = "#dce5e9", margin = 36;
    const width = doc.page.width - 2 * margin;
    const bottom = doc.page.height - 55;
    let y = margin;
    const heading = () => {
      doc.font("Bold").fontSize(10).fillColor(accent).text(report.organization, margin, y, { width });
      y = doc.y + 5;
      doc.font("Bold").fontSize(21).fillColor(ink).text("Rapport de performances", margin, y, { width });
      y = doc.y + 5;
      doc.font("Body").fontSize(10).fillColor(muted).text(reportPeriodLabels[report.period.kind] + "  |  " + date(report.period.start) + " – " + date(report.period.end) + "  |  " + reportScopeLabels[report.scope], margin, y, { width });
      y = doc.y + 10;
      doc.moveTo(margin, y).lineTo(margin + width, y).strokeColor(line).stroke();
      y += 12;
    };
    const nextPage = () => { doc.addPage(); y = margin; heading(); };
    heading();
    doc.font("Body").fontSize(9).fillColor(muted).text(report.basis, margin, y, { width, lineGap: 2 });
    y = doc.y + 8;
    if (!report.configured || report.errors.length) {
      const warning = !report.configured ? "Rattachement organisationnel non configuré. " : "";
      doc.font("Bold").fontSize(9).fillColor("#945a13").text(warning + (report.errors.length ? "Rapport partiel : " + report.errors.map(key => sourceLabels[key]).join(", ") + " indisponible(s)." : ""), margin, y, { width });
      y = doc.y + 8;
    }
    type Column = { label: string; width: number; value: (row: ReportRow) => string };
    const columns: Column[] = [
      { label: "Unité", width: 194, value: row => row.label + (row.detail ? "\n" + row.detail : "") },
      ...(report.tasks ? [
        { label: "Tâches terminées", width: 92, value: (r: ReportRow) => r.tasks ? pair(r.tasks.completed, r.tasks.total) : "—" },
        { label: "KPI tâches renseignés", width: 90, value: (r: ReportRow) => r.tasks ? pair(r.tasks.kpiDone, r.tasks.kpiTotal) : "—" },
      ] : []),
      ...(report.roadmaps ? [
        { label: "Objectifs réalisés", width: 92, value: (r: ReportRow) => r.roadmaps ? pair(r.roadmaps.completed, r.roadmaps.total) : "—" },
        { label: "KPI objectifs validés", width: 90, value: (r: ReportRow) => r.roadmaps ? pair(r.roadmaps.kpiDone, r.roadmaps.kpiTotal) : "—" },
        { label: "À vérifier / corriger", width: 80, value: (r: ReportRow) => r.roadmaps ? r.roadmaps.kpiPending + " / " + r.roadmaps.kpiDiscussion : "—" },
      ] : []),
      ...(report.tasks || report.roadmaps ? [{ label: "En retard", width: 62, value: (r: ReportRow) => String(sumRetards(r) ?? "—") }] : []),
      ...(report.evaluations ? [{ label: "Éval. validées", width: 75, value: (r: ReportRow) => r.evaluations ? pair(r.evaluations.validated, r.evaluations.total) : "—" }] : []),
    ];
    const size = columns.reduce((sum, col) => sum + col.width, 0);
    columns[0]!.width += width - size;
    const header = (title: string) => {
      doc.font("Bold").fontSize(12).fillColor(ink).text(title, margin, y, { width }); y = doc.y + 6;
      doc.rect(margin, y, width, 34).fill("#eef3f5");
      let x = margin;
      for (const col of columns) {
        doc.font("Bold").fontSize(8).fillColor(ink).text(col.label, x + 6, y + 5, { width: col.width - 12, align: col === columns[0] ? "left" : "center" });
        x += col.width;
      }
      y += 34;
    };
    for (const section of reportSections(report)) {
      if (y + 86 > bottom) nextPage();
      header(section.title);
      if (!section.rows.length) { doc.font("Body").fontSize(9).fillColor(muted).text("Aucune activité éligible.", margin + 6, y + 5, { width: width - 12 }); y = doc.y + 13; continue; }
      for (const row of section.rows) {
        const values = columns.map(col => col.value(row));
        doc.font("Body").fontSize(8.5);
        const height = Math.max(30, ...values.map((value, i) => doc.heightOfString(value, { width: columns[i]!.width - 12 }) + 12));
        if (y + height > bottom) { nextPage(); header(section.title + " (suite)"); }
        let x = margin;
        for (let i = 0; i < columns.length; i++) {
          const col = columns[i]!;
          doc.font(i === 0 ? "Bold" : "Body").fontSize(8.5).fillColor(ink).text(values[i]!, x + 6, y + 6, { width: col.width - 12, align: i === 0 ? "left" : "center" });
          x += col.width;
        }
        y += height;
        doc.moveTo(margin, y).lineTo(margin + width, y).strokeColor(line).stroke();
      }
      y += 14;
    }
    const pages = doc.bufferedPageRange();
    for (let i = pages.start; i < pages.start + pages.count; i++) {
      doc.switchToPage(i);
      const footerY = doc.page.height - 47;
      doc.font("Body").fontSize(8).fillColor(muted).text("Confidentiel · Généré le " + date(report.generatedAt) + " à " + report.generatedAt.slice(11, 16) + " UTC", margin, footerY, { width: width - 100, lineBreak: false });
      doc.text("Page " + (i + 1) + "/" + pages.count, margin + width - 100, footerY, { width: 100, align: "right", lineBreak: false });
    }
    doc.end();
  });
}
