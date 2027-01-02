import { lazy, Suspense, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import { KeyRound, LockKeyhole, Wrench, Activity, ArrowLeft, ArrowRightLeft, Bell, Building2, CalendarClock, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CreditCard, Download, FileText, LayoutDashboard, LogOut, Pencil, Plus, Receipt, RefreshCw, Save, Search, ShieldCheck, Smartphone, Landmark, Copy, TrendingUp, Users, Wallet, X, Trash2, Undo2, Settings2, type LucideIcon } from "lucide-react";
import { useAuth } from "../../features/auth/auth.context";
import { useTenantSettings } from "../../features/settings/settings.context";
import { appearanceVariables } from "../../features/settings/settings.appearance";
import { saasGet, saasPost, saasPatch, useSaasAccount, licenseLabels, invoiceLabels, paymentLabels, newPaymentLabels, money, dateLabel, downloadSaasReceipt,
  type OrangeMoneyConfig, type License, type Plan, type Invoice, type Client, type ClientDetail, type CommercialOverview, type Followup } from "../../features/saas/saas-api";
import "./saas-page.css";
import "./saas-customer.css";
import "./saas-customer-theme.css";
import mascot from "../../assets/plateforme-rh-mascotte.webp";
import { normalizePayerPhone, orangeMoneyCode, formatGuineanPhone } from "../../features/saas/saas-orange-money";
import "./saas-alerts.css";
import { defaultAlertFilters, useCommercialAlerts, type AlertFilters, type AlertTarget } from "../../features/saas/saas-alerts-api";
import { CommercialRulesPanel, DurationOptions, InvoicePricing, PricingBreakdown, SubscriptionOffers } from "./SaasCommercialForms";
import { previewSubscription } from "../../features/saas/saas-pricing-preview";
import SaasPaymentSimulationPanel, { SaasContractHistory } from "./SaasPaymentSimulationPanel";
const SaasContractsPanel = lazy(() => import("./SaasContractsPanel"));
const SaasStorageExtensionsCustomer = lazy(() => import("./SaasStorageExtensionsPanel").then(module => ({ default: module.SaasStorageExtensionsCustomer })));
const SaasCustomerContracts = lazy(() => import("./SaasContractsPanel").then(module => ({ default: module.SaasCustomerContracts })));
const SaasPlatformAccessPanel = lazy(() => import("./SaasPlatformAccessPanel"));
const SaasContractRenewalsPanel = lazy(() => import("./SaasContractRenewalsPanel"));
const SaasFinancePanel = lazy(() => import("./SaasFinancePanel"));
const SaasCrmPanel = lazy(() => import("./SaasCrmPanel"));
const SaasCustomerSupportLauncher = lazy(() => import("./SaasCustomerSupportLauncher"));
const SaasAlertsPanel = lazy(() => import("./SaasAlertsPanel"));
const SaasStrategyPanel = lazy(() => import("./SaasStrategyPanel"));
const SaasSupervisionPanel = lazy(() => import("./SaasSupervisionPanel"));
const SaasSecurityPanel = lazy(() => import("./SaasSecurityPanel"));
const SaasMaintenancePanel = lazy(() => import("./SaasMaintenancePanel"));
const SaasModuleAccessPanel = lazy(() => import("./SaasModuleAccessPanel"));
const SaasConfigurationPanel = lazy(() => import("./SaasConfigurationPanel"));
const SaasCompliancePanel = lazy(() => import("./SaasCompliancePanel"));
const SaasCustomerPlatformInfo = lazy(() => import("./SaasConfigurationPanel").then(module => ({ default: module.CustomerPlatformInfo })));
const SaasServiceBulletin = lazy(() => import("./SaasMaintenancePanel").then(module => ({ default: module.ServiceBulletin })));

type Run = (action: () => Promise<unknown>, message: string) => Promise<boolean>;
const eventLabels: Record<string, string> = {
  REGISTRATION_PURGED: "Inscription effacée définitivement",
  REGISTRATION_DELETED: "Inscription supprimée",
  PLATFORM_COMPANY_ACCESS_CHANGED: "Accès de l'entreprise modifié", PLATFORM_USER_ACCESS_CHANGED: "Accès utilisateur modifié", CLIENT_ADMIN_PASSWORD_RESET: "Mot de passe administrateur réinitialisé", CONTRACT_FOLLOWUP_CHANGED: "Suivi contractuel mis à jour",
  MODULE_ACCESS_CHANGED: "Autorisation de module modifiée", LICENSE_TRIAL: "Essai ouvert", LICENSE_SUSPEND: "Licence suspendue", LICENSE_RESUME: "Licence réactivée",
  LICENSE_PLAN_CHANGED: "Offre modifiée par le propriétaire",
  VIP_GRANT: "Accès VIP accordé", VIP_CAPACITY: "Capacité VIP modifiée", VIP_PAUSE: "Accès VIP mis en pause", VIP_RESUME: "Accès VIP réactivé", VIP_END: "Accès VIP terminé",
  BILLING_ISSUED: "Appel de paiement émis", PAYMENT_DECLARED: "Paiement déclaré",
  PAYMENT_CONFIRMED: "Paiement confirmé", PAYMENT_REJECTED: "Déclaration rejetée", BILLING_CANCELLED: "Appel annulé",
  PAYMENT_TEST_VOIDED: "Paiement de test annulé", BILLING_ARCHIVED: "Paiement retiré de la liste", BILLING_RESTORED: "Paiement restauré dans la liste",
};
function Status({ status, label }: { status: string; label: string }) {
  return <span className={`saas-badge saas-badge--${status.toLowerCase()}`}>{label}</span>;
}
function IconAction({ icon: Icon, label, onClick, disabled, type = "button" }: {
  icon: LucideIcon; label: string; onClick?: () => void; disabled?: boolean; type?: "button" | "submit";
}) {
  return <button type={type} className="saas-icon-btn" data-ui-action="compact" data-tooltip={label}
    aria-label={label} disabled={disabled} onClick={onClick}><Icon size={16} aria-hidden="true" /></button>;
}
function Metric({ icon: Icon, label, value, children }: { icon: LucideIcon; label: string; value: ReactNode; children?: ReactNode }) {
  return <div className="saas-card saas-stat"><div className="saas-stat-label"><span className="saas-stat-icon"><Icon size={16} aria-hidden="true" /></span><span>{label}</span></div>
    <strong className="saas-stat-value">{value}</strong>{children && <div className="saas-stat-meta">{children}</div>}</div>;
}
function LicenseCards({ license, activeUsers }: { license: License; activeUsers: number | null }) {
  const reminder = license.reminder;
  return <div className="saas-stats">
    <Metric icon={ShieldCheck} label="Licence" value={license.planName}><Status status={license.status} label={licenseDisplayLabel(license)} /></Metric>
    <Metric icon={Users} label="Comptes actifs" value={<>{activeUsers ?? "-"}{!license.awaitingSubscription && license.maxUsers !== null && <small> / {license.maxUsers}</small>}</>}>
      {!license.awaitingSubscription && activeUsers !== null && license.maxUsers !== null && license.maxUsers > 0 && <div className="saas-seat-meter" aria-hidden="true"><span className={activeUsers >= license.maxUsers ? "is-full" : ""} style={{ width: `${Math.min(100, activeUsers / license.maxUsers * 100)}%` }} /></div>}
      <small>{license.awaitingSubscription ? "Quota selon l'offre choisie" : license.maxUsers === null ? "Sans limite contractuelle définie" : "Places de la licence"}</small>
    </Metric>
    <Metric icon={FileText} label={license.kind === "VIP" ? "Abonnement" : "Échéance"} value={license.kind === "VIP" ? "Gratuit" : license.awaitingSubscription ? "—" : dateLabel(license.endsAt)}><small>{license.kind === "VIP" ? "Sans échéance ni frais récurrents" : license.awaitingSubscription ? "En attente d'activation" : license.status === "GRACE" ? `Accès jusqu'au ${dateLabel(license.graceEndsAt)}` : "Fin de période"}</small>
      {reminder && <span className={`saas-reminder ${reminder.days <= 7 ? "is-urgent" : ""}`}><CalendarClock size={14} aria-hidden="true" />{reminder.status === "EXPIRED" || reminder.status === "GRACE" ? "Échéance dépassée" : `${reminder.kind === "TRIAL" ? "Fin de l'essai" : "Renouvellement"} dans ${Math.max(1, reminder.days)} j`}</span>}
    </Metric>
  </div>;
}

function licenseDisplayLabel(license: License) {
  if (license.kind === "VIP" && license.status === "SUSPENDED") return "VIP en pause";
  return license.awaitingSubscription && license.status !== "SUSPENDED" ? "À souscrire" : licenseLabels[license.status];
}

function CommercialSummary({ userKey, onFollowup }: { userKey: string; onFollowup: (followup: Followup) => void }) {
  const overview = useQuery({ queryKey: ["saas", "overview", userKey], queryFn: ({ signal }) => saasGet<CommercialOverview>("/platform/overview", signal), staleTime: 30_000, retry: false, refetchInterval: 60_000, refetchIntervalInBackground: false });
  if (!overview.data) return overview.isError ? <div className="saas-card"><p role="alert">Indicateurs commerciaux indisponibles.</p><button className="saas-secondary" onClick={() => void overview.refetch()}>Réessayer</button></div> : null;
  const { total, counts, openAmountGnf, declaredCount, confirmedMonthGnf, monthStart, year, confirmedYearGnf, months, renewalsDueCount, renewalsImminentCount = 0, awaitingCount = 0, vipPausedCount = 0 } = overview.data;
  const licenseLinks: { filter: Followup; label: string; count: number }[] = [
    { filter: "active", label: "Actives", count: counts.ACTIVE }, { filter: "vip_active", label: "VIP actifs", count: counts.VIP ?? 0 },
    { filter: "trial", label: "Essais", count: counts.TRIAL }, { filter: "awaiting", label: "À souscrire", count: awaitingCount },
    { filter: "grace", label: "En grâce", count: counts.GRACE }, { filter: "expired_blocked", label: "Expirées", count: Math.max(0, counts.EXPIRED - awaitingCount) },
    { filter: "suspended", label: "Suspendues", count: counts.SUSPENDED }, { filter: "vip_paused", label: "Dont VIP en pause", count: vipPausedCount },
  ];
  const maximum = Math.max(1, ...(months ?? []).map(item => item.amountGnf));
  const monthName = (month: number) => new Intl.DateTimeFormat("fr-FR", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
  return <section className="saas-stack" aria-label="Indicateurs commerciaux">
    <div className="saas-section-heading"><h2>Activité commerciale</h2><small>{new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(monthStart))}</small></div>
    <div className="saas-stats">
      <Metric icon={Building2} label="Entreprises clientes" value={total}>
        <div className="saas-actions"><button type="button" className="saas-metric-link" onClick={() => onFollowup("renewal")}><CalendarClock size={13} aria-hidden="true" /> 30 j : {renewalsDueCount}</button><button type="button" className="saas-metric-link" onClick={() => onFollowup("renewal_urgent")}><CalendarClock size={13} aria-hidden="true" /> 24 h : {renewalsImminentCount}</button></div>
        {total > 0 && <div className="saas-distribution" aria-hidden="true">{(["ACTIVE", "VIP", "TRIAL", "LEGACY", "GRACE", "EXPIRED", "SUSPENDED"] as const).filter(status => counts[status] > 0).map(status => <span key={status} className={`saas-distribution-${status.toLowerCase()}`} style={{ flexGrow: counts[status] }} />)}</div>}
        <div className="saas-status-links">{licenseLinks.map(item => <button key={item.filter} className="saas-metric-link" type="button" onClick={() => onFollowup(item.filter)}><span>{item.label}</span><strong>{item.count}</strong></button>)}</div>
        {counts.LEGACY > 0 && <small>{counts.LEGACY} accès historiques</small>}
      </Metric>
      <Metric icon={Wallet} label="Règlements validés ce mois" value={money(confirmedMonthGnf)}><small>Hors simulations isolées</small></Metric>
      <Metric icon={Wallet} label="Encaissements de l'année" value={confirmedYearGnf === undefined ? "-" : money(confirmedYearGnf)}><small>{year ?? ""} · paiements confirmés</small></Metric>
      <Metric icon={CreditCard} label="Appels en cours" value={money(openAmountGnf)}><button type="button" className="saas-metric-link" onClick={() => onFollowup("declared")}>{declaredCount} déclaration(s) à vérifier</button></Metric>
    </div>
    {months?.length > 0 && <section className="saas-card saas-stack"><div className="saas-section-heading"><h3>Encaissements par mois</h3><small>{year} · GNF</small></div>
      <div className="saas-revenue-chart" role="list" aria-label="Encaissements confirmés en francs guinéens par mois">
        {months.map(item => <div role="listitem" className="saas-revenue-column" key={item.month} aria-label={`${monthName(item.month)} : ${money(item.amountGnf)}`} title={`${monthName(item.month)} : ${money(item.amountGnf)}`}><div className="saas-revenue-track" aria-hidden="true"><span style={{ height: `${item.amountGnf / maximum * 100}%` }} /></div><small>{monthName(item.month)}</small></div>)}
      </div>
      <details className="saas-disclosure"><summary>Montants mensuels</summary><div className="saas-revenue-values">{months.map(item => <div className="saas-history-row" key={item.month}><span>{monthName(item.month)}</span><strong>{money(item.amountGnf)}</strong></div>)}</div></details>
    </section>}
  </section>;
}

function OrangeMoneyInstructions({ invoice, config }: { invoice: Invoice; config?: OrangeMoneyConfig | null }) {
  const [copied, setCopied] = useState("");
  const code = config?.shortcutEnabled ? orangeMoneyCode(config.recipient, invoice.amountGnf) : null;
  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); setCopied(label + " copié."); }
    catch { setCopied("Copie indisponible. Sélectionnez le texte manuellement."); }
  }
  if (!config || !/^6\d{8}$/.test(config.recipient)) return <div className="saas-alert" role="status"><CircleAlert size={16}/><p>Coordonnées Orange Money indisponibles. Contactez le fournisseur pour les confirmer avant tout versement.</p></div>;
  return <section className="saas-orange-instructions" aria-label="Instructions Orange Money">
    <div className="saas-section-heading"><h4><Smartphone size={16} aria-hidden="true"/> Effectuez d'abord le transfert</h4><span className="saas-orange-label">Orange Money</span></div>
    <div className="saas-orange-details">
      <div><small>Numéro bénéficiaire</small><strong>{formatGuineanPhone(config.recipient)}</strong><button type="button" className="saas-icon-btn" aria-label="Copier le numéro bénéficiaire" title="Copier le numéro" onClick={() => void copy(config.recipient, "Numéro")}><Copy size={15}/></button></div>
      <div><small>Montant exact TTC</small><strong>{money(invoice.amountGnf)}</strong><button type="button" className="saas-icon-btn" aria-label="Copier le montant en GNF" title="Copier le montant" onClick={() => void copy(String(invoice.amountGnf), "Montant")}><Copy size={15}/></button></div>
    </div>
    <ol className="saas-payment-steps">
      <li><span>Composez sur votre téléphone {code ? "la séquence suivante" : "le menu Orange Money"} :</span><code className="saas-ussd-code">{code ?? "*144#"}</code>
        {code ? <small>Remplacez VOTRE_CODE_SECRET par votre code personnel uniquement dans le composeur de votre téléphone.</small> : <small>Choisissez le transfert d'argent et saisissez le numéro et le montant ci-dessus.</small>}</li>
      <li>Vérifiez le destinataire et le montant affichés par Orange Money avant de confirmer. Conservez le SMS de confirmation.</li>
      <li>Après le transfert réussi, renseignez uniquement le numéro qui a effectué le paiement ci-dessous.</li>
    </ol>
    <div className="saas-payment-security"><LockKeyhole size={15} aria-hidden="true"/><small>Ne saisissez jamais votre code secret ou OTP sur RH Plateforme. Nous ne vous le demanderons pas.</small></div>
    {copied && <small role="status">{copied}</small>}
  </section>;
}

