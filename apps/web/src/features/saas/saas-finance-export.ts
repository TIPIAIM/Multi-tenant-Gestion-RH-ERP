import { strToU8, zipSync } from "fflate";
import type { FinanceOverview, FinanceLedgerRow, OperatingCost } from "./saas-api";

type Cell = string | number;
type Sheet = { name: string; rows: Cell[][] };
const methods: Record<string, string> = { MOBILE_MONEY: "Mobile Money", BANK_TRANSFER: "Virement bancaire", CASH: "Espèces", CHEQUE: "Chèque", OTHER: "Autre", UNKNOWN: "Non renseigné" };
const categories: Record<string, string> = { HOSTING: "Hébergement", STORAGE: "Stockage", SUPPORT: "Assistance", MARKETING: "Marketing", SOFTWARE: "Logiciels", OTHER: "Autres" };
const gnf = (value: number) => `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(value).replace(/\s/g, " ")} GNF`;
const monthName = (month: number) => new Intl.DateTimeFormat("fr-FR", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, month - 1, 1)));

export function financeReportTables(data: FinanceOverview): Sheet[] {
  const r = data.recurring;
  const totals = data.totals;
  const sheets: Sheet[] = [
    { name: "Synthèse", rows: [["Indicateur", "Valeur"],
      ["Exercice", data.year], ["Situation au (UTC)", data.asOf.slice(0, 10)],
      ["Encaissements confirmés (GNF)", totals.amountGnf], ["HT ventilé (GNF)", totals.htGnf], ["TVA ventilée (GNF)", totals.vatGnf],
      ["Montant non ventilé (GNF)", totals.unallocatedGnf], ["Règlements non ventilés", totals.unallocatedCount], ["Règlements confirmés", totals.count],
      ["Encaissements du mois courant (GNF)", data.currentMonth?.amountGnf ?? "Non applicable"],
      ["MRR net HT actuel (GNF)", r.mrrHtGnf], ["ARR net HT estimé (GNF)", r.arrHtGnf],
      ["Contrats payés en cours", r.contracts], ["Contrats non ventilés (hors MRR)", r.unallocatedContracts], ["Échéances sous 30 jours", data.renewalsDue],
      ...data.open.flatMap(row => { const label = row.status === "PENDING" ? "À régler" : "À vérifier"; return [
        [`${label} (GNF)`, row.amountGnf], [`${label} depuis 30 j ou plus (GNF)`, row.agedAmountGnf], [`${label} - nombre`, row.count],
      ]; }), ["Convention", "Encaissements selon la date de confirmation. MRR HT net des rabais, contrats payés couvrant la date du rapport. ARR = MRR × 12. Appels anciens non assimilés à des impayés exigibles."]] },
    { name: "Mois", rows: [["Mois", "Règlements", "Confirmé GNF", "HT GNF", "TVA GNF", "Non ventilé GNF"],
      ...data.months.map(m => [monthName(m.month), m.count, m.amountGnf, m.htGnf, m.vatGnf, m.unallocatedGnf]),
      ["Total", totals.count, totals.amountGnf, totals.htGnf, totals.vatGnf, totals.unallocatedGnf]] },
    { name: "Offres - encaissements", rows: [["Offre", "Règlements", "Confirmé GNF", "HT GNF", "TVA GNF", "Non ventilé GNF"],
      ...data.offers.map(p => [p.name, p.count, p.amountGnf, p.htGnf, p.vatGnf, p.unallocatedGnf])] },
    { name: "Offres - contrats actifs", rows: [["Offre", "Contrats", "Ventilés", "MRR HT estimé GNF"],
      ...data.activeOffers.map(p => [p.name, p.contracts, p.knownContracts, p.mrrHtGnf])] },
  ];
  if (data.methods) sheets.push({ name: "Modes de règlement", rows: [["Mode", "Règlements", "Confirmé GNF"], ...data.methods.map(row => [methods[row.method] ?? row.method, row.count, row.amountGnf])] });
  if (data.discounts) sheets.push({ name: "Rabais", rows: [["Indicateur", "Valeur"], ["Brut HT ventilé (GNF)", data.discounts.grossHtGnf], ["Rabais accordés (GNF)", data.discounts.rebatesGnf], ["Règlements avec détail vérifiable", data.discounts.knownCount], ["Règlements avec promotion", data.discounts.promotionalCount], ["Convention", "Snapshots des règlements confirmés uniquement. Les rabais combinés ne sont pas ventilés artificiellement."]] });
  if (data.operating) {
    const op = data.operating;
    sheets.push({ name: "Pilotage des charges", rows: [["Indicateur", "Valeur"], ["Charges enregistrées HT (GNF)", op.totalCostHtGnf], ["Charges directes HT (GNF)", op.directCostHtGnf], ["Charges communes HT (GNF)", op.sharedCostHtGnf], ["Nombre de charges", op.costCount], ["Solde indicatif HT (GNF)", op.balanceHtGnf ?? "Non renseigné"], ["Convention", "Encaissements HT ventilés moins charges saisies ; ni bénéfice comptable, ni déclaration fiscale. Les charges communes ne sont pas réparties arbitrairement."]] },
      { name: "Charges mensuelles", rows: [["Mois", "HT ventilé GNF", "Charges saisies GNF", "Solde indicatif HT GNF", "Charges saisies", "Règlements non ventilés"], ...op.months.map(row => [monthName(row.month), row.htGnf, row.costHtGnf, row.costCount ? row.htGnf - row.costHtGnf : "Non renseigné", row.costCount, row.unallocatedCount])] },
      { name: "Contribution par offre", rows: [["Offre", "HT ventilé GNF", "Charges directes GNF", "Contribution indicative GNF", "Taux indicatif", "Charges saisies", "Règlements non ventilés"], ...op.offers.map(row => [row.name, row.htGnf, row.costHtGnf, row.contributionGnf ?? "Non renseigné", row.contributionRatePct === null ? "Non renseigné" : row.contributionRatePct.toFixed(1) + " %", row.costCount, row.unallocatedCount])] },
      { name: "Charges par catégorie", rows: [["Catégorie", "Nombre", "Charges HT GNF"], ...op.categories.map(row => [categories[row.category] ?? row.category, row.count, row.amountHtGnf])] });
  }
  return sheets;
}

