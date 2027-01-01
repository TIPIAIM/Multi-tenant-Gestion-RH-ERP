import PDFDocument from "pdfkit";
import type { Billing } from "./saas.models.js";

const paymentLabels: Record<string, string> = {
  MOBILE_MONEY: "Mobile Money", BANK_TRANSFER: "Virement bancaire", CASH: "Espèces", CHEQUE: "Chèque", OTHER: "Autre",
};
const currency = (value: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 }).format(value).replace(/\s/g, " ") + " GNF";
const date = (value?: Date) => value ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "Africa/Conakry" }).format(new Date(value)) : "Non renseignée";
export const receiptIssuerName = () => (process.env.SAAS_RECEIPT_ISSUER?.trim() || "RH Plateforme").slice(0, 180);
const percent = (bps: number) => new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(bps / 100) + " %";

/** A receipt is issued exclusively from an already confirmed billing snapshot. */
export async function renderSaasReceipt(invoice: Billing, clientName: string): Promise<Buffer> {
  if (invoice.status !== "PAID" || !invoice.paidAt) throw new Error("Payment is not confirmed");
  return renderCommercialDocument(invoice, clientName, true);
}
export async function renderSaasInvoice(invoice: Billing, clientName: string): Promise<Buffer> {
  if (invoice.status === "CANCELLED") throw new Error("Invoice is cancelled");
  return renderCommercialDocument(invoice, clientName, false);
}

async function renderCommercialDocument(invoice: Billing, clientName: string, receipt: boolean): Promise<Buffer> {
  const title = receipt ? "REÇU DE PAIEMENT" : invoice.status === "PAID" ? "FACTURE D'ABONNEMENT" : "FACTURE PRO FORMA";
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 44, info: { Title: title + " - " + invoice.reference, Author: invoice.receiptIssuer || receiptIssuerName() } });
    const chunks: Buffer[] = [];
    doc.on("data", chunk => chunks.push(Buffer.from(chunk)));
    doc.once("end", () => resolve(Buffer.concat(chunks)));
    doc.once("error", reject);
    const x = 44, width = doc.page.width - x * 2;
    const navy = "#0B2536", green = "#046242", muted = "#52646B";
    doc.rect(x, 44, width, 4).fill(green);
    doc.font("Helvetica-Bold").fontSize(12).fillColor(green).text(invoice.receiptIssuer || receiptIssuerName(), x, 62, { width });
    if (invoice.receiptIssuerTaxId || invoice.receiptIssuerAddress) doc.font("Helvetica").fontSize(9).fillColor(muted).text([invoice.receiptIssuerTaxId ? "NIF : " + invoice.receiptIssuerTaxId : "", invoice.receiptIssuerAddress].filter(Boolean).join(" · "), { width });
    doc.moveDown(.45).font("Helvetica-Bold").fontSize(22).fillColor(navy).text(title, { width });
    doc.moveDown(.25).font("Helvetica").fontSize(9).fillColor(muted).text(invoice.reference, { width });
    doc.moveDown(.4).text(receipt || invoice.status === "PAID" ? "Encaissement validé le " + date(invoice.paidAt) : "Émis le " + date(invoice.createdAt) + " · En attente de règlement confirmé", { width });

    const y = doc.y + 15;
    doc.roundedRect(x, y, width, 56, 6).fill("#EAF4EE");
    doc.font("Helvetica").fontSize(10).fillColor(green).text(receipt ? "MONTANT REÇU" : invoice.netHtGnf !== undefined ? "TOTAL TTC" : "MONTANT TOTAL", x + 12, y + 9, { width: width - 24 });
    doc.font("Helvetica-Bold").fontSize(20).text(currency(invoice.amountGnf), x + 12, y + 25, { width: width - 24 });
    doc.y = y + 70;
    function line(label: string, value: string) {
      if (doc.y > doc.page.height - 135) doc.addPage();
      const top = doc.y;
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(muted).text(label, x, top, { width: 126 });
      const labelBottom = doc.y;
      doc.font("Helvetica").fillColor(navy).text(value, x + 140, top, { width: width - 140 });
      doc.y = Math.max(doc.y, labelBottom) + 7;
      doc.moveTo(x, doc.y).lineTo(x + width, doc.y).lineWidth(.5).strokeColor("#DCE4E2").stroke();
      doc.y += 7;
    }
    line("Entreprise cliente", invoice.receiptClientName || clientName);
    if (invoice.receiptClientTaxId) line("NIF du client", invoice.receiptClientTaxId);
    if (invoice.receiptClientRegistration) line("RCCM du client", invoice.receiptClientRegistration);
    if (invoice.receiptClientAddress) line("Adresse du client", invoice.receiptClientAddress);
    line("Abonnement", invoice.planName + " · " + invoice.months + " mois · " + invoice.maxUsers + " comptes actifs");
    line("Période couverte", invoice.periodStart && invoice.periodEnd ? date(invoice.periodStart) + " au " + date(invoice.periodEnd) : "À définir à la confirmation du paiement");
    if (invoice.netHtGnf !== undefined && invoice.vatGnf !== undefined && invoice.taxRateBps !== undefined) {
      line("Tarif mensuel HT", currency(invoice.monthlyPriceGnf));
      line("Montant brut HT", currency(invoice.grossAmountGnf ?? invoice.netHtGnf + (invoice.discountGnf ?? 0)));
      const rebates = [invoice.firstRebateBps ? "Premier abonnement " + percent(invoice.firstRebateBps) : "", invoice.annualRebateBps ? "Durée annuelle " + percent(invoice.annualRebateBps) : "", invoice.promotionBps ? "Promotion " + percent(invoice.promotionBps) : ""].filter(Boolean);
      if (invoice.automaticDiscountGnf) line("Rabais automatiques", currency(invoice.automaticDiscountGnf) + " — " + rebates.join(" ; "));
      if (invoice.manualDiscountGnf) line("Rabais exceptionnel", currency(invoice.manualDiscountGnf) + (invoice.discountReason ? " — " + invoice.discountReason : ""));
      line("Net HT", currency(invoice.netHtGnf));
      line("TVA " + percent(invoice.taxRateBps), currency(invoice.vatGnf));
      line("Total TTC", currency(invoice.amountGnf));
    } else if (invoice.discountGnf) {
      line("Montant avant rabais", currency(invoice.grossAmountGnf ?? invoice.amountGnf + invoice.discountGnf));
      line("Rabais accordé", currency(invoice.discountGnf));
      if (invoice.discountReason) line("Motif du rabais", invoice.discountReason);
    }
    if (receipt || invoice.status === "PAID") {
      line("Mode de règlement", paymentLabels[invoice.paymentMethod ?? ""] || invoice.paymentMethod || "Non renseigné");
      line("Prestataire / banque", invoice.paymentProvider || "Non renseigné");
      line("Référence du paiement", invoice.paymentReference || "Non renseignée");
      line("Date du règlement", date(invoice.paymentDate));
    }
    if (doc.y > doc.page.height - 80) doc.addPage();
    doc.moveDown(.5).font("Helvetica").fontSize(9).fillColor(muted).text(receipt ? "Justificatif de règlement. Ce document ne constitue pas une facture fiscale." : "Document commercial établi par " + (invoice.receiptIssuer || receiptIssuerName()) + ". La conformité fiscale et les mentions obligatoires de l'émetteur doivent être validées avant utilisation fiscale.", x, doc.y, { width });
    doc.end();
  });
}