function PaymentForm({ invoice, platform, orangeMoney, paymentInstructions, run, busy, onClose }: { invoice: Invoice; platform: boolean; orangeMoney?: OrangeMoneyConfig | null; paymentInstructions?: string; run: Run; busy: boolean; onClose: () => void }) {
  const [method, setMethod] = useState<keyof typeof newPaymentLabels>("MOBILE_MONEY");
  const [provider, setProvider] = useState("");
  const [reference, setReference] = useState("");
  const [phone, setPhone] = useState("");
  const [transferred, setTransferred] = useState(false);
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const orange = !platform && method === "MOBILE_MONEY";
  const normalizedPhone = normalizePayerPhone(phone);
  const valid = orange ? Boolean(normalizedPhone && transferred) : provider.trim().length >= 2 && reference.trim().length >= 3 && Boolean(paymentDate);
  return <form className="saas-inline-form saas-payment-form" onSubmit={async event => {
    event.preventDefault();
    if (!valid || busy) return;
    const common = { revision: invoice.revision, method, amountGnf: invoice.amountGnf };
    const payload = orange ? { ...common, payerPhone: normalizedPhone } : { ...common, provider, reference, paymentDate };
    const ok = await run(() => saasPost(`${platform ? "/platform" : ""}/invoices/${invoice.id}/declare`, payload), "Déclaration enregistrée. Votre règlement est en attente de vérification.");
    if (ok) onClose();
  }}>
    <div className="saas-section-heading"><h4>Déclarer votre règlement</h4><IconAction icon={X} label="Fermer le formulaire" disabled={busy} onClick={onClose} /></div>
    <fieldset className="saas-payment-methods" disabled={busy}>
      <legend>Mode de règlement</legend>
      {(["MOBILE_MONEY", "BANK_TRANSFER"] as const).map(value => {
        const Icon = value === "MOBILE_MONEY" ? Smartphone : Landmark;
        return <label className={method === value ? "is-selected" : ""} key={value}><Icon size={18} aria-hidden="true"/><span>{value === "MOBILE_MONEY" && !platform ? "Orange Money" : newPaymentLabels[value]}</span><input type="radio" name={"payment-method-" + invoice.id} checked={method === value} onChange={() => { setMethod(value); setProvider(""); setReference(""); setTransferred(false); }} /></label>;
      })}
    </fieldset>
    {orange ? <>
      <OrangeMoneyInstructions invoice={invoice} config={orangeMoney}/>
      <label>Saisissez votre numéro de téléphone
        <div className="saas-phone-field"><span>+224</span><input type="tel" inputMode="tel" autoComplete="tel-national" required disabled={busy} maxLength={30} value={phone} onChange={e => setPhone(e.target.value)} placeholder="6XX XXX XXX" aria-describedby={"payer-hint-" + invoice.id} aria-invalid={phone.length > 0 && !normalizedPhone} /></div>
        <small id={"payer-hint-" + invoice.id}>Numéro utilisé pour le transfert, et non le numéro bénéficiaire.</small>
      </label>
      {phone.length > 0 && !normalizedPhone && <small className="saas-payment-error" role="status">Indiquez un numéro mobile guinéen valide (9 chiffres).</small>}
      <label className="saas-check"><input required type="checkbox" checked={transferred} disabled={busy} onChange={e => setTransferred(e.target.checked)}/> J'ai effectué le transfert et reçu une confirmation Orange Money.</label>
    </> : <>
    {method === "BANK_TRANSFER" && !platform && <p className="saas-payment-instructions saas-muted">{paymentInstructions || "Demandez les coordonnées bancaires au fournisseur avant tout virement."}</p>}
    <div className="saas-form-grid">
      <label>{method === "MOBILE_MONEY" ? "Opérateur Mobile Money" : "Banque"}<input required minLength={2} maxLength={80} value={provider} onChange={e => setProvider(e.target.value)} placeholder={method === "MOBILE_MONEY" ? "Nom de l'opérateur" : "Nom de la banque"} /></label>
      <label>Référence de transaction / reçu<input required minLength={3} maxLength={120} value={reference} onChange={e => setReference(e.target.value)} /></label>
      <label>Date du règlement<input required type="date" max={new Date().toISOString().slice(0, 10)} value={paymentDate} onChange={e => setPaymentDate(e.target.value)} /></label>
    </div></>}
    <div className="saas-form-footer"><span>À vérifier : <strong>{money(invoice.amountGnf)}</strong></span><button className="saas-primary" disabled={busy || !valid} type="submit"><CheckCircle2 size={16} aria-hidden="true" /> {busy ? "Enregistrement…" : "Déclarer le paiement"}</button></div>
    <small>La déclaration ne vaut pas confirmation de paiement. La licence sera activée après vérification.</small>
  </form>;
}
type InvoiceAction = "declare" | "confirm" | "reject" | "cancel" | "void-test" | "archive" | "restore";
const invoiceActionTitles: Record<Exclude<InvoiceAction, "declare">, string> = { confirm: "Confirmation du règlement", reject: "Rejet de la déclaration", cancel: "Annulation de l'appel", "void-test": "Annuler un paiement de test confirmé", archive: "Retirer de la liste", restore: "Restaurer dans la liste" };
function InvoiceList({ invoices, platform, busy, run, orangeMoney, paymentInstructions, owner = false }: { invoices: Invoice[]; platform: boolean; busy: boolean; run: Run; orangeMoney?: OrangeMoneyConfig | null; paymentInstructions?: string; owner?: boolean }) {
  const [editing, setEditing] = useState<{ id: string; mode: InvoiceAction } | null>(null);
  const [reason, setReason] = useState("");
  const [verified, setVerified] = useState(false);
  const [verifiedReference, setVerifiedReference] = useState("");
  const [verifiedDate, setVerifiedDate] = useState("");
  function choose(id: string, mode: InvoiceAction) {
    setEditing({ id, mode }); setReason(""); setVerified(false); setVerifiedReference(""); setVerifiedDate("");
  }
  return <div className="saas-invoices">
    {invoices.length === 0 && <div className="saas-card saas-empty"><Receipt size={24} aria-hidden="true" /><p>Aucun appel de paiement enregistré.</p></div>}
    {invoices.map(invoice => <article className="saas-card saas-invoice" key={invoice.id}>
      <div className="saas-invoice-head"><div><strong>{invoice.planName} · {invoice.months} mois</strong><small>{invoice.reference} · {dateLabel(invoice.createdAt)}</small></div>
        <div className="saas-invoice-value"><strong>{money(invoice.amountGnf)}</strong><Status status={invoice.status} label={invoiceLabels[invoice.status]} /></div></div>
      {invoice.paymentPayerPhone && <div className="saas-payer-info"><Smartphone size={16} aria-hidden="true"/><div><small>Numéro payeur · Orange Money</small><strong>+224 {formatGuineanPhone(invoice.paymentPayerPhone)}</strong>{invoice.status === "DECLARED" && <small>Déclaré le {dateLabel(invoice.declaredAt ?? null)} · À vérifier</small>}</div></div>}
      {invoice.paymentReference && <div className="saas-invoice-meta">{invoice.paymentProvider} · {paymentLabels[invoice.paymentMethod as keyof typeof paymentLabels] ?? invoice.paymentMethod} · réf. {invoice.paymentReference} · {dateLabel(invoice.paymentDate ?? null)}</div>}
      {!platform && invoice.status === "DECLARED" && <p className="saas-payment-pending"><CalendarClock size={15} aria-hidden="true"/> Paiement déclaré. Nous vérifions votre encaissement ; ne payez pas une deuxième fois.</p>}
      {platform || invoice.status === "PENDING" ? <InvoicePricing invoice={invoice} /> : <details className="saas-disclosure"><summary>Détail du montant</summary><InvoicePricing invoice={invoice} /></details>}
      {invoice.status === "PAID" && <div className="saas-invoice-meta"><CheckCircle2 size={15} /> Règlement confirmé le {dateLabel(invoice.paidAt)} · période du {dateLabel(invoice.periodStart)} au {dateLabel(invoice.periodEnd)}</div>}
      {invoice.status === "CANCELLED" && invoice.cancelledAt && <div className="saas-invoice-meta">Annulé le {dateLabel(invoice.cancelledAt)}{invoice.archivedAt ? ` · Archivé le ${dateLabel(invoice.archivedAt)}` : ""}</div>}
      {invoice.note && <div className="saas-invoice-meta">{invoice.note}</div>}
      <div className="saas-actions">
        {invoice.status !== "CANCELLED" && <IconAction icon={FileText} label={invoice.status === "PAID" ? "Télécharger la facture PDF" : "Télécharger la facture pro forma PDF"} disabled={busy} onClick={() => void run(() => downloadSaasReceipt(invoice.id, platform, false), "Facture PDF préparée.")} />}
        {invoice.status === "PAID" && <IconAction icon={Download} label="Télécharger le reçu PDF" disabled={busy} onClick={() => void run(() => downloadSaasReceipt(invoice.id, platform), "Reçu PDF préparé.")} />}
        {invoice.status === "PENDING" && <button type="button" disabled={busy} onClick={() => choose(invoice.id, "declare")} className={platform ? "saas-secondary" : "saas-primary"}><Receipt size={16} aria-hidden="true" /> {platform ? "Déclarer le paiement" : "Effectuer le règlement"}</button>}
        {platform && invoice.status === "DECLARED" && <><button type="button" disabled={busy} className="saas-primary" onClick={() => choose(invoice.id, "confirm")}><CheckCircle2 size={16} aria-hidden="true" /> Vérifier et confirmer</button>
          <button type="button" disabled={busy} className="saas-secondary" onClick={() => choose(invoice.id, "reject")}><X size={16} aria-hidden="true" /> Rejeter</button></>}
        {platform && (invoice.status === "PENDING" || invoice.status === "DECLARED") && <button type="button" disabled={busy} className="saas-secondary saas-danger" onClick={() => choose(invoice.id, "cancel")}>Annuler</button>}
        {platform && owner && invoice.status === "PAID" && <button type="button" disabled={busy} className="saas-secondary saas-danger" onClick={() => choose(invoice.id, "void-test")}><X size={16} aria-hidden="true" /> Annuler le test</button>}
        {platform && owner && invoice.status === "CANCELLED" && (invoice.archivedAt ? <button type="button" disabled={busy} className="saas-secondary" onClick={() => choose(invoice.id, "restore")}><Undo2 size={16} aria-hidden="true" /> Restaurer</button> : <button type="button" disabled={busy} className="saas-secondary saas-danger" onClick={() => choose(invoice.id, "archive")}><Trash2 size={16} aria-hidden="true" /> Supprimer de la liste</button>)}
      </div>
      {editing?.id === invoice.id && (editing.mode === "declare"
        ? <PaymentForm invoice={invoice} platform={platform} orangeMoney={orangeMoney} paymentInstructions={paymentInstructions} run={run} busy={busy} onClose={() => setEditing(null)} />
        : <form className="saas-inline-form" onSubmit={async event => {
          event.preventDefault(); const mode = editing.mode;
          if (mode === "void-test" && !verified) return;
          const ok = await run(() => saasPost(`/platform/invoices/${invoice.id}/${mode}`,
            mode === "confirm" ? { revision: invoice.revision, ...(invoice.paymentPayerPhone ? { reference: verifiedReference.trim(), paymentDate: verifiedDate } : {}) } : { revision: invoice.revision, reason: reason.trim(), ...(mode === "void-test" ? { confirmNoRealPayment: true } : {}) }),
          mode === "confirm" ? "Paiement confirmé et licence mise à jour." : mode === "void-test" ? "Paiement de test annulé. Licence et indicateurs réconciliés." : mode === "archive" ? "Paiement retiré de la liste ; trace conservée." : mode === "restore" ? "Paiement restauré dans la liste." : "Appel de paiement mis à jour.");
          if (ok) setEditing(null);
        }}>
          <div className="saas-section-heading"><h4>{invoiceActionTitles[editing.mode]}</h4>
            <IconAction icon={X} label="Fermer le formulaire" onClick={() => setEditing(null)} /></div>
          {editing.mode === "confirm" ? <>
            {invoice.paymentPayerPhone && <div className="saas-form-grid">
              <label>Référence réelle Orange Money<input required minLength={3} maxLength={120} value={verifiedReference} onChange={e => { setVerifiedReference(e.target.value); setVerified(false); }} placeholder="Référence relevée dans votre historique" /></label>
              <label>Date effective du transfert<input required type="date" max={new Date().toISOString().slice(0, 10)} value={verifiedDate} onChange={e => { setVerifiedDate(e.target.value); setVerified(false); }} /></label>
            </div>}
            <label className="saas-check"><input required type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} />
            J'ai vérifié l'encaissement réel de {money(invoice.amountGnf)}{invoice.paymentPayerPhone ? " depuis le numéro payeur affiché" : ""}, ainsi que la référence auprès du prestataire.</label>
          </>
            : <><label>Motif<input required minLength={3} maxLength={250} value={reason} onChange={e => setReason(e.target.value)} placeholder="Ex. règlement simulé en test" /></label>
              {editing.mode === "void-test" && <><small>Cette opération retire le montant des recettes et peut rétablir la licence précédente, y compris une échéance dépassée. Elle ne rembourse aucun transfert réel.</small><label className="saas-check"><input type="checkbox" required checked={verified} onChange={e => setVerified(e.target.checked)} /> Je confirme qu'il s'agit d'un test sans encaissement réel.</label></>}
              {editing.mode === "archive" && <small>Le paiement annulé disparaîtra des listes habituelles. Il restera consultable et restaurable dans les archives du propriétaire.</small>}
              {editing.mode === "restore" && <small>Le document réapparaîtra comme annulé, sans réactiver de licence ni comptabiliser de recette.</small>}
            </>}
          <button type="submit" className="saas-primary" disabled={busy || (editing.mode === "confirm" ? (!verified || Boolean(invoice.paymentPayerPhone && (verifiedReference.trim().length < 3 || !verifiedDate || normalizePayerPhone(verifiedReference) === invoice.paymentPayerPhone))) : reason.trim().length < 3 || (editing.mode === "void-test" && !verified))}>Confirmer l'action</button>
        </form>)}
    </article>)}
  </div>;
}

