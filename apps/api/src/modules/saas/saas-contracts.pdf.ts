import PDFDocument from "pdfkit";
import type { SaasContract, ContractParty } from "./saas-contracts.model.js";

const money = (v: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(v).replace(/\s/g, " ") + " GNF";
const date = (v: string | Date | null) => v ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(new Date(v)) : "Sans échéance définie";
const kindLabels = { SUBSCRIPTION: "Contrat d'abonnement", VIP: "Convention d'accès VIP", AMENDMENT: "Avenant contractuel" };

/** PDF documentaire uniquement : aucun paiement, droit d'accès ou signature n'est produit. */
export function renderSaasContract(row: SaasContract): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margins: { top: 48, left: 50, right: 50, bottom: 58 }, bufferPages: true,
      info: { Title: `${kindLabels[row.kind]} - ${row.reference}`, Author: row.issuer.name } });
    const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(Buffer.from(chunk)));
    doc.once("error", reject); doc.once("end", () => resolve(Buffer.concat(chunks)));
    const x = 50, width = doc.page.width - 100, navy = "#0B2536", green = "#046242", muted = "#52646B";
    const space = (amount: number) => { if (doc.y + amount > doc.page.height - doc.page.margins.bottom) doc.addPage(); };
    const line = (label: string, value: string) => {
      space(38); doc.font("Helvetica-Bold").fontSize(9).fillColor(muted).text(label, x, doc.y, { width });
      doc.font("Helvetica").fontSize(10.5).fillColor(navy).text(value, x, doc.y + 2, { width, lineGap: 2 }).moveDown(.55);
    };
    const section = (title: string) => {
      space(75); doc.moveDown(.5).font("Helvetica-Bold").fontSize(12).fillColor(green).text(title, x, doc.y, { width }).moveDown(.5);
    };
    const party = (label: string, p: ContractParty, representative: string) => {
      space(75); line(label, p.name);
      if (p.taxId || p.registration) line("Identification", [p.taxId && `NIF : ${p.taxId}`, p.registration && `RCCM : ${p.registration}`].filter(Boolean).join("   |   "));
      if (p.address) line("Adresse", p.address);
      if (representative) line("Représentant", representative);
    };
    doc.rect(x, 48, width, 3).fill(green);
    doc.font("Helvetica-Bold").fontSize(11).fillColor(green).text(row.issuer.name, x, 65, { width });
    doc.moveDown(.55).fontSize(22).fillColor(navy).text(kindLabels[row.kind], { width });
    doc.font("Helvetica").fontSize(10).fillColor(muted).text(row.reference, { width }).moveDown(.6);
    doc.font("Helvetica-Bold").fontSize(10).fillColor(row.status === "WITHDRAWN" ? "#9C2C2C" : green)
      .text(row.status === "DRAFT" ? "BROUILLON - NON SIGNÉ" : row.status === "WITHDRAWN" ? "DOCUMENT RETIRÉ - ARCHIVE NON SIGNÉE" : "VERSION COMMUNIQUÉE - NON SIGNÉE", { width }).moveDown(.45);
    if (row.publishedAt) line("Publication", date(row.publishedAt));
    if (row.withdrawnAt) line("Retrait", date(row.withdrawnAt));
    section("Objet et parties"); line("Intitulé", row.title);
    party("Prestataire", row.issuer, row.issuerRepresentative); party("Entreprise cliente", row.client, row.clientRepresentative);
    section("Période contractuelle"); line("Début", date(row.startsOn)); line("Fin", date(row.endsOn));
    section("Conditions commerciales de référence");
    const source = row.source;
    if (source.kind === "SUBSCRIPTION") {
      line("Appel de paiement associé", source.reference);
      line("Offre et capacité", `${source.planName} · ${source.maxUsers} comptes · ${source.months} mois`);
      line("Tarif mensuel de référence", money(source.monthlyPriceGnf));
      if (source.grossAmountGnf !== null) line("Montant brut de référence", money(source.grossAmountGnf));
      if (source.discountGnf !== null) line("Rabais enregistré", money(source.discountGnf));
      if (source.netHtGnf !== null) line("Montant net HT", money(source.netHtGnf));
      if (source.vatGnf !== null) line(`TVA${source.taxRateBps !== null ? ` (${source.taxRateBps / 100} %)` : ""}`, money(source.vatGnf));
      line(source.netHtGnf !== null && source.vatGnf !== null ? "Total TTC de référence" : "Total de référence", money(source.amountGnf));
      if (source.periodStart && source.periodEnd) line("Période de licence enregistrée à la préparation", `${date(source.periodStart)} au ${date(source.periodEnd)}`);
    } else if (source.kind === "VIP") {
      line("Accès gratuit", `0 GNF d'abonnement · ${source.maxUsers} comptes autorisés`);
      line("Octroi de l'accès VIP", date(source.grantedOn));
      line("État au moment de la préparation", source.suspended ? "Suspendu" : "Non suspendu");
    } else line("Document concerné par l'avenant", `${source.reference} - ${source.title}`);
    doc.font("Helvetica").fontSize(9).fillColor(muted).text("Les informations ci-dessus sont documentaires. Leur publication ne modifie ni la licence, ni les factures, ni les paiements.", { width, lineGap: 2 }).moveDown(.5);
    section("Clauses contractuelles");
    doc.font("Helvetica").fontSize(11).fillColor(navy).text(row.clauses || "Clauses à compléter avant publication.", x, doc.y, { width, lineGap: 4, paragraphGap: 6 });
    space(116); section("Signatures des parties");
    doc.font("Helvetica").fontSize(9).fillColor(muted).text("Espaces réservés à la signature en dehors de la plateforme. Ce document ne constitue pas une preuve de signature.", { width, lineGap: 2 }).moveDown(1);
    const y = doc.y, half = (width - 20) / 2;
    doc.font("Helvetica-Bold").fontSize(10).fillColor(navy).text("Le prestataire", x, y, { width: half });
    doc.text("L'entreprise cliente", x + half + 20, y, { width: half });
    doc.strokeColor("#C6D3D2").moveTo(x, y + 42).lineTo(x + half, y + 42).stroke();
    doc.moveTo(x + half + 20, y + 42).lineTo(x + width, y + 42).stroke();
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i); const bottom = doc.page.height - 35, oldMargin = doc.page.margins.bottom; doc.page.margins.bottom = 0;
      doc.strokeColor("#D5DFDF").moveTo(x, bottom - 8).lineTo(x + width, bottom - 8).stroke();
      doc.font("Helvetica").fontSize(8).fillColor(muted).text(`${row.reference} · Non signé`, x, bottom, { width: width - 60, lineBreak: false });
      doc.text(`${i - range.start + 1} / ${range.count}`, x + width - 56, bottom, { width: 56, align: "right", lineBreak: false });
      doc.page.margins.bottom = oldMargin;
    }
    doc.end();
  });
}
