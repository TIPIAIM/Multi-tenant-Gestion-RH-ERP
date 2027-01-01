import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Cloud, Database, Download, Gift, HardDrive, Pencil, Plus, Receipt, RefreshCw, X } from "lucide-react";
import { api } from "../../lib/api";
import { dateLabel, money, newPaymentLabels, saasGet, saasPatch, saasPost } from "../../features/saas/saas-api";
import { CrmBadge, CrmIcon, CrmLoad, CrmNotice, CrmPageNav, CrmSearch } from "./SaasCrmUi";
import { CompanyPicker, type StorageCompany } from "./SaasStorageManagementPanel";
import "./saas-storage-extensions.css";

type Capacity = { mongoMiB: number | null; cloudMiB: number | null };
type OfferInput = { name: string; description: string; mongoMiB: number; cloudMiB: number; months: number; priceHtGnf: number; active: boolean };
type Fiscal = { priceHtGnf: number; vatGnf: number; amountGnf: number; taxRateBps: number };
type Offer = OfferInput & Fiscal & { id: string; revision: number };
type Status = "PENDING" | "DECLARED" | "PAID" | "GRANTED" | "CANCELLED";
type Order = Omit<OfferInput, "description" | "active"> & Fiscal & { id: string; tenantId: string; clientName: string; reference: string; status: Status; active: boolean; revision: number; startsAt?: string; endsAt?: string; createdAt: string; paymentMethod?: keyof typeof newPaymentLabels; paymentProvider?: string; paymentReference?: string; paymentDate?: string; reason?: string };
type Page = { items: Order[]; total: number; page: number; limit: number };
type Catalogue = { enabled: boolean; vip: boolean; offers: Offer[]; quota: Capacity | null; base: Capacity | null; commercialExtra: { mongoMiB: number; cloudMiB: number }; paymentInstructions: string };
type Summary = { year: number; paid: { count: number; amountGnf: number; priceHtGnf: number; vatGnf: number }; pending: { count: number; amountGnf: number }; activePaid: number; activeGrants: number };
const root = "/storage-extensions";
const ownerRoot = "/platform" + root;
const labels: Record<Status, string> = { PENDING: "À régler", DECLARED: "À vérifier", PAID: "Réglée", GRANTED: "Offerte", CANCELLED: "Annulée" };
const format = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
const volume = (mib: number | null | undefined) => mib == null ? "Sans plafond" : mib >= 1024 ? format.format(mib / 1024) + " Gio" : format.format(mib) + " Mio";
const integer = (s: string, min: number, max: number) => /^\d+$/.test(s) && Number(s) >= min && Number(s) <= max;
const today = () => new Date().toISOString().slice(0, 10);
const textError = (error: unknown) => {
  const data = (error as { response?: { data?: { message?: string; error?: { message?: string } } } })?.response?.data;
  return data?.error?.message || data?.message || "L'opération n'a pas abouti. Actualisez et réessayez.";
};
function useExtensionAction() {
  const client = useQueryClient();
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);
  const action = useMutation({
    mutationFn: ({ run }: { run: () => Promise<unknown>; message: string; done?: () => void }) => run(),
    onSuccess: (_data, { message, done }) => {
      setNotice({ error: false, text: message }); done?.();
      for (const queryKey of [["storage-extensions"], ["storage-company-quota"], ["storage-quota-alerts"], ["saas-resource-usage"], ["saas", "alerts"], ["saas", "finance"]]) void client.invalidateQueries({ queryKey });
    },
    onError: error => setNotice({ error: true, text: textError(error) }),
  });
  return { busy: action.isPending, notice, clear: () => setNotice(null), run: (run: () => Promise<unknown>, message: string, done?: () => void) => { setNotice(null); action.mutate({ run, message, done }); } };
}
async function downloadOrder(order: Order, owner: boolean) {
  const response = await api.get<Blob>("/saas" + (owner ? ownerRoot : root) + "/orders/" + order.id + "/document", { responseType: "blob" });
  const url = URL.createObjectURL(response.data), link = document.createElement("a");
  link.href = url; link.download = "stockage-" + order.reference + ".pdf"; document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
function Capacities({ data, plus = false }: { data: Capacity; plus?: boolean }) {
  return <div className="extension-capacities"><span><Database size={15} aria-hidden="true"/><small>MongoDB</small><strong>{plus && data.mongoMiB !== null ? "+" : ""}{volume(data.mongoMiB)}</strong></span><span><Cloud size={15} aria-hidden="true"/><small>Cloudinary</small><strong>{plus && data.cloudMiB !== null ? "+" : ""}{volume(data.cloudMiB)}</strong></span></div>;
}
function Price({ data }: { data: Fiscal }) {
  return <dl className="extension-price"><div><dt>HT</dt><dd>{money(data.priceHtGnf)}</dd></div><div><dt>TVA ({data.taxRateBps / 100} %)</dt><dd>{money(data.vatGnf)}</dd></div><div><dt>TTC</dt><dd>{money(data.amountGnf)}</dd></div></dl>;
}
export function StorageRevenueSummary({ userKey, year = new Date().getUTCFullYear(), subscriptionTotals }: { userKey: string; year?: number; subscriptionTotals?: { amountGnf: number; htGnf: number; vatGnf: number; unallocatedGnf: number } }) {
  const q = useQuery({ queryKey: ["storage-extensions", "summary", userKey, year], queryFn: ({ signal }) => saasGet<Summary>(ownerRoot + "/summary?year=" + year, signal), retry: false, staleTime: 30_000 });
  return <section className="saas-card extension-section" aria-label="Revenus des extensions de stockage">
    <div className="extension-heading"><h3><HardDrive size={17}/> Extensions de stockage · {year}</h3><CrmIcon icon={RefreshCw} label="Actualiser les revenus du stockage" onClick={() => void q.refetch()} disabled={q.isFetching}/></div>
    <CrmLoad loading={q.isPending} failed={q.isError} retry={() => void q.refetch()}>{q.data && <>
      <div className="extension-metrics"><div><small>Encaissements TTC</small><strong>{money(q.data.paid.amountGnf)}</strong></div><div><small>Revenus HT</small><strong>{money(q.data.paid.priceHtGnf)}</strong></div><div><small>TVA</small><strong>{money(q.data.paid.vatGnf)}</strong></div><div><small>En attente (toutes années)</small><strong>{money(q.data.pending.amountGnf)}</strong></div></div>
      <div className="extension-meta"><CrmBadge label={q.data.paid.count + " règlement(s) confirmé(s)"} tone="success"/><CrmBadge label={q.data.activePaid + " extension(s) payante(s) active(s)"}/><CrmBadge label={q.data.activeGrants + " attribution(s) gratuite(s) active(s)"}/></div>
      <small className="saas-muted">Encaissements de stockage distincts des abonnements et de leur MRR. Attributions gratuites hors chiffre d'affaires.</small>
      {subscriptionTotals && <div className="extension-section extension-consolidated"><h4>Encaissements consolidés · abonnements + stockage</h4><div className="extension-metrics"><div><small>Total TTC</small><strong>{money(subscriptionTotals.amountGnf + q.data.paid.amountGnf)}</strong></div><div><small>HT ventilé</small><strong>{money(subscriptionTotals.htGnf + q.data.paid.priceHtGnf)}</strong></div><div><small>TVA ventilée</small><strong>{money(subscriptionTotals.vatGnf + q.data.paid.vatGnf)}</strong></div><div><small>Non ventilé</small><strong>{money(subscriptionTotals.unallocatedGnf)}</strong></div></div></div>}
    </>}</CrmLoad>
  </section>;
}

function OfferForm({ initial, busy, close, save }: { initial?: Offer; busy: boolean; close: () => void; save: (input: OfferInput) => void }) {
  const [name, setName] = useState(initial?.name ?? ""), [description, setDescription] = useState(initial?.description ?? "");
  const [mongo, setMongo] = useState(String(initial?.mongoMiB ?? 0)), [cloud, setCloud] = useState(String(initial?.cloudMiB ?? 0)), [months, setMonths] = useState(String(initial?.months ?? 1)), [price, setPrice] = useState(String(initial?.priceHtGnf ?? "")), [active, setActive] = useState(initial?.active ?? true);
  const valid = name.trim().length >= 2 && integer(mongo,0,1048576) && integer(cloud,0,1048576) && Number(mongo)+Number(cloud)>0 && integer(months,1,12) && integer(price,1,1000000000);
  const vat = Math.round(Number(price || 0) * 0.18);
  return <form className="saas-card storage-form extension-form" onSubmit={e => { e.preventDefault(); if (valid && !busy) save({ name: name.trim(), description: description.trim(), mongoMiB: Number(mongo), cloudMiB: Number(cloud), months: Number(months), priceHtGnf: Number(price), active }); }}>
    <div className="extension-heading"><h3>{initial ? "Modifier l'offre" : "Nouvelle offre de stockage"}</h3><CrmIcon icon={X} label="Fermer le formulaire" onClick={close} disabled={busy}/></div>
    <label>Nom<input required minLength={2} maxLength={80} value={name} onChange={e => setName(e.target.value)} disabled={busy}/></label>
    <label>Description<textarea rows={2} maxLength={300} value={description} onChange={e => setDescription(e.target.value)} disabled={busy}/></label>
    <div className="extension-form-grid"><label>MongoDB supplémentaire (Mio)<input type="number" required min="0" max="1048576" step="1" value={mongo} onChange={e => setMongo(e.target.value)} disabled={busy}/></label><label>Cloudinary supplémentaire (Mio)<input type="number" required min="0" max="1048576" step="1" value={cloud} onChange={e => setCloud(e.target.value)} disabled={busy}/></label><label>Durée (mois)<input required type="number" min="1" max="12" step="1" value={months} onChange={e => setMonths(e.target.value)} disabled={busy}/></label><label>Prix HT pour toute la durée (GNF)<input required type="number" min="1" max="1000000000" step="1" inputMode="numeric" value={price} onChange={e => setPrice(e.target.value)} disabled={busy}/></label></div>
    <small>1 Gio = 1 024 Mio. Prix total de l'extension, hors abonnement.</small>
    {integer(price,1,1000000000) && <Price data={{ priceHtGnf: Number(price), taxRateBps: 1800, vatGnf: vat, amountGnf: Number(price)+vat }}/>}
    <label className="storage-check"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} disabled={busy}/> Disponible au catalogue client</label>
    <div className="extension-actions"><button type="button" className="saas-secondary" onClick={close} disabled={busy}>Annuler</button><button type="submit" className="saas-primary" disabled={!valid||busy}><Check size={15}/> {busy ? "Enregistrement…" : "Enregistrer"}</button></div>
  </form>;
}
function OfferCard({ offer, owner, action, busy }: { offer: Offer; owner: boolean; action: () => void; busy: boolean }) {
  return <article className="saas-card extension-section extension-offer"><div className="extension-heading"><h3>{offer.name}</h3>{owner && <CrmBadge label={offer.active ? "Active" : "Désactivée"} tone={offer.active ? "success" : "neutral"}/>}</div>
    {offer.description && <p>{offer.description}</p>}<Capacities data={offer} plus/><small>Durée : {offer.months} mois</small><Price data={offer}/>
    <button type="button" className={owner ? "saas-secondary" : "saas-primary"} onClick={action} disabled={busy}>{owner ? <Pencil size={15}/> : <Plus size={15}/>} {owner ? "Modifier" : "Souscrire"}</button>
  </article>;
}