function ArchivedInvoices({ clientId, busy, run }: { clientId: string; busy: boolean; run: Run }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const archived = useQuery({ queryKey: ["saas", "archived-invoices", user?.tenantId, user?.id, clientId],
    queryFn: ({ signal }) => saasGet<Invoice[]>(`/platform/clients/${clientId}/archived-invoices`, signal), enabled: open, retry: false });
  return <details className="saas-card saas-disclosure" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Paiements archivés{open && archived.data ? ` (${archived.data.length})` : ""}</summary>
    {open && (archived.isLoading ? <p role="status">Chargement…</p> : archived.isError ? <p role="alert">Archives indisponibles. <button type="button" className="saas-secondary" onClick={() => void archived.refetch()}>Réessayer</button></p> : <InvoiceList invoices={archived.data ?? []} owner platform busy={busy} run={run} />)}
  </details>;
}

const blankPlan = { name: "", description: "", monthlyPriceGnf: 0, maxUsers: 0, active: true };
function Plans({ plans, run, busy }: { plans: Plan[]; run: Run; busy: boolean }) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(blankPlan);
  const offerName = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editingId) offerName.current?.focus(); }, [editingId]);
  const reset = () => { setEditingId(null); setForm(blankPlan); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok = await run(() => editingId ? saasPatch(`/platform/plans/${editingId}`, form) : saasPost("/platform/plans", form), "Offre enregistrée.");
    if (ok) reset();
  };
  return <div className="saas-two-col saas-plans-layout"><section className="saas-card saas-stack"><div className="saas-section-heading"><h2>{editingId ? "Modifier l'offre" : "Créer une offre"}</h2>{editingId && <IconAction icon={X} label="Annuler la modification" disabled={busy} onClick={reset} />}</div>
    <form className="saas-stack" onSubmit={submit}>
      <label>Nom de l'offre<input ref={offerName} required maxLength={80} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="Essentiel, Professionnel…" /></label>
      <label>Description<textarea maxLength={300} rows={3} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></label>
      <label>Tarif mensuel HT (GNF)<input type="number" inputMode="numeric" min={1} max={1000000000} step={1} required value={form.monthlyPriceGnf || ""} onChange={e => setForm({ ...form, monthlyPriceGnf: Number(e.target.value) })} /></label>
      <label>Nombre maximal de comptes actifs<input type="number" inputMode="numeric" min={1} max={50000} step={1} required value={form.maxUsers || ""} onChange={e => setForm({ ...form, maxUsers: Number(e.target.value) })} /></label>
      <label className="saas-check"><input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} /> Offre disponible à la vente</label>
      {editingId && <small>La modification concerne les prochains appels de paiement, sans changer les licences ni les appels déjà émis.</small>}
      <div className="saas-form-footer saas-form-footer--end"><button className="saas-primary" disabled={busy} type="submit">{editingId ? <Save size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}{editingId ? "Enregistrer" : "Créer l'offre"}</button></div>
    </form></section>
    <section className="saas-stack"><div className="saas-section-heading"><h2>Catalogue ({plans.length})</h2><IconAction icon={Plus} label="Nouvelle offre" disabled={busy} onClick={() => { reset(); offerName.current?.focus(); }} /></div><div className="saas-plan-grid">{!plans.length && <div className="saas-card saas-empty"><CreditCard size={24} aria-hidden="true" /><p>Créez vos premières offres selon vos tarifs commerciaux.</p></div>}
      {plans.map(plan => <article className="saas-card saas-plan" key={plan.id}><div className="saas-section-heading"><h3>{plan.name}</h3><div className="saas-actions"><Status status={plan.active ? "ACTIVE" : "SUSPENDED"} label={plan.active ? "Disponible" : "Indisponible"} /><IconAction icon={Pencil} label={`Modifier l'offre ${plan.name}`} disabled={busy} onClick={() => { const { name, description, monthlyPriceGnf, maxUsers, active } = plan; setEditingId(plan.id); setForm({ name, description, monthlyPriceGnf, maxUsers, active }); }} /></div></div>
        <strong className="saas-price">{money(plan.monthlyPriceGnf)} <small>HT / mois</small></strong><p>Jusqu'à {plan.maxUsers} comptes actifs</p>{plan.description && <p>{plan.description}</p>}
        </article>)}</div></section>
  </div>;
}