const xml = (value: string) => value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const mainNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const relNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const pkgNs = "http://schemas.openxmlformats.org/package/2006/relationships";

// Native .xlsx with numeric money cells and literal inline text (never formulas).
export function financeWorkbook(data: FinanceOverview): Uint8Array {
  return reportWorkbook(financeReportTables(data));
}
export function reportWorkbook(sheets: Sheet[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const put = (name: string, content: string) => { files[name] = strToU8(xmlHeader + content); };
  put("[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
  put("_rels/.rels", `<Relationships xmlns="${pkgNs}"><Relationship Id="rId1" Type="${relNs}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  put("xl/workbook.xml", `<workbook xmlns="${mainNs}" xmlns:r="${relNs}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  put("xl/_rels/workbook.xml.rels", `<Relationships xmlns="${pkgNs}">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${relNs}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${relNs}/styles" Target="styles.xml"/></Relationships>`);
  put("xl/styles.xml", `<styleSheet xmlns="${mainNs}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF173D4C"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  sheets.forEach((sheet, i) => {
    const columns = sheet.rows[0]?.length ?? 1;
    const summary = columns <= 2;
    const cells = sheet.rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => {
      const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
      return typeof value === "number" && Number.isFinite(value)
        ? `<c r="${ref}" s="2"><v>${value}</v></c>`
        : `<c r="${ref}" t="inlineStr" s="${r === 0 ? 1 : 0}"><is><t xml:space="preserve">${xml(String(value))}</t></is></c>`;
    }).join("")}</row>`).join("");
    put(`xl/worksheets/sheet${i + 1}.xml`, `<worksheet xmlns="${mainNs}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="${summary ? 49 : 29}" customWidth="1"/>${columns > 1 ? `<col min="2" max="${columns}" width="${summary ? 52 : 21}" customWidth="1"/>` : ""}</cols><sheetData>${cells}</sheetData>${!summary && sheet.rows.length > 1 ? `<autoFilter ref="A1:${String.fromCharCode(64 + columns)}${sheet.rows.length}"/>` : ""}</worksheet>`);
  });
  return zipSync(files, { level: 6 });
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a"); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function downloadFinanceWorkbook(data: FinanceOverview) {
  saveBlob(new Blob([new Uint8Array(financeWorkbook(data)).buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `RH-Plateforme-synthese-${data.year}.xlsx`);
}

export async function buildFinancePdf(data: FinanceOverview) {
  return reportPdf(financeReportTables(data), `Exercice ${data.year}`, `Situation au ${data.asOf.slice(0, 10)} (UTC) - Montants en GNF`);
}
async function reportPdf(sheets: Sheet[], period: string, subtitle: string) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "landscape", format: "a4", unit: "mm" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  for (const [index, sheet] of sheets.entries()) {
    if (index) doc.addPage();
    const rows = sheet.rows.slice(1).map(row => row.map((cell, c) => typeof cell === "number"
      ? c === 1 && String(row[0]).includes("(GNF)") ? gnf(cell) : new Intl.NumberFormat("fr-FR", { useGrouping: String(row[0]) !== "Exercice", maximumFractionDigits: 0 }).format(cell).replace(/\s/g, " ") : cell));
    const columnCount = sheet.rows[0]?.length ?? 2;
    autoTable(doc, { startY: 35, head: [sheet.rows[0] ?? []], body: rows, margin: { top: 35, left: 14, right: 14, bottom: 16 },
      theme: "striped", headStyles: { fillColor: [23, 61, 76], fontSize: 9 }, styles: { fontSize: 8.5, cellPadding: 2, overflow: "linebreak" },
      columnStyles: { 0: { cellWidth: columnCount <= 2 ? 87 : columnCount >= 8 ? 44 : 58 } },
      didDrawPage: () => {
        doc.setTextColor(23, 61, 76); doc.setFontSize(10); doc.setFont("helvetica", "bold"); doc.text("RH Plateforme", 14, 13);
        doc.setFontSize(16); doc.text(`${sheet.name} | ${period}`, 14, 23);
        doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.text(subtitle, 14, 30);
      } });
  }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setFontSize(8); doc.setTextColor(95, 105, 115);
    doc.text("Document de pilotage interne - ne constitue pas une déclaration fiscale.", 14, height - 7);
    doc.text(`${i} / ${pages}`, width - 14, height - 7, { align: "right" });
  }
  return doc;
}

export function ledgerReportTables(rows: FinanceLedgerRow[]): Sheet[] {
  return [{ name: "Journal des règlements", rows: [["Entreprise", "Référence", "Offre", "Statut", "Date UTC", "Mode", "HT GNF", "TVA GNF", "Montant GNF"], ...rows.map(row => [row.name, row.reference, row.planName,
    row.status === "PAID" ? "Confirmé" : row.status === "PENDING" ? "À régler" : "À vérifier", (row.status === "PAID" ? row.paidAt : row.createdAt)?.slice(0, 10) ?? "", methods[row.paymentMethod ?? "UNKNOWN"] ?? "Non renseigné", row.htGnf ?? "Non ventilé", row.vatGnf ?? "Non ventilé", row.amountGnf])] }];
}
export function costReportTables(rows: OperatingCost[]): Sheet[] {
  return [{ name: "Journal des charges", rows: [["Libellé", "Date UTC", "Catégorie", "Offre", "Référence", "Statut", "Montant HT GNF", "Motif d'annulation"], ...rows.map(row => [row.label, row.spentAt, categories[row.category] ?? row.category, row.planName ?? "Commune", row.reference, row.status === "RECORDED" ? "Enregistrée" : "Annulée - exclue", row.amountHtGnf, row.voidReason ?? ""])] }];
}
export async function downloadFinanceJournal(kind: "xlsx" | "pdf", sheets: Sheet[], filename: string, period: string) {
  if (kind === "xlsx") saveBlob(new Blob([new Uint8Array(reportWorkbook(sheets)).buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${filename}.xlsx`);
  else {
    const doc = await reportPdf(sheets, period, "Montants en GNF - Journal interne, sélection filtrée");
    doc.save(`${filename}.pdf`);
  }
}

export async function downloadFinancePdf(data: FinanceOverview) {
  const doc = await buildFinancePdf(data);
  doc.save(`RH-Plateforme-synthese-${data.year}.pdf`);
}