type OrderAction = "declare" | "confirm" | "cancel";
function OrderForm({ order, kind, busy, close, submit }: { order: Order; kind: OrderAction; busy: boolean; close: () => void; submit: (body: unknown) => void }) {
  const [method, setMethod] = useState<keyof typeof newPaymentLabels>(order.paymentMethod ?? "MOBILE_MONEY"), [provider, setProvider] = useState(order.paymentProvider ?? ""), [reference, setReference] = useState(order.paymentReference ?? ""), [paymentDate,setPaymentDate] = useState(order.paymentDate?.slice(0,10) ?? today()), [amount,setAmount] = useState(String(order.amountGnf)), [verified,setVerified] = useState(false), [reason,setReason] = useState("");
  const valid = kind === "cancel" ? reason.trim().length >= 5 : reference.trim().length >= 3 && !!paymentDate && paymentDate <= today() && integer(amount,1,1180000000) && Number(amount)===order.amountGnf && (kind === "confirm" ? verified : provider.trim().length >= 2);
  const submitForm = (e: FormEvent) => { e.preventDefault(); if (!valid || busy) return;
    const payment = { revision: order.revision, reference: reference.trim(), paymentDate, amountGnf: Number(amount) };
    submit(kind === "cancel" ? { revision: order.revision, reason: reason.trim() } : kind === "confirm" ? { ...payment, verified: true } : { ...payment, method, provider: provider.trim() });
  };
  return <form className="storage-form extension-form extension-order-form" onSubmit={submitForm}>
    <div className="extension-heading"><h4>{kind === "declare" ? "Déclarer le règlement" : kind === "confirm" ? "Vérifier et activer" : "Annuler la commande"}</h4><CrmIcon icon={X} label="Fermer" onClick={close} disabled={busy}/></div>
    {kind === "cancel" ? <><label>Motif<textarea minLength={5} maxLength={300} required rows={2} value={reason} onChange={e => setReason(e.target.value)} disabled={busy}/></label>{order.status === "DECLARED" && <p role="alert" className="saas-muted">Vérifiez le règlement déclaré et sa régularisation avant d'annuler.</p>}</> : <>
      {kind === "declare" ? <div className="extension-form-grid"><label>Mode de règlement<select value={method} onChange={e => setMethod(e.target.value as keyof typeof newPaymentLabels)} disabled={busy}>{Object.entries(newPaymentLabels).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label><label>Opérateur ou banque<input required minLength={2} maxLength={80} value={provider} onChange={e => setProvider(e.target.value)} disabled={busy}/></label></div> : <p>{order.paymentMethod && newPaymentLabels[order.paymentMethod]} · {order.paymentProvider}</p>}
      <div className="extension-form-grid"><label>Référence de transaction<input required minLength={3} maxLength={120} value={reference} onChange={e => setReference(e.target.value)} disabled={busy}/></label><label>Date du paiement<input required type="date" max={today()} value={paymentDate} onChange={e => setPaymentDate(e.target.value)} disabled={busy}/></label><label>Montant TTC versé (GNF)<input required type="number" min="1" step="1" value={amount} onChange={e => setAmount(e.target.value)} disabled={busy}/></label></div>
      {Number(amount)!==order.amountGnf && <small role="alert">Le montant doit correspondre exactement à {money(order.amountGnf)}.</small>}
      {kind === "confirm" ? <label className="storage-check"><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)} disabled={busy}/> Je confirme avoir vérifié la réception effective du règlement.</label> : <small>La déclaration seule n'augmente pas le quota. Le propriétaire doit confirmer le paiement.</small>}
    </>}
    <div className="extension-actions"><button type="button" className="saas-secondary" disabled={busy} onClick={close}>Retour</button><button type="submit" className="saas-primary" disabled={!valid||busy}>{busy ? "Traitement…" : kind === "confirm" ? "Valider le paiement" : kind === "cancel" ? "Confirmer l'annulation" : "Envoyer la déclaration"}</button></div>
  </form>;
}
function Orders({ userKey, owner, action }: { userKey: string; owner: boolean; action: ReturnType<typeof useExtensionAction> }) {
  const [page,setPage] = useState(1), [status,setStatus] = useState<Status | "ALL">("ALL"), [search,setSearch] = useState(""), [editing,setEditing] = useState<{ id: string; kind: OrderAction } | null>(null);
  const path = owner ? ownerRoot : root;
  const q = useQuery({ queryKey: ["storage-extensions", "orders", userKey, owner, page, status, search], queryFn: ({ signal }) => saasGet<Page>(path + "/orders?" + new URLSearchParams({ page: String(page), ...(status === "ALL" ? {} : { status }), q: search }), signal), retry: false, refetchInterval: owner ? false : 60_000 });
  return <section className="extension-section" aria-label="Commandes de stockage">
    <div className="extension-heading"><h3>{owner ? "Commandes et règlements" : "Mes extensions et factures"}</h3><CrmIcon icon={RefreshCw} label="Actualiser les commandes" onClick={() => void q.refetch()} disabled={q.isFetching}/></div>
    <CrmSearch label={owner ? "Entreprise, offre ou référence" : "Offre ou référence"} query={search} onSearch={value => { setSearch(value); setPage(1); setEditing(null); }}/>
    <label className="extension-filter">État<select value={status} onChange={e => { setStatus(e.target.value as Status|"ALL"); setPage(1); setEditing(null); }}><option value="ALL">Tous les états</option>{Object.entries(labels).map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    <CrmLoad loading={q.isPending} failed={q.isError} retry={() => void q.refetch()}>{q.data && <>
      {!q.data.items.length && <p className="saas-muted">Aucune commande pour ce filtre.</p>}
      {q.data.items.map(order => <article className="saas-card extension-section extension-order" key={order.id}>
        <div className="extension-heading"><div><h4>{order.name}</h4>{owner && <strong>{order.clientName}</strong>}<small className="extension-reference">{order.reference} · {dateLabel(order.createdAt)}</small></div><CrmBadge label={(order.status === "PAID" || order.status === "GRANTED") ? (order.active ? "Active · " : "Expirée · ") + labels[order.status] : labels[order.status]} tone={order.active ? "success" : order.status === "DECLARED" ? "warning" : "neutral"}/></div>
        <Capacities data={order} plus/><small>{order.months} mois{order.endsAt ? " · Du " + dateLabel(order.startsAt) + " au " + dateLabel(order.endsAt) : ""}</small><Price data={order}/>
        {order.paymentReference && <small>Règlement : {order.paymentProvider} · {order.paymentReference} · {dateLabel(order.paymentDate)}</small>}
        {order.reason && <small>Motif : {order.reason}</small>}
        <div className="extension-actions">
          {["PAID","PENDING","DECLARED"].includes(order.status) && <button type="button" className="saas-secondary" disabled={action.busy} onClick={() => action.run(() => downloadOrder(order, owner), "Document téléchargé.")}><Download size={15}/> {order.status === "PAID" ? "Facture" : "Pro forma"}</button>}
          {!owner && order.status === "PENDING" && <button type="button" className="saas-primary" disabled={action.busy} onClick={() => setEditing({ id: order.id, kind: "declare" })}><Receipt size={15}/> Déclarer</button>}
          {owner && order.status === "DECLARED" && <button type="button" className="saas-primary" disabled={action.busy} onClick={() => setEditing({ id: order.id, kind: "confirm" })}><Check size={15}/> Vérifier</button>}
          {(order.status === "PENDING" || owner && order.status === "DECLARED") && <button type="button" className="saas-secondary" disabled={action.busy} onClick={() => setEditing({ id: order.id, kind: "cancel" })}>Annuler</button>}
        </div>
        {editing?.id === order.id && <OrderForm key={order.id + ":" + order.revision + ":" + editing.kind} order={order} kind={editing.kind} busy={action.busy} close={() => setEditing(null)} submit={body => action.run(() => saasPost(path + "/orders/" + order.id + "/" + editing.kind, body), editing.kind === "confirm" ? "Paiement confirmé et extension activée." : editing.kind === "declare" ? "Règlement transmis pour vérification." : "Commande annulée.", () => setEditing(null))}/>}
      </article>)}
      <CrmPageNav page={page} total={q.data.total} limit={q.data.limit} change={p => { setPage(p); setEditing(null); }}/>
    </>}</CrmLoad>
  </section>;
}
function GrantForm({ userKey, action }: { userKey: string; action: ReturnType<typeof useExtensionAction> }) {
  const [company,setCompany] = useState<StorageCompany | null>(null), [mongo,setMongo] = useState("0"), [cloud,setCloud] = useState("0"), [months,setMonths] = useState("1"), [reason,setReason] = useState(""), [confirmed,setConfirmed] = useState(false);
  const valid = company?.status === "ACTIVE" && integer(mongo,0,1048576) && integer(cloud,0,1048576) && Number(mongo)+Number(cloud)>0 && integer(months,1,12) && reason.trim().length>=5 && confirmed;
  return <section className="extension-section"><h3><Gift size={17}/> Attribution gratuite</h3>{!company ? <CompanyPicker userKey={userKey} choose={setCompany} excludeInternal/> :
    <form className="saas-card storage-form extension-form" onSubmit={e => { e.preventDefault(); if (valid && !action.busy) action.run(() => saasPost(ownerRoot + "/grants", { tenantId: company.id, mongoMiB: Number(mongo), cloudMiB: Number(cloud), months: Number(months), reason: reason.trim(), confirmFree: true }), "Extension gratuite activée.", () => { setCompany(null); setConfirmed(false); setMongo("0"); setCloud("0"); setMonths("1"); setReason(""); }); }}>
      <div className="extension-heading"><strong>{company.name}</strong>{company.licenseKind === "VIP" && <CrmBadge label="VIP" tone="success"/>}<CrmIcon icon={ArrowLeft} label="Changer d'entreprise" disabled={action.busy} onClick={() => { setCompany(null); setConfirmed(false); }}/></div>
      {company.status !== "ACTIVE" && <p role="alert">L'entreprise doit être active avant toute attribution.</p>}
      <div className="extension-form-grid"><label>MongoDB supplémentaire (Mio)<input type="number" required min="0" max="1048576" step="1" value={mongo} onChange={e => setMongo(e.target.value)}/></label><label>Cloudinary supplémentaire (Mio)<input type="number" required min="0" max="1048576" step="1" value={cloud} onChange={e => setCloud(e.target.value)}/></label><label>Durée (mois)<input type="number" min="1" max="12" required value={months} onChange={e => setMonths(e.target.value)}/></label></div>
      <small>Un plafond de base est nécessaire pour chaque ressource. Pour une entreprise VIP sans plafond, définissez d'abord son quota personnalisé dans la gestion des quotas.</small>
      <label>Motif<textarea required minLength={5} maxLength={300} rows={2} value={reason} onChange={e => setReason(e.target.value)}/></label><label className="storage-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/> Accorder gratuitement ce volume pour la durée choisie (0 GNF).</label>
      <button className="saas-primary" type="submit" disabled={!valid||action.busy}><Gift size={15}/> {action.busy ? "Activation…" : "Attribuer gratuitement"}</button>
    </form>}</section>;
}

export function SaasStorageExtensionsOwner({ userKey, onBack }: { userKey: string; onBack: () => void }) {
  const [tab,setTab] = useState<"offers" | "orders" | "grants">("offers"), [editing,setEditing] = useState<Offer | "new" | null>(null);
  const action = useExtensionAction();
  const q = useQuery({ queryKey: ["storage-extensions","offers",userKey], queryFn: ({ signal }) => saasGet<Offer[]>(ownerRoot + "/offers", signal), retry: false, enabled: tab === "offers" });
  return <section className="extension-section storage-management" aria-label="Gestion commerciale du stockage">
    <div className="extension-heading"><h2><HardDrive size={18}/> Extensions de stockage</h2><CrmIcon icon={ArrowLeft} label="Retour à la consommation" onClick={onBack} disabled={action.busy}/></div>
    <StorageRevenueSummary userKey={userKey}/>
    <div className="storage-tabs extension-tabs">{([["offers","Offres",HardDrive],["orders","Commandes",Receipt],["grants","Attributions gratuites",Gift]] as const).map(([id,label,Icon]) => <button key={id} type="button" aria-pressed={tab===id} disabled={action.busy} onClick={() => { setTab(id); setEditing(null); }}><Icon size={15}/>{label}</button>)}</div>
    <CrmNotice notice={action.notice} clear={action.clear}/>
    {tab === "offers" ? <><div className="extension-heading"><h3>Catalogue</h3><button className="saas-primary" type="button" disabled={action.busy||!!editing} onClick={() => setEditing("new")}><Plus size={15}/> Nouvelle offre</button></div>
      {editing && <OfferForm key={editing==="new"?"new":editing.id+":"+editing.revision} initial={editing==="new"?undefined:editing} close={() => setEditing(null)} busy={action.busy} save={offer => action.run(() => editing==="new" ? saasPost(ownerRoot+"/offers",offer) : saasPatch(ownerRoot+"/offers/"+editing.id,{ revision: editing.revision, offer }), "Offre enregistrée.", () => setEditing(null))}/>}
      <CrmLoad loading={q.isPending} failed={q.isError} retry={() => void q.refetch()}>{q.data && <div className="extension-offers">{!q.data.length && <p className="saas-muted">Aucune offre. Créez une première extension avec le volume, la durée et le tarif de votre choix.</p>}{q.data.map(offer => <OfferCard key={offer.id} owner offer={offer} action={() => setEditing(offer)} busy={action.busy||!!editing}/>)}</div>}</CrmLoad>
    </> : tab === "orders" ? <Orders userKey={userKey} owner action={action}/> : <GrantForm userKey={userKey} action={action}/>}
  </section>;
}

export function SaasStorageExtensionsCustomer({ userKey, focusStorage = false }: { userKey: string; focusStorage?: boolean }) {
  const [open,setOpen] = useState(focusStorage), [selected,setSelected] = useState<Offer | null>(null);
  const section = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!focusStorage) return;
    const frame = requestAnimationFrame(() => { section.current?.focus({ preventScroll: true }); section.current?.scrollIntoView({ block: "start" }); });
    return () => cancelAnimationFrame(frame);
  }, [focusStorage]);
  const action = useExtensionAction();
  const q = useQuery({ queryKey: ["storage-extensions","catalogue",userKey], queryFn: ({ signal }) => saasGet<Catalogue>(root+"/catalogue",signal), retry: false, enabled: open, refetchInterval: open ? 60_000 : false });
  return <details ref={section} tabIndex={-1} id="storage-extensions" className="saas-card saas-disclosure extension-section" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><HardDrive size={17} aria-hidden="true"/> Stockage supplémentaire</summary>
    {open && <><CrmNotice notice={action.notice} clear={action.clear}/><CrmLoad loading={q.isPending} failed={q.isError} retry={() => void q.refetch()}>{q.data && <>
      {q.data.quota && <><h3>Capacité attribuée</h3><Capacities data={q.data.quota}/><small>Extensions actives : +{volume(q.data.commercialExtra.mongoMiB)} MongoDB · +{volume(q.data.commercialExtra.cloudMiB)} Cloudinary</small></>}
      {q.data.vip ? <p className="saas-muted"><Gift size={15}/> Votre entreprise VIP peut demander une attribution gratuite au propriétaire. Aucun achat automatique.</p> : !q.data.enabled ? <p className="saas-muted">La souscription nécessite une licence payante active et le libre-service autorisé.</p> : <>
        <h3>Offres disponibles</h3>
        {!q.data.offers.length && <p className="saas-muted">Aucune offre compatible avec vos plafonds de base. Contactez le propriétaire.</p>}
        {selected && <div className="saas-card extension-section extension-order-form"><div className="extension-heading"><h4>Confirmer la souscription</h4><CrmIcon icon={X} label="Annuler" disabled={action.busy} onClick={() => setSelected(null)}/></div><strong>{selected.name} · {selected.months} mois</strong><Capacities data={selected} plus/><Price data={selected}/><small>L'extension débute après confirmation du paiement et s'arrête à l'échéance. Pas de renouvellement automatique.</small><div className="extension-actions"><button type="button" className="saas-secondary" disabled={action.busy} onClick={() => setSelected(null)}>Retour</button><button className="saas-primary" type="button" disabled={action.busy} onClick={() => action.run(() => saasPost(root+"/orders",{ offerId: selected.id, revision: selected.revision }), "Commande créée. Déclarez le paiement dans Mes extensions et factures.", () => setSelected(null))}><Check size={15}/> {action.busy?"Création…":"Créer la commande"}</button></div></div>}
        <div className="extension-offers">{q.data.offers.map(offer => <OfferCard offer={offer} owner={false} key={offer.id} busy={action.busy||!!selected} action={() => setSelected(offer)}/>)}</div>
      </>}
      {q.data.paymentInstructions && !q.data.vip && <details className="saas-disclosure"><summary>Instructions de paiement</summary><p className="saas-payment-instructions">{q.data.paymentInstructions}</p></details>}
    </>}</CrmLoad><Orders userKey={userKey} owner={false} action={action}/></>}
  </details>;
}