function OwnerPlanChange({ client, plans, open, run, busy }: { client: ClientDetail; plans: Plan[]; open: boolean; run: Run; busy: boolean }) {
  const [planId, setPlanId] = useState("");
  const [reason, setReason] = useState("");
  const [confirmedOffer, setConfirmedOffer] = useState("");
  const alternatives = plans.filter(plan => plan.active && (plan.id !== client.license.planId || plan.maxUsers !== client.license.maxUsers || plan.name !== client.license.planName));
  const selected = alternatives.find(plan => plan.id === planId);
  const offerKey = selected ? JSON.stringify([selected.id, selected.name, selected.maxUsers, selected.monthlyPriceGnf]) : "";
  const confirmed = Boolean(offerKey && confirmedOffer === offerKey);
  const fits = Boolean(selected && selected.maxUsers >= client.activeUsers);
  const ready = Boolean(selected && fits && confirmed && reason.trim().length >= 3 && reason.trim().length <= 250);
  return <section className="saas-card saas-stack saas-contract-card" aria-label="Changement d'offre propriétaire">
    <h3><ArrowRightLeft size={16} aria-hidden="true" /> Changer d'offre</h3>
    <small>Ajustement immédiat des droits, sans modifier la période déjà payée.</small>
    {open ? <p className="saas-muted" role="status">Traitez d'abord l'appel de paiement en cours. Vérifiez tout règlement déclaré avant de poursuivre.</p> : !alternatives.length ? <p className="saas-muted">Aucune autre offre ou capacité disponible dans le catalogue.</p> :
      <form className="saas-stack" onSubmit={async event => {
        event.preventDefault();
        if (!ready || !selected || busy) return;
        const ok = await run(() => saasPost(`/platform/clients/${client.id}/plan-change`, {
          revision: client.revision, planId: selected.id, expectedPlanName: selected.name, expectedMaxUsers: selected.maxUsers, expectedMonthlyPriceGnf: selected.monthlyPriceGnf,
          reason: reason.trim(), confirmWithoutBilling: true,
        }), "Offre modifiée. La période payée et les factures existantes sont conservées.");
        if (ok) { setPlanId(""); setReason(""); setConfirmedOffer(""); }
      }}>
        <label>Nouvelle offre<select required value={planId} disabled={busy} onChange={event => { setPlanId(event.target.value); setConfirmedOffer(""); }}>
          <option value="">Sélectionner une offre</option>{alternatives.map(plan => <option key={plan.id} value={plan.id} disabled={plan.maxUsers < client.activeUsers}>{plan.name} · {plan.maxUsers} comptes{plan.maxUsers < client.activeUsers ? " (capacité insuffisante)" : ""}</option>)}
        </select></label>
        {!alternatives.some(plan => plan.maxUsers >= client.activeUsers) && <small role="status">Aucune autre offre ne couvre les {client.activeUsers} comptes actifs.</small>}
        {selected && <>
          <dl className="saas-price-breakdown">
            <div><dt>Offre actuelle</dt><dd>{client.license.planName} · {client.license.maxUsers} comptes</dd></div>
            <div><dt>Nouvelle offre</dt><dd>{selected.name} · {selected.maxUsers} comptes</dd></div>
            <div><dt>Comptes actifs / nouvelle limite</dt><dd>{client.activeUsers} / {selected.maxUsers}</dd></div>
            <div><dt>Échéance conservée</dt><dd>{dateLabel(client.license.endsAt)}</dd></div>
            <div><dt>Tarif mensuel actuel du catalogue (HT)</dt><dd>{money(selected.monthlyPriceGnf)}</dd></div>
            <div className="saas-price-total"><dt>Montant facturé maintenant</dt><dd>{money(0)}</dd></div>
          </dl>
          {!fits && <small role="alert">La capacité choisie ne couvre pas les comptes actifs.</small>}
          <label>Motif du changement<textarea rows={2} required minLength={3} maxLength={250} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} placeholder="Ex. accord commercial, évolution de l'effectif" /></label>
          <label className="saas-check"><input type="checkbox" required checked={confirmed} disabled={busy || !fits} onChange={event => setConfirmedOffer(event.target.checked ? offerKey : "")} /> <span>Je confirme ce changement sans supplément ni remboursement automatique. Le prochain renouvellement sera calculé au tarif applicable de la nouvelle offre.{client.license.status === "SUSPENDED" && " La suspension reste en vigueur."}</span></label>
        </>}
        <div className="saas-form-footer saas-form-footer--end"><button type="submit" className="saas-primary" disabled={busy || !ready}><ArrowRightLeft size={16} aria-hidden="true" /> Appliquer le changement</button></div>
      </form>}
  </section>;
}

function OwnerVipManagement({ client, open, run, busy }: { client: ClientDetail; open: boolean; run: Run; busy: boolean }) {
  const { user } = useAuth();
  const vip = client.license.kind === "VIP";
  const paused = client.license.status === "SUSPENDED";
  const [action, setAction] = useState<"grant" | "capacity" | "pause" | "resume" | "end" | null>(null);
  const [maxUsers, setMaxUsers] = useState(String(Math.max(client.activeUsers, client.license.maxUsers ?? 10, vip ? 1 : 10)));
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const exitPreview = useQuery({ queryKey: ["saas", "vip-exit-preview", user?.tenantId, user?.id, client.id, client.revision],
    queryFn: ({ signal }) => saasGet<{ mode: "PREVIOUS_LICENSE" | "CONFIRMED_PAYMENT" | "SUBSCRIPTION_REQUIRED"; license: License; revision: number; activeUsers: number; capacityConflict: boolean; openInvoice: boolean; paymentReference?: string }>(`/platform/clients/${client.id}/vip-exit-preview`, signal),
    enabled: vip && action === "end", retry: false });
  const capacityAction = action === "grant" || action === "capacity";
  const quota = Number(maxUsers);
  const validQuota = Number.isInteger(quota) && quota >= Math.max(1, client.activeUsers) && quota <= 50000;
  const valid = Boolean(action && reason.trim().length >= 3 && reason.trim().length <= 250 && (!capacityAction || validQuota) &&
    (action !== "grant" || (confirmed && !open)) && (action !== "capacity" || quota !== client.license.maxUsers) &&
    (action !== "end" || (confirmed && !open && exitPreview.data && exitPreview.data.revision === client.revision && !exitPreview.data.capacityConflict && !exitPreview.data.openInvoice)));
  function choose(value: typeof action) { setAction(value); setReason(""); setConfirmed(false); }
  return <section className="saas-card saas-stack saas-contract-card" aria-label="Gestion de l'accès VIP">
    <div className="saas-section-heading"><h3><ShieldCheck size={16} aria-hidden="true" /> Accès VIP</h3>{vip && <Status status={paused ? "SUSPENDED" : "VIP"} label={paused ? "En pause" : "Actif"} />}</div>
    <small>{vip ? "Licence gratuite, sans échéance ni renouvellement. Les autorisations des modules restent indépendantes." : "Accordez un accès gratuit sans échéance à cette entreprise, indépendamment des offres payantes."}</small>
    {vip ? <div className="saas-actions"><button type="button" className="saas-secondary" disabled={busy} onClick={() => choose("capacity")}><Users size={16} aria-hidden="true" /> Modifier le quota</button>
      <button type="button" className={paused ? "saas-primary" : "saas-secondary saas-danger"} disabled={busy} onClick={() => choose(paused ? "resume" : "pause")}>
        {paused ? <CheckCircle2 size={16} aria-hidden="true" /> : <LockKeyhole size={16} aria-hidden="true" />}{paused ? "Réactiver le VIP" : "Mettre en pause"}</button>
      <button type="button" className="saas-secondary" disabled={busy} onClick={() => choose("end")}><ArrowRightLeft size={16} aria-hidden="true" /> Terminer le VIP</button></div> :
      open ? <small role="status">Traitez d'abord l'appel de paiement en cours pour éviter tout conflit de facturation.</small> : <div className="saas-form-footer saas-form-footer--end"><button className="saas-primary" type="button" disabled={busy} onClick={() => choose("grant")}><Plus size={16} aria-hidden="true" /> Accorder l'accès VIP</button></div>}
    {action && <form className="saas-stack saas-inline-form" onSubmit={async event => {
      event.preventDefault(); if (!valid || !action || busy) return;
      const payload = { action, revision: client.revision, reason: reason.trim(), ...(capacityAction ? { maxUsers: quota } : {}), ...(action === "grant" || action === "end" ? { confirmWithoutBilling: true } : {}) };
      if (await run(() => saasPost(`/platform/clients/${client.id}/vip`, payload), action === "grant" ? "Accès VIP gratuit attribué." : action === "pause" ? "Accès VIP mis en pause. Les données sont conservées." : action === "resume" ? "Accès VIP réactivé sans paiement." : action === "end" ? "Accès VIP terminé. La licence commerciale a été actualisée sans facturation." : "Capacité VIP actualisée.")) choose(null);
    }}>
      {capacityAction && <label>Comptes actifs autorisés<input required type="number" value={maxUsers} onChange={e => { setMaxUsers(e.target.value); setConfirmed(false); }} min={Math.max(1, client.activeUsers)} max={50000} step={1} disabled={busy} /><small>{client.activeUsers} comptes actuellement actifs.</small></label>}
      <label>Motif<textarea rows={2} required minLength={3} maxLength={250} value={reason} onChange={e => setReason(e.target.value)} disabled={busy} placeholder="Ex. partenariat, décision du propriétaire" /></label>
      {action === "grant" && <label className="saas-check"><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy}/><span>Je confirme l'exonération d'abonnement sans échéance. Les factures déjà émises restent inchangées, sans remboursement automatique.{paused && " La suspension actuelle est conservée jusqu'à une réactivation explicite."}</span></label>}
      {action === "pause" && <small>Les utilisateurs ne pourront plus accéder aux modules. Aucune donnée ni aucun compte ne sera supprimé.</small>}
      {action === "resume" && <small>Les accès autorisés seront rétablis sans paiement, avec le même quota.</small>}
      {action === "end" && <div className="saas-stack">
        {exitPreview.isLoading ? <small role="status">Vérification de la licence antérieure…</small> : exitPreview.isError ? <div className="saas-alert" role="alert">Impossible de vérifier la licence. <button type="button" className="saas-secondary" onClick={() => void exitPreview.refetch()}>Réessayer</button></div> : exitPreview.data && <>
          <div className="saas-card saas-stack"><div className="saas-section-heading"><strong>{exitPreview.data.license.awaitingSubscription ? "Souscription requise" : exitPreview.data.license.planName}</strong><Status status={exitPreview.data.license.status} label={licenseDisplayLabel(exitPreview.data.license)} /></div>
            <small>{exitPreview.data.mode === "SUBSCRIPTION_REQUIRED" ? "Aucune ancienne période confirmée à restaurer. L'entreprise devra souscrire une offre." : "La licence antérieure est rétablie avec ses dates d'origine, sans prolongation ni frais rétroactifs."}</small>
            {!exitPreview.data.license.awaitingSubscription && <small>Échéance : {dateLabel(exitPreview.data.license.endsAt)} · {exitPreview.data.license.maxUsers} comptes autorisés</small>}
            {exitPreview.data.paymentReference && <small>Règlement de référence : {exitPreview.data.paymentReference}</small>}
          </div>
          {exitPreview.data.capacityConflict && <p className="saas-alert" role="alert">{exitPreview.data.activeUsers} comptes actifs dépassent le quota antérieur. Ajustez les comptes avant de continuer.</p>}
          {(open || exitPreview.data.openInvoice) && <p className="saas-alert" role="alert">Traitez d'abord l'appel de paiement en cours.</p>}
          {exitPreview.data.revision !== client.revision && <p role="alert">La fiche a changé. Actualisez-la avant de confirmer.</p>}
          {paused && <small>La suspension est maintenue ; une réactivation explicite restera nécessaire.</small>}
          {exitPreview.data.license.blocked && !paused && <small>Les modules seront verrouillés jusqu'à régularisation de la licence.</small>}
          <label className="saas-check"><input type="checkbox" required checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy}/><span>Je confirme la fin de l'accès gratuit. Aucune facture ni aucun remboursement automatique ne sera généré.</span></label>
        </>}
      </div>}
      <div className="saas-form-footer saas-form-footer--end"><button type="button" className="saas-secondary" onClick={() => choose(null)} disabled={busy}>Annuler</button><button type="submit" className="saas-primary" disabled={busy || !valid}><Save size={16} aria-hidden="true" /> Confirmer</button></div>
    </form>}
  </section>;
}

function OwnerRegistrationDeletion({ client, busy, run }: { client: ClientDetail; busy: boolean; run: Run }) {
  const [open, setOpen] = useState(false), [reason, setReason] = useState(""), [confirmed, setConfirmed] = useState(false);
  const preview = client.registrationDeletion;
  if (!preview) return null;
  return <section className="saas-card saas-stack">
    <div className="saas-section-heading"><h3><Trash2 size={16} aria-hidden="true" /> Inscription sans abonnement</h3>
      {preview.allowed && <button type="button" className="saas-secondary saas-danger" aria-expanded={open} disabled={busy} onClick={() => { setOpen(value => !value); setConfirmed(false); }}><Trash2 size={15} aria-hidden="true" /> Supprimer l'inscription</button>}
    </div>
    {!preview.allowed ? <small>{preview.reason}</small> : open && <form className="saas-stack" onSubmit={async event => {
      event.preventDefault(); if (!confirmed || reason.trim().length < 3 || busy) return;
      if (await run(() => saasPost(`/platform/clients/${client.id}/delete-registration`, { revision: client.revision, reason: reason.trim(), confirmNoPayment: true }), "Inscription supprimée. L'accès est fermé et la trace est conservée dans les archives.")) { setOpen(false); setReason(""); setConfirmed(false); }
    }}>
      <small>L'entreprise ne pourra plus se connecter. L'inscription sera retirée de la liste courante et conservée dans les archives.{preview.pendingInvoices > 0 && ` ${preview.pendingInvoices} appel(s) de paiement non réglé(s) seront annulés.`}</small>
      <label>Motif de la suppression<input required minLength={3} maxLength={250} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} placeholder="Ex. inscription erronée ou non retenue" /></label>
      <label className="saas-check"><input required type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /> Je confirme qu'aucun règlement n'a été reçu et que cette inscription doit être supprimée.</label>
      <div className="saas-actions"><button type="button" className="saas-secondary" disabled={busy} onClick={() => { setOpen(false); setConfirmed(false); }}>Annuler</button><button type="submit" className="saas-secondary saas-danger" disabled={busy || !confirmed || reason.trim().length < 3}><Trash2 size={15} aria-hidden="true" /> Confirmer la suppression</button></div>
    </form>}
  </section>;
}
function OwnerRegistrationPurge({ client, busy, run, onPurged }: { client: ClientDetail; busy: boolean; run: Run; onPurged: () => void }) {
  const [open, setOpen] = useState(false), [slug, setSlug] = useState(""), [confirmed, setConfirmed] = useState(false);
  if (!client.canPurgeRegistration || !client.slug) return null;
  const valid = confirmed && slug.trim() === client.slug;
  return <div className="saas-stack">
    {!open ? <div className="saas-actions"><button type="button" className="saas-secondary saas-danger" disabled={busy} onClick={() => setOpen(true)}><Trash2 size={16} aria-hidden="true" /> Supprimer définitivement</button></div> :
      <form className="saas-stack" onSubmit={async event => {
        event.preventDefault(); if (!valid || busy) return;
        if (await run(() => saasPost(`/platform/clients/${client.id}/purge-registration`, { revision: client.revision, confirmationSlug: slug.trim(), confirmPermanent: true }), "Inscription effacée définitivement. Son identifiant est de nouveau disponible.")) onPurged();
      }}>
        <div className="saas-alert" role="alert"><CircleAlert size={18} aria-hidden="true" /><div><strong>Cette opération est irréversible.</strong><small>Le compte de l'entreprise, l'administrateur et les données d'inscription seront effacés de la base. Si un dossier métier, un paiement ou un fichier protégé est détecté, le serveur refusera l'opération.</small></div></div>
        <label>Saisissez l'identifiant <strong>{client.slug}</strong> pour confirmer<input required value={slug} maxLength={100} autoComplete="off" spellCheck={false} placeholder={client.slug} disabled={busy} onChange={event => setSlug(event.target.value)} /></label>
        <label className="saas-check"><input type="checkbox" required checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /> Je confirme l'effacement définitif de cette inscription, sans restauration possible depuis les archives.</label>
        <div className="saas-actions"><button type="button" className="saas-secondary" disabled={busy} onClick={() => { setOpen(false); setSlug(""); setConfirmed(false); }}>Annuler</button><button type="submit" className="saas-secondary saas-danger" disabled={busy || !valid}><Trash2 size={16} aria-hidden="true" /> Effacer de la base de données</button></div>
      </form>}
  </div>;
}
function ClientContract({ client, plans, run, busy, owner, onPurged }: { client: ClientDetail; plans: Plan[]; run: Run; busy: boolean; owner: boolean; onPurged: () => void }) {
  const [planId, setPlanId] = useState("");
  const [months, setMonths] = useState(1);
  const [discount, setDiscount] = useState(0);
  const [discountReason, setDiscountReason] = useState("");
  const [trialDays, setTrialDays] = useState(30);
  const [trialSeats, setTrialSeats] = useState(10);
  const [reason, setReason] = useState("");
  const remainingPaid = client.license.paidTermInProgress === true;
  const vip = client.license.kind === "VIP";
  const billablePlans = plans.filter(item => item.active && (!remainingPaid || (item.id === client.license.planId && item.maxUsers === client.license.maxUsers)));
  const plan = billablePlans.find(item => item.id === planId);
  const beforeManual = plan && client.policy ? previewSubscription(plan.monthlyPriceGnf, months, client.policy, Boolean(client.firstEligible)) : null;
  const amounts = plan && client.policy ? previewSubscription(plan.monthlyPriceGnf, months, client.policy, Boolean(client.firstEligible), discount) : null;
  const validDiscount = Boolean(amounts && (discount === 0 || discountReason.trim().length >= 3));
  const open = client.invoices.some(row => row.status === "PENDING" || row.status === "DECLARED");
  if (client.registrationDeletedAt) {
    const event = client.events.find(row => row.action === "REGISTRATION_DELETED");
    return <section className="saas-card saas-stack"><div className="saas-section-heading"><h3><Trash2 size={16} aria-hidden="true" /> Inscription supprimée</h3><Status status="SUSPENDED" label="Archivée" /></div>
      <strong>{client.legalName || client.name}</strong><small>Suppression le {dateLabel(client.registrationDeletedAt)} · Accès fermé</small>
      {event && <><small>Motif : {String(event.details.reason ?? "")}</small><small>{Number(event.details.cancelledInvoices ?? 0)} appel(s) annulé(s) · {Number(event.details.revokedSessions ?? 0)} session(s) révoquée(s)</small></>}
      <small>Inscription conservée à titre d'historique. Aucun nouvel abonnement ne peut être activé depuis cette fiche.</small>
      {owner && <OwnerRegistrationPurge key={`${client.id}:${client.revision}`} client={client} busy={busy} run={run} onPurged={onPurged} />}
    </section>;
  }
  return <div className="saas-stack"><LicenseCards license={client.license} activeUsers={client.activeUsers} />
    {owner && <OwnerRegistrationDeletion key={`${client.id}:${client.revision}`} client={client} busy={busy} run={run} />}
    {owner && <Suspense fallback={<p className="saas-muted" role="status">Chargement des accès.</p>}><SaasPlatformAccessPanel key={client.id} client={client} /></Suspense>}
    <details className="saas-card saas-disclosure"><summary>Identification de l'entreprise</summary><dl className="saas-price-breakdown">
      <div><dt>Dénomination</dt><dd>{client.legalName || client.name}</dd></div>
      <div><dt>NIF</dt><dd>{client.taxIdentifier || "Non renseigné"}</dd></div>
      <div><dt>RCCM</dt><dd>{client.registrationNumber || "Non renseigné"}</dd></div>
      {client.address && <div><dt>Adresse</dt><dd>{client.address}</dd></div>}
      {client.contactEmail && <div><dt>E-mail</dt><dd>{client.contactEmail}</dd></div>}
      {client.contactPhone && <div><dt>Téléphone</dt><dd>{client.contactPhone}</dd></div>}
    </dl></details>
    {owner && client.status === "ACTIVE" && <OwnerVipManagement key={`vip:${client.id}:${client.revision}`} client={client} open={open} run={run} busy={busy} />}
    {owner && client.status === "ACTIVE" && remainingPaid && <OwnerPlanChange key={`${client.id}:${client.revision}`} client={client} plans={plans} open={open} run={run} busy={busy} />}
    {!vip ? <div className="saas-two-col">
      <section className="saas-card saas-contract-card"><h3><Receipt size={16} aria-hidden="true" /> Contrat commercial</h3>
        {open ? <p className="saas-muted">Un appel de paiement est déjà en cours.</p> : <form className="saas-stack" onSubmit={async e => {
          e.preventDefault(); if (!validDiscount || !amounts) return;
          if (await run(() => saasPost(`/platform/clients/${client.id}/invoices`, { planId, months, discountGnf: discount, expectedTotalGnf: amounts.amountGnf, ...(discount > 0 ? { discountReason } : {}) }), "Appel de paiement émis.")) { setPlanId(""); setDiscount(0); setDiscountReason(""); }
        }}>
          {remainingPaid && <small>La période payée peut être renouvelée avec la même offre et la même capacité. {owner ? "Pour modifier ces droits immédiatement, utilisez « Changer d'offre » ci-dessus." : "Un autre contrat pourra débuter à la fin de la période payée."}</small>}
          {remainingPaid && !billablePlans.length && <small role="status">L'offre actuelle n'est plus renouvelable à l'identique dans le catalogue.</small>}
          <label>Offre<select required value={plan ? planId : ""} onChange={e => setPlanId(e.target.value)}><option value="">Sélectionner</option>{billablePlans.map(item => <option key={item.id} value={item.id}>{item.name} · {money(item.monthlyPriceGnf)}</option>)}</select></label>
          <label>Périodicité<select value={months} onChange={e => setMonths(Number(e.target.value))}><DurationOptions /></select></label>
          {plan && <details className="saas-disclosure" open={discount > 0 || undefined}><summary>Rabais exceptionnel</summary><div className="saas-stack saas-discount-fields">
            <label>Rabais exceptionnel (GNF)<input type="number" inputMode="numeric" min={0} max={Math.max(0, (beforeManual?.netHtGnf ?? 0) - 1)} step={1} value={discount} onChange={e => setDiscount(Number(e.target.value))} /></label>
            {discount > 0 && <label>Motif du rabais<input required minLength={3} maxLength={250} value={discountReason} onChange={e => setDiscountReason(e.target.value)} /></label>}
            <small>Applicable uniquement à cet appel de paiement.</small>
          </div></details>}
          {amounts && <PricingBreakdown amounts={amounts} />}
          {!client.policy && <p role="alert">Politique commerciale indisponible.</p>}
          <div className="saas-form-footer saas-form-footer--end"><button type="submit" className="saas-primary" disabled={busy || !plan || !validDiscount}>Émettre un appel réel</button></div>
        </form>}
      </section>
      <section className="saas-card saas-contract-card"><h3><ShieldCheck size={16} aria-hidden="true" /> Gestion de la licence</h3>
        {(client.license.canStartTrial ?? client.license.status === "LEGACY") ? <form className="saas-stack" onSubmit={e => { e.preventDefault(); void run(() => saasPost(`/platform/clients/${client.id}/license`, { action: "trial", days: trialDays, maxUsers: trialSeats }), "Essai ouvert."); }}>
          <label>Durée de l'essai (jours)<input required type="number" min={1} max={90} value={trialDays} onChange={e => setTrialDays(Number(e.target.value))} /></label>
          <label>Comptes actifs autorisés<input required type="number" min={1} max={50000} value={trialSeats} onChange={e => setTrialSeats(Number(e.target.value))} /></label>
          <button className="saas-secondary" type="submit" disabled={busy}>Activer un essai</button>
        </form> : <form className="saas-stack" onSubmit={async e => { e.preventDefault(); const action = client.license.status === "SUSPENDED" ? "resume" : "suspend";
          if (await run(() => saasPost(`/platform/clients/${client.id}/license`, { action, reason }), "État de la licence mis à jour.")) setReason("");
        }}>
          <label>Motif de l'action<input required minLength={3} maxLength={250} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <button type="submit" className={client.license.status === "SUSPENDED" ? "saas-primary" : "saas-secondary saas-danger"} disabled={busy}>{client.license.status === "SUSPENDED" ? "Lever la suspension" : "Suspendre la licence"}</button>
          <small>La suspension conserve les données et l'accès au règlement.</small>
        </form>}
      </section>
    </div> : <section className="saas-card saas-stack"><h3>Facturation VIP</h3><strong>{money(0)}</strong><small>Aucun nouvel appel de paiement ne peut être émis pour cette licence.</small></section>}
    <h3>Appels de paiement réels</h3><InvoiceList invoices={client.invoices} platform owner={owner} run={run} busy={busy} />
    {owner && <ArchivedInvoices key={client.id} clientId={client.id} run={run} busy={busy} />}
    {owner && <SaasPaymentSimulationPanel client={client} plans={plans} />}
    {owner && <SaasContractHistory clientId={client.id} />}
    {owner && <Suspense fallback={<p className="saas-muted" role="status">Chargement des documents…</p>}><SaasContractsPanel key={client.id} client={client} /></Suspense>}
    <details className="saas-card saas-disclosure"><summary>Journal des opérations commerciales ({client.events.length})</summary>
      {client.events.map(event => <div className="saas-history-row" key={event.id}><span>{eventLabels[event.action] ?? event.action}{["PLATFORM_COMPANY_ACCESS_CHANGED", "PLATFORM_USER_ACCESS_CHANGED", "CONTRACT_FOLLOWUP_CHANGED"].includes(event.action) && <small className="saas-owner-event-detail">{event.action === "CONTRACT_FOLLOWUP_CHANGED" ? String(event.details.reference ?? "") + " · " + String(event.details.note ?? "") : `${event.details.userName ? String(event.details.userName) + " · " : ""}${event.details.blocked === true ? "Bloqué" : "Blocage levé"} · ${String(event.details.reason ?? "")}`}</small>}{event.action === "CLIENT_ADMIN_PASSWORD_RESET" && <small className="saas-owner-event-detail">{String(event.details.userName ?? "")} · {String(event.details.reason ?? "")} · {Number(event.details.revokedSessions ?? 0)} session(s) révoquée(s)</small>}{event.action === "MODULE_ACCESS_CHANGED" && <small className="saas-owner-event-detail">{String(event.details.module ?? "")} : {event.details.enabled === true ? "Autorisé" : "Masqué"} · {String(event.details.reason ?? "")}</small>}{event.action === "LICENSE_PLAN_CHANGED" && <PlanChangeHistory details={event.details} />}{event.action.startsWith("VIP_") && <small className="saas-owner-event-detail">{String(event.details.reason ?? "")}</small>}{["PAYMENT_TEST_VOIDED", "BILLING_ARCHIVED", "BILLING_RESTORED"].includes(event.action) && <small className="saas-owner-event-detail">{String(event.details.reference ?? "")} · {String(event.details.reason ?? "")}</small>}</span><small>{dateLabel(event.createdAt)}</small></div>)}</details>
  </div>;
}

function PlanChangeHistory({ details }: { details: Record<string, unknown> }) {
  const previous = details.previous as { planName?: string; maxUsers?: number } | undefined;
  const next = details.next as { planName?: string; maxUsers?: number } | undefined;
  return <small className="saas-owner-event-detail">{previous?.planName ?? "—"} ({previous?.maxUsers ?? "—"}) → {next?.planName ?? "—"} ({next?.maxUsers ?? "—"}) · {String(details.reason ?? "")} · Sans facturation rétroactive</small>;
}

function Clients({ plans, run, busy, userKey, owner, initialFollowup = "all", initialSelected }: { plans: Plan[]; run: Run; busy: boolean; userKey: string; owner: boolean; initialFollowup?: Followup; initialSelected?: string }) {
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [followup, setFollowup] = useState<Followup>(initialFollowup);
  const [selected, setSelected] = useState<string | null>(initialSelected ?? null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (selected) detailHeading.current?.focus();
    else selectedButton.current?.focus();
  }, [selected]);
  const clients = useQuery({ queryKey: ["saas", "clients", userKey, query, page, followup], queryFn: ({ signal }) =>
    saasGet<{ items: Client[]; total: number; limit: number }>(`/platform/clients?q=${encodeURIComponent(query)}&page=${page}&followup=${followup}`, signal), retry: false, refetchInterval: 60_000, refetchIntervalInBackground: false });
  const detail = useQuery({ queryKey: ["saas", "client", userKey, selected], queryFn: ({ signal }) => saasGet<ClientDetail>(`/platform/clients/${selected}`, signal), enabled: Boolean(selected), retry: false });
  return <div className={`saas-client-layout${selected ? " has-selection" : ""}`}><section className="saas-card saas-client-index">
    <div className="saas-section-heading"><h2>Entreprises clientes</h2><span className="saas-badge">{clients.data?.total ?? "—"}</span></div>
    <form className="saas-search" role="search" aria-label="Recherche des entreprises" onSubmit={e => { e.preventDefault(); setQuery(search); setPage(1); }}><div className="saas-search-field"><Search size={16} aria-hidden="true" /><input aria-label="Rechercher une entreprise" value={search} onChange={e => setSearch(e.target.value)} placeholder="Entreprise ou identifiant" />{(search || query) && <IconAction icon={X} label="Effacer la recherche" onClick={() => { setSearch(""); setQuery(""); setPage(1); }} />}</div><IconAction icon={Search} label="Rechercher" type="submit" /></form>
    <label className="saas-followup-filter">Suivi commercial<select value={followup} onChange={e => { setFollowup(e.target.value as Followup); setPage(1); setSelected(null); }}>
      <option value="all">Toutes les entreprises</option>
      {owner && <option value="deleted_registrations">Inscriptions supprimées</option>}
      <optgroup label="États des licences"><option value="active">Abonnement actif</option><option value="trial">Essai actif</option><option value="awaiting">En attente de souscription</option><option value="vip">Toutes les entreprises VIP</option><option value="vip_active">VIP actifs</option><option value="vip_paused">VIP en pause</option><option value="suspended">Licences suspendues</option><option value="grace">Délai de grâce</option><option value="expired_blocked">Licences expirées</option></optgroup>
      <optgroup label="Échéances et règlements"><option value="renewal">Échéances à 30 jours</option><option value="renewal_urgent">Échéances dans les 24 h</option><option value="expired">Échéances dépassées</option><option value="pending">Appels à régler</option><option value="declared">Paiements à vérifier</option></optgroup>
    </select></label>
    {clients.isLoading && <p className="saas-muted">Chargement…</p>}{clients.isError && <p role="alert">Impossible de charger la liste.</p>}
    <div className="saas-client-list">{clients.data?.items.map(client => <button type="button" key={client.id} disabled={!client.manageable} aria-pressed={selected === client.id} onClick={event => { selectedButton.current = event.currentTarget; setSelected(client.id); }} className={`saas-client-row ${selected === client.id ? "is-selected" : ""}`}>
      <div className="saas-client-icon"><Building2 size={16} aria-hidden="true" /></div><div className="saas-client-copy"><strong>{client.name}</strong><small>{client.slug} · {client.activeUsers} comptes</small><Status status={client.registrationDeletedAt ? "SUSPENDED" : client.license.status} label={client.registrationDeletedAt ? "Inscription supprimée" : client.manageable ? licenseDisplayLabel(client.license) : "Propriétaire · protégé"} />{client.platformBlocked && !client.registrationDeletedAt && <small className="saas-badge saas-badge--suspended"><LockKeyhole size={12} aria-hidden="true" /> Accès plateforme bloqué</small>}{client.manageable && !client.registrationDeletedAt && client.license.reminder && <small className="saas-reminder"><CalendarClock size={13} aria-hidden="true" />{client.license.reminder.days > 0 ? `Échéance dans ${client.license.reminder.days} j` : "Échéance dépassée"}</small>}</div><ChevronRight className="saas-client-chevron" size={16} aria-hidden="true" />
    </button>)}</div>
    {clients.data && clients.data.items.length === 0 && <p className="saas-empty">Aucune entreprise trouvée.</p>}
    {clients.data && <div className="saas-pagination"><small>Page {page} / {Math.max(1, Math.ceil(clients.data.total / clients.data.limit))}</small><div className="saas-actions"><IconAction icon={ChevronLeft} label="Page précédente" disabled={page <= 1} onClick={() => setPage(p => p - 1)} /><IconAction icon={ChevronRight} label="Page suivante" disabled={page * clients.data.limit >= clients.data.total} onClick={() => setPage(p => p + 1)} /></div></div>}
  </section><section className="saas-client-detail">{!selected ? <div className="saas-card saas-empty"><Building2 size={24} /><p>Sélectionnez une entreprise pour gérer son contrat.</p></div> : <>
    <div className="saas-card saas-section-heading saas-client-heading"><div className="saas-client-heading-title"><IconAction icon={ArrowLeft} label="Retour aux entreprises" onClick={() => setSelected(null)} /><h2 ref={detailHeading} tabIndex={-1}>{detail.data?.name ?? "Entreprise sélectionnée"}</h2></div></div>
    {detail.isLoading && <p>Chargement…</p>}{detail.isError && <p role="alert">Impossible de charger cette entreprise.</p>}
    {detail.data && <ClientContract key={detail.data.id} client={detail.data} plans={plans} run={run} busy={busy} owner={owner} onPurged={() => { setSelected(null); setPage(1); }} />}
  </>}</section></div>;
}

type CommercialSection = "mine" | "strategy" | "supervision" | "maintenance" | "modules" | "alerts" | "crm" | "finance" | "clients" | "plans" | "contracts" | "security" | "configuration" | "compliance";
const ownerSections = new Set<CommercialSection>(["strategy", "supervision", "maintenance", "modules", "contracts", "security", "configuration", "compliance"]);
const commercialSections = new Set<CommercialSection>(["mine", "alerts", "crm", "finance", "clients", "plans"]);

function CommercialNavigation({ active, owner, unread, unavailable, onSelect }: {
  active: CommercialSection; owner: boolean; unread: number | undefined; unavailable: boolean;
  onSelect: (section: CommercialSection) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const menuId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const sections: { id: CommercialSection; label: string; icon: LucideIcon }[] = [
    { id: "mine", label: owner ? "Vue d'ensemble" : "Mon abonnement", icon: owner ? LayoutDashboard : Wallet },

    { id: "alerts", label: "Notifications", icon: Bell },
    { id: "crm", label: "Relation client", icon: Users },
    { id: "finance", label: "Finances", icon: Receipt },
    { id: "clients", label: "Entreprises", icon: Building2 },
    { id: "plans", label: "Offres", icon: CreditCard },
    ...(owner ? [
      { id: "contracts" as const, label: "Renouvellements", icon: CalendarClock },
      { id: "strategy" as const, label: "Pilotage stratégique", icon: TrendingUp },
      { id: "modules" as const, label: "Accès aux modules", icon: LockKeyhole },
      { id: "supervision" as const, label: "Supervision", icon: Activity },
      { id: "security" as const, label: "Sécurité", icon: ShieldCheck },
      { id: "maintenance" as const, label: "Maintenance", icon: Wrench },
      { id: "configuration" as const, label: "Configuration", icon: Settings2 },
      { id: "compliance" as const, label: "Conformité", icon: FileText },
    ] : []),
  ];
  const current = sections.find(section => section.id === active) ?? sections[0]!;
  const CurrentIcon = current.icon;
  const notificationLabel = unavailable ? "Notifications commerciales indisponibles" : unread !== undefined ? `Notifications commerciales : ${unread} non lues` : "Notifications commerciales";
  const indicator = <>{unread !== undefined && unread > 0 && <span className="saas-alerts-tab-count" aria-hidden="true">{unread > 99 ? "99+" : unread}</span>}{unavailable && <CircleAlert className="saas-commercial-nav-warning" size={13} aria-hidden="true" />}</>;

  function choose(section: CommercialSection) {
    onSelect(section);
    setExpanded(false);
    // On compact screens the selected row becomes hidden; keep keyboard focus on the visible switcher.
    if (toggleRef.current?.getClientRects().length) toggleRef.current.focus();
  }

  return <nav className="saas-commercial-nav" aria-label={owner ? "Navigation propriétaire" : "Gestion commerciale"} onKeyDown={event => {
    if (event.key === "Escape" && expanded && toggleRef.current?.getClientRects().length) {
      event.preventDefault(); setExpanded(false); toggleRef.current.focus();
    }
  }}>
    <button className="saas-commercial-nav-toggle" type="button" ref={toggleRef} aria-expanded={expanded} aria-controls={menuId}
      aria-label={`Navigation commerciale : ${current.label}. ${notificationLabel}`} onClick={() => setExpanded(value => !value)}>
      <CurrentIcon className="saas-commercial-nav-icon" size={16} aria-hidden="true" /><span className="saas-commercial-nav-label">{current.label}</span>{indicator}<ChevronDown className="saas-commercial-nav-chevron" size={15} aria-hidden="true" />
    </button>
    <ul id={menuId} className={`saas-commercial-nav-list${expanded ? " is-expanded" : ""}`}>
      {sections.map(({ id, label, icon: Icon }) => <li key={id}>
        <button type="button" className={`saas-commercial-nav-item${active === id ? " active" : ""}`} aria-pressed={active === id}
          aria-label={id === "alerts" ? notificationLabel : undefined} title={id === "alerts" ? notificationLabel : label} onClick={() => choose(id)}>
          <Icon className="saas-commercial-nav-icon" size={16} aria-hidden="true" /><span className="saas-commercial-nav-label">{label}</span>{id === "alerts" && indicator}
        </button>
      </li>)}
    </ul>
  </nav>;
}

export default function SaasPage({ standalone = false }: { standalone?: boolean }) {
  const { user, logout } = useAuth();
  const { settings } = useTenantSettings();
  const account = useSaasAccount();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requestedSection = params.get("section") as CommercialSection | null;
  const tab: CommercialSection = requestedSection && account.data?.operator && (commercialSections.has(requestedSection) || (account.data.owner && ownerSections.has(requestedSection))) ? requestedSection : "mine";
  function setTab(section: CommercialSection) {
    if (section === tab) return;
    setParams(section === "mine" ? {} : { section }, { replace: false });
  }
  const [alertFilters, setAlertFilters] = useState<AlertFilters>(defaultAlertFilters);
  const [alertTarget, setAlertTarget] = useState<AlertTarget | null>(null);
  const [clientFollowup, setClientFollowup] = useState<Followup>("all");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const userKey = `${user?.tenantId}:${user?.id}`;
  const alerts = useCommercialAlerts(userKey, Boolean(account.data?.operator && user && !user.mustChangePassword), tab === "alerts" ? alertFilters : null);
  function openAlertTarget(target: AlertTarget) {
    if (target.area === "storage" && !account.data?.owner) return;
    setAlertTarget(target);
    if (target.area === "clients") { setClientFollowup("all"); setTab("clients"); }
    else if (target.area === "contracts") setTab("contracts");
    else if (target.area === "storage") setTab("supervision");
    else setTab("crm");
  }
  const invoices = useQuery({ queryKey: ["saas", "invoices", userKey], queryFn: ({ signal }) => saasGet<Invoice[]>("/invoices", signal),
    enabled: Boolean(account.data?.admin && !account.data.owner && tab === "mine"), retry: false });
  const plans = useQuery({ queryKey: ["saas", "plans", userKey], queryFn: ({ signal }) => saasGet<Plan[]>("/platform/plans", signal),
    enabled: Boolean(account.data?.operator && (tab === "clients" || tab === "plans")), retry: false });
  const run: Run = async (action, text) => {
    if (busy) return false;
    setBusy(true); setNotice(null);
    try { await action(); setNotice({ error: false, text }); await client.invalidateQueries({ queryKey: ["saas"] }); return true; }
    catch (error) {
      const response = (error as { response?: { status?: number; data?: { error?: { message?: string } } } })?.response;
      if (response?.status === 409) await client.invalidateQueries({ queryKey: ["saas"] });
      const message = response?.data?.error?.message;
      setNotice({ error: true, text: message ?? "Impossible d'effectuer cette opération. Veuillez réessayer." }); return false;
    } finally { setBusy(false); }
  };
  const currentInvoices = (invoices.data ?? []).filter(invoice => invoice.status === "PENDING" || invoice.status === "DECLARED");
  const currentInvoiceRef = useRef<HTMLElement>(null);
  const previousInvoice = useRef<string | null | undefined>(undefined);
  const currentInvoiceId = currentInvoices[0]?.id ?? null;
  useEffect(() => {
    if (!invoices.isSuccess) return;
    if (previousInvoice.current === null && currentInvoiceId && currentInvoiceRef.current) {
      currentInvoiceRef.current.scrollIntoView({ block: "start", behavior: "auto" });
      currentInvoiceRef.current.focus({ preventScroll: true });
    }
    previousInvoice.current = currentInvoiceId;
  }, [invoices.isSuccess, currentInvoiceId, userKey]);
  const pastInvoices = (invoices.data ?? []).filter(invoice => invoice.status !== "PENDING" && invoice.status !== "DECLARED");
  const Container = standalone ? "main" : "section";
  const isCustomer = Boolean(account.data && !account.data.owner && !account.data.operator);
  return <Container className={`saas-page${standalone ? " saas-page--standalone" : ""}${account.data?.owner ? " saas-page--owner" : isCustomer ? " saas-page--customer" : ""}`} style={standalone && settings && !isCustomer ? appearanceVariables(settings.branding) : undefined} aria-label={account.data?.operator ? "Administration SaaS" : "Abonnement"}>
    {standalone && <header className="saas-header"><div className="saas-header-title">{isCustomer ? <span className="saas-customer-brand"><img src={mascot} alt="RH Plateforme" /></span> : <div className="saas-header-icon">{account.data?.owner ? <ShieldCheck size={16} aria-hidden="true" /> : <CreditCard size={16} aria-hidden="true" />}</div>}<div><h1>{account.data?.owner ? "Espace propriétaire" : "Abonnement"}</h1><small>{account.data?.owner ? (account.data.platform?.displayName ?? "RH Plateforme") + " | " + (user?.fullName ?? "") : account.data?.tenant.name ?? "Plateforme RH"}</small></div></div>
      <div className="saas-owner-header-actions"><IconAction icon={ShieldCheck} label="Confidentialite et donnees personnelles" onClick={() => navigate("/confidentialite")} />{account.data?.owner && <IconAction icon={KeyRound} label="Modifier le mot de passe" onClick={() => navigate("/change-password")} />}<IconAction icon={LogOut} label="Déconnexion" onClick={() => void logout()} /></div></header>}
    <div className="saas-content">
      {isCustomer && !standalone && <header className="saas-customer-heading"><span className="saas-customer-brand"><img src={mascot} alt="RH Plateforme" /></span><div><h2>Mon abonnement</h2><small>{account.data?.tenant.name}</small></div></header>}
      {account.isLoading ? <div className="saas-card saas-empty" role="status">Chargement de l'abonnement…</div> : account.isError || !account.data ? <div className="saas-card saas-empty"><p>Informations d'abonnement indisponibles.</p><button className="saas-secondary" onClick={() => void account.refetch()}><RefreshCw size={16} aria-hidden="true" /> Réessayer</button></div> : <>
        {account.data.license.blocked && <div className="saas-alert" role="status"><CircleAlert size={16} aria-hidden="true" /><div><strong>{account.data.license.kind === "VIP" ? "Accès VIP en pause" : account.data.license.awaitingSubscription && account.data.license.status !== "SUSPENDED" ? "Activez votre abonnement" : "Accès métier suspendu"}</strong><p>Vos données sont conservées. {account.data.license.kind === "VIP" ? "Aucun paiement n'est requis. Contactez le propriétaire de la plateforme pour demander une réactivation." : account.data.admin ? account.data.license.awaitingSubscription && account.data.license.status !== "SUSPENDED" ? (account.data.selfService ? "Choisissez une offre ou contactez votre fournisseur pour demander un essai." : "Contactez votre fournisseur pour obtenir une offre ou demander un essai.") : "Régularisez l'abonnement auprès de votre fournisseur." : "Contactez l'administrateur de votre entreprise."}</p></div></div>}
        <div className={`saas-workspace${account.data.operator ? " saas-workspace--operator" : ""}`}>
        {account.data.operator && <CommercialNavigation active={tab} owner={Boolean(account.data.owner)} unread={alerts.data?.unread} unavailable={alerts.isError} onSelect={section => {
          if (section === "crm" || section === "clients" || section === "contracts" || section === "supervision") setAlertTarget(null);
          if (section === "clients") setClientFollowup("all");
          setTab(section);
        }} />}
        <div className="saas-workspace-content">
        {account.data.owner && tab === "mine" && <section className="saas-owner-welcome">
          <div className="saas-section-heading"><div><h2>Tableau de bord propriétaire</h2><small>Vue consolidée de votre plateforme RH</small></div><Status status="ACTIVE" label="Espace privé" /></div>
          <div className="saas-owner-shortcuts">{([
            { section: "clients", label: "Entreprises", icon: Building2 },
            { section: "alerts", label: "Notifications", icon: Bell },
            { section: "contracts", label: "Renouvellements", icon: CalendarClock },
            { section: "modules", label: "Accès aux modules", icon: LockKeyhole },
            { section: "supervision", label: "Supervision", icon: Activity },
            { section: "security", label: "Sécurité", icon: ShieldCheck },
          ] as const).map(({ section, label, icon: Icon }) => <button key={section} type="button" title={label} onClick={() => { if (section === "clients") { setAlertTarget(null); setClientFollowup("all"); } setTab(section); }}><span className="saas-stat-icon"><Icon size={16}/></span><span>{label}</span>{section === "alerts" && (alerts.data?.unread ?? 0) > 0 ? <span className="saas-alerts-tab-count">{alerts.data!.unread > 99 ? "99+" : alerts.data!.unread}</span> : <ChevronRight size={14} aria-hidden="true"/>}</button>)}</div>
        </section>}
        {account.data.operator && tab === "mine" && <CommercialSummary userKey={userKey} onFollowup={followup => { setAlertTarget(null); setClientFollowup(followup); setTab("clients"); }} />}
        {notice && <div role={notice.error ? "alert" : "status"} className={`saas-notice ${notice.error ? "is-error" : ""}`}><span className="saas-notice-text">{notice.error ? <CircleAlert size={16} aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />}{notice.text}</span><IconAction icon={X} label="Fermer le message" onClick={() => setNotice(null)} /></div>}
        {tab === "mine" && account.data.owner ? <section className="saas-card saas-stack">
          <div className="saas-section-heading"><h2>Compte propriétaire</h2><Status status="ACTIVE" label="Espace interne · hors facturation" /></div>
          <div className="saas-invoice-meta"><ShieldCheck size={16} aria-hidden="true" /><span>{user?.fullName} · {user?.email}</span></div>
          <details className="saas-disclosure"><summary>Identifiants techniques du compte</summary><p>Entreprise : <code>{account.data.tenant.id}</code></p><p>Compte : <code>{user?.id}</code></p></details>
        </section> : tab === "mine" || !account.data.operator ? <div className="saas-stack">
          {account.data.operator && <h2>Mon abonnement</h2>}
          <LicenseCards license={account.data.license} activeUsers={account.data.activeUsers} />
          {account.data.license.kind === "VIP" && !account.data.license.blocked && <section className="saas-card saas-stack"><div className="saas-section-heading"><h2>Accès VIP</h2><strong>{money(0)}</strong></div><small>Votre entreprise dispose d'un accès gratuit sans échéance. Aucun règlement ni renouvellement n'est nécessaire.</small></section>}
          {account.data.license.kind !== "VIP" && account.data.admin && invoices.isSuccess && currentInvoices.length > 0 && <section className="saas-customer-current saas-stack" aria-label="Règlement en cours" ref={currentInvoiceRef} tabIndex={-1}>
            <div className="saas-section-heading"><h2>{isCustomer && <Wallet size={18} aria-hidden="true"/>} Règlement en cours</h2><span className="saas-muted">GNF</span></div>
            <InvoiceList invoices={currentInvoices} platform={false} orangeMoney={account.data.orangeMoney} paymentInstructions={account.data.paymentInstructions} run={run} busy={busy} />
          </section>}
          {account.data.license.kind !== "VIP" && account.data.selfService && account.data.admin && invoices.isSuccess && <SubscriptionOffers userKey={userKey} invoices={invoices.data} activeUsers={account.data.activeUsers} run={run} busy={busy} />}
          {account.data.admin && !account.data.operator && <Suspense fallback={<p role="status" className="saas-muted">Chargement du stockage.</p>}><SaasStorageExtensionsCustomer key={`${userKey}:${params.get("storage") === "1"}`} userKey={userKey} focusStorage={params.get("storage") === "1"}/></Suspense>}
          {account.data.admin && <section className="saas-customer-history saas-stack" aria-label="Historique des paiements">
            <div className="saas-section-heading"><h2>{isCustomer && <Receipt size={18} aria-hidden="true"/>} Historique des paiements</h2><small>{pastInvoices.length} document(s)</small></div>
            {invoices.isLoading ? <p role="status">Chargement…</p> : invoices.isError ? <div className="saas-card"><p role="alert">Impossible de charger les appels de paiement.</p><button className="saas-secondary" type="button" onClick={() => void invoices.refetch()}>Réessayer</button></div>
              : <InvoiceList invoices={pastInvoices} platform={false} orangeMoney={account.data.orangeMoney} paymentInstructions={account.data.paymentInstructions} run={run} busy={busy} />}
          </section>}
          <div className="saas-customer-help">
            {account.data.license.kind !== "VIP" && account.data.admin && account.data.paymentInstructions && <details className="saas-card saas-disclosure"><summary>Autres modalités de règlement</summary><p className="saas-payment-instructions">{account.data.paymentInstructions}</p></details>}
            {account.data.supportContact && <section className="saas-card"><h3>Contact commercial</h3><p>{account.data.supportContact}</p></section>}
          </div>
          {account.data.admin && !account.data.operator && <Suspense fallback={<p className="saas-muted" role="status">Chargement des documents…</p>}><SaasCustomerContracts key={userKey} userKey={userKey} /></Suspense>}
          {account.data.admin && account.data.supportEnabled && <Suspense fallback={<p className="saas-muted" role="status">Chargement de l'assistance.</p>}><SaasCustomerSupportLauncher userKey={userKey} /></Suspense>}
          {!account.data.owner && <Suspense fallback={null}><SaasServiceBulletin userKey={userKey} /></Suspense>}
          {!account.data.operator && account.data.platform && <Suspense fallback={null}><SaasCustomerPlatformInfo platform={account.data.platform} userKey={userKey} /></Suspense>}
          {!account.data.operator && <button type="button" className="saas-secondary" onClick={() => navigate("/confidentialite")}><ShieldCheck size={15} aria-hidden="true" /> Confidentialité et données personnelles</button>}
          {account.data.admin && account.data.license.status === "LEGACY" && <details className="saas-card saas-disclosure"><summary>Identifiants techniques du compte</summary><p>Entreprise : <code>{account.data.tenant.id}</code></p><p>Compte : <code>{user?.id}</code></p></details>}
        </div> : tab === "compliance" && account.data.owner && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement de la conformite.</p>}><SaasCompliancePanel key={userKey} userKey={userKey} onConfiguration={() => setTab("configuration")} /></Suspense> : tab === "configuration" && account.data.owner && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement de la configuration.</p>}><SaasConfigurationPanel key={userKey} userKey={userKey} onOffers={() => setTab("plans")} /></Suspense> : tab === "contracts" && account.data.owner && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement du suivi contractuel.</p>}><SaasContractRenewalsPanel key={alertTarget?.area === "contracts" ? alertTarget.id : "contracts"} userKey={userKey} initialFocus={alertTarget?.area === "contracts" ? alertTarget.id : undefined} onCompany={id => openAlertTarget({ area: "clients", id })} /></Suspense> : tab === "modules" && account.data.owner && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement des accès.</p>}><SaasModuleAccessPanel userKey={userKey} /></Suspense> : tab === "maintenance" && account.data.owner && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement de la maintenance.</p>}><SaasMaintenancePanel userKey={userKey} onTicket={id => openAlertTarget({ area: "support", id })} /></Suspense> : tab === "security" && account.data.owner && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement de la sécurité.</p>}><SaasSecurityPanel userKey={userKey} onCompany={id => openAlertTarget({ area: "clients", id })} /></Suspense> : tab === "supervision" && account.data.owner && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement de la supervision.</p>}><SaasSupervisionPanel key={alertTarget?.area === "storage" ? `storage:${alertTarget.id}` : "supervision"} userKey={userKey} initialStorageCompanyId={alertTarget?.area === "storage" ? alertTarget.id : undefined} onCompany={id => openAlertTarget({ area: "clients", id })} /></Suspense> : tab === "strategy" && account.data.owner && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement du pilotage.</p>}><SaasStrategyPanel userKey={userKey} onFinance={() => setTab("finance")} onAlerts={() => { setAlertFilters({ ...defaultAlertFilters, kind: "PAYMENT" }); setTab("alerts"); }} onCompany={id => openAlertTarget({ area: "clients", id })} /></Suspense> : tab === "alerts" && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement des notifications.</p>}><SaasAlertsPanel query={alerts} filters={alertFilters} onFilter={setAlertFilters} openTarget={openAlertTarget} owner={Boolean(account.data.owner)} /></Suspense> : tab === "crm" && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement du CRM.</p>}><SaasCrmPanel userKey={userKey} initialTarget={alertTarget && (alertTarget.area === "relationships" || alertTarget.area === "support") ? alertTarget : null} /></Suspense> : tab === "finance" && account.data.operator ? <Suspense fallback={<p className="saas-card" role="status">Chargement des finances.</p>}><SaasFinancePanel userKey={userKey} owner={Boolean(account.data.owner)} run={run} mutating={busy} onRenewals={() => { setAlertTarget(null); setClientFollowup("renewal"); setTab("clients"); }} onPromotions={() => { setAlertTarget(null); setTab("plans"); }} onRetention={() => { setAlertTarget(null); setTab("crm"); }} onCompany={id => openAlertTarget({ area: "clients", id })} /></Suspense> : plans.isError ? <p role="alert">Impossible de charger le catalogue des offres.</p> : plans.isLoading ? <p>Chargement…</p> :
          tab === "plans" ? <div className="saas-stack"><CommercialRulesPanel userKey={userKey} run={run} busy={busy} /><Plans plans={plans.data ?? []} run={run} busy={busy} /></div> : <Clients plans={plans.data ?? []} run={run} busy={busy} userKey={userKey} owner={Boolean(account.data.owner)} initialFollowup={clientFollowup} initialSelected={alertTarget?.area === "clients" ? alertTarget.id : undefined} />}
        </div>
        </div>
      </>}
    </div>
  </Container>;
}
