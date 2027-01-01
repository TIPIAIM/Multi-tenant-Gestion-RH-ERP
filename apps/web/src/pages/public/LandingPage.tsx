import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowRight, ArrowUpRight, BarChart3, BriefcaseBusiness, Building2, CalendarCheck, Check, CheckCircle2, ChevronDown, ChevronRight, ClipboardList, Clock3, Cloud, CreditCard, DatabaseBackup, FileCheck2, Files, Fingerprint, GraduationCap, LayoutDashboard, LockKeyhole, Mail, Menu, MessageCircle, Network, Phone, ShieldCheck, Smartphone, Target, UsersRound, Wallet, X, type LucideIcon } from "lucide-react";
import { api } from "../../lib/api";
import { saasGet } from "../../features/saas/saas-api";
import LandingWelcomeMascot from "./LandingWelcomeMascot";
import LandingPricing, { type PublicPlan } from "./LandingPricing";
import mascotLogo from "../../assets/plateforme-rh-mascotte.webp";
import "./landing-page.css";
import "./landing-motion.css";
import "./landing-wide-theme.css";

type Publication = { title: string; body: string; version: number; publishedAt: string };
type LandingData = { brand: { displayName: string; mark: string; supportContact: string }; plans: PublicPlan[]; taxRateBps: number; trialAvailable: boolean; contactEnabled: boolean; terms: Publication | null; privacy: Publication | null };
type Module = { icon: LucideIcon; title: string; detail: string };
const moduleGroups: { label: string; icon: LucideIcon; title: string; intro: string; items: Module[] }[] = [
  { label: "Ressources humaines", icon: UsersRound, title: "Placez vos collaborateurs au centre.", intro: "Structurez la gestion RH, de l’arrivée d’un collaborateur à son évolution professionnelle.", items: [
    { icon: UsersRound, title: "Dossiers du personnel", detail: "Centralisez les informations et documents de vos collaborateurs." },
    { icon: Network, title: "Organisation", detail: "Structurez vos départements, services et responsabilités." },
    { icon: CalendarCheck, title: "Congés et absences", detail: "Suivez les demandes, soldes et circuits de validation." },
    { icon: Clock3, title: "Présences et pointages", detail: "Consultez les présences et l’historique des pointages." },
    { icon: BriefcaseBusiness, title: "Recrutement", detail: "Organisez le suivi des recrutements et des candidats." },
    { icon: GraduationCap, title: "Formation", detail: "Planifiez les formations et suivez les compétences." },
  ] },
  { label: "Pilotage & collaboration", icon: Target, title: "Transformez vos objectifs en actions.", intro: "Clarifiez les responsabilités et donnez aux équipes une vision commune de leur travail.", items: [
    { icon: ClipboardList, title: "Tâches", detail: "Attribuez les responsabilités et suivez l’avancement des activités." },
    { icon: Target, title: "Feuilles de route", detail: "Définissez des objectifs, indicateurs et échéances." },
    { icon: BarChart3, title: "Évaluations", detail: "Suivez les résultats et la performance des collaborateurs." },
    { icon: MessageCircle, title: "Échanges internes", detail: "Échangez et partagez des pièces avec les personnes concernées." },
    { icon: LayoutDashboard, title: "Tableaux de bord", detail: "Visualisez les indicateurs utiles à votre organisation." },
    { icon: FileCheck2, title: "Rapports", detail: "Préparez les rapports de gestion et leurs exports." },
  ] },
  { label: "Administration & documents", icon: Files, title: "Réunissez l’essentiel au même endroit.", intro: "Retrouvez les informations administratives, les documents et le suivi de votre espace.", items: [
    { icon: Files, title: "Gestion documentaire", detail: "Classez et retrouvez vos fichiers professionnels." },
    { icon: FileCheck2, title: "Attestations & certificats", detail: "Générez et organisez les documents liés à l’emploi." },
    { icon: Wallet, title: "Paie", detail: "Centralisez le suivi des éléments de paie." },
    { icon: UsersRound, title: "Utilisateurs et permissions", detail: "Attribuez les comptes et les autorisations selon les responsabilités." },
    { icon: Fingerprint, title: "Journal de sécurité", detail: "Consultez les opérations et événements de sécurité selon vos droits." },
    { icon: DatabaseBackup, title: "Sauvegardes", detail: "Retrouvez les outils de sauvegarde autorisés après activation du module." },
    { icon: Cloud, title: "Stockage évolutif", detail: "Suivez l’espace disponible et vos extensions de stockage." },
    { icon: Building2, title: "Paramètres d’entreprise", detail: "Personnalisez et administrez votre propre espace." },
    { icon: CreditCard, title: "Abonnement", detail: "Suivez votre offre, vos souscriptions et vos paiements." },
  ] },
];
const navigation = [{ href: "#fonctionnalites", label: "Fonctionnalités" }, { href: "#avantages", label: "Avantages" }, { href: "#tarifs", label: "Tarifs" }, { href: "#contact", label: "Contact" }];
const number = new Intl.NumberFormat("fr-FR");

function Brand({ name }: { name: string }) {
  return <a href="#accueil" className="rh-landing-brand" aria-label={`${name}, accueil`}><span className="rh-brand-emblem" aria-hidden="true"><img src={mascotLogo} alt="" width={640} height={640}/></span><span>{name}</span></a>;
}
function DashboardPreview({ name, mark }: { name: string; mark: string }) {
  const bars = [36, 62, 51, 80, 67, 96, 78];
  return <figure className="rh-hero-visual" aria-label="Aperçu illustratif d’un tableau de bord RH">
    <div className="rh-preview-orbit" aria-hidden="true" />
    <div className="rh-preview-window" aria-hidden="true">
      <div className="rh-preview-titlebar"><span className="rh-preview-dots"><i/><i/><i/></span><span>{name} · Espace entreprise</span><LockKeyhole size={11}/></div>
      <div className="rh-preview-app"><aside className="rh-preview-sidebar"><span className="rh-mini-mark">{mark}</span>{[LayoutDashboard, UsersRound, Network, ClipboardList, CalendarCheck, Files, BarChart3].map((Icon, index) => <span key={index} className={index === 0 ? "rh-preview-current" : ""}><Icon size={15}/></span>)}</aside>
        <div className="rh-preview-body"><div className="rh-preview-top"><div><small>VOTRE ESPACE DE TRAVAIL</small><strong>Vue d’ensemble</strong><span>Suivez vos équipes et vos priorités.</span></div><span className="rh-preview-avatar">AD</span></div>
          <div className="rh-preview-kpis">{[{ icon: UsersRound, title: "Collaborateurs", value: "128", trend: "12 services" }, { icon: ClipboardList, title: "Tâches en cours", value: "18", trend: "6 à suivre" }, { icon: CalendarCheck, title: "Présences", value: "92 %", trend: "Aujourd’hui" }].map(({icon: Icon, title, value, trend}) => <div className="rh-preview-kpi" key={title}><span>{title}<Icon size={12}/></span><strong>{value}</strong><small>{trend}</small></div>)}</div>
          <div className="rh-preview-grid"><section className="rh-preview-chart"><header><strong>Activités de la semaine</strong><span>Cette semaine <ChevronDown size={10}/></span></header><div className="rh-preview-bars">{bars.map((height,index)=><div key={index}><span style={{height:`${height}%`}}/><small>{["L", "M", "M", "J", "V", "S", "D"][index]}</small></div>)}</div></section>
            <section className="rh-preview-tasks"><header><strong>Priorités</strong><span>Voir tout</span></header>{[{ name:"Rapport mensuel",status:"En cours" },{ name:"Congé à valider",status:"À traiter" },{ name:"Objectifs RH",status:"Terminé" }].map((task,index)=><div key={task.name}><span className={`rh-preview-taskicon rh-preview-task-${index}`}><Check size={11}/></span><div><b>{task.name}</b><small>{task.status}</small></div></div>)}</section></div>
          <section className="rh-preview-members"><strong>Équipe & suivi</strong><div><span><span className="rh-preview-person">MK</span><b>Équipe RH</b></span><small>Suivi en cours</small><span className="rh-preview-pill">Actif</span></div><div><span><span className="rh-preview-person rh-preview-person-b">AB</span><b>Administration</b></span><small>Documents à jour</small><span className="rh-preview-pill">Actif</span></div></section>
        </div>
      </div>
    </div>
    <div className="rh-preview-float" aria-hidden="true"><span><ShieldCheck size={20}/></span><div><strong>Un espace dédié</strong><small>Accès selon les rôles</small></div><CheckCircle2 size={15}/></div>
    <figcaption>Illustration de l’interface · données fictives</figcaption>
  </figure>;
}

function PublicationDialog({ publication, onClose }: { publication: Publication; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; if (dialog && !dialog.open) dialog.showModal(); return () => { if (dialog?.open) dialog.close(); }; }, []);
  return <dialog ref={ref} className="rh-publication-dialog" aria-label={publication.title} onCancel={event => { event.preventDefault(); onClose(); }}><header><div><h2>{publication.title}</h2><small>Version {publication.version} · {new Date(publication.publishedAt).toLocaleDateString("fr-FR", { timeZone: "UTC" })}</small></div><button type="button" aria-label="Fermer" onClick={onClose}><X size={20}/></button></header><div className="rh-publication-body">{publication.body}</div><button type="button" className="rh-landing-btn rh-landing-btn-primary" onClick={onClose}>Fermer</button></dialog>;
}

function ContactForm({ data, loading, error, retry, onPrivacy }: { data?: LandingData; loading: boolean; error: boolean; retry: () => void; onPrivacy: () => void }) {
  const [form, setForm] = useState({ company: "", name: "", email: "", phone: "", topic: "DEMO", message: "", consent: false, website: "" });
  const [sending, setSending] = useState(false), [feedback, setFeedback] = useState<{ success: boolean; text: string } | null>(null);
  const lock = useRef(false);
  function field<K extends keyof typeof form>(key: K, value: typeof form[K]) { setForm(current => ({...current, [key]: value})); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (lock.current || !data?.contactEnabled || !form.consent) return;
    lock.current = true; setSending(true); setFeedback(null);
    try {
      await api.post("/saas/public/contact", { ...form, email: form.email.trim(), company: form.company.trim(), name: form.name.trim(), message: form.message.trim() });
      setFeedback({ success: true, text: "Votre demande a bien été enregistrée. Notre équipe pourra vous recontacter avec les coordonnées fournies." });
      setForm({ company: "", name: "", email: "", phone: "", topic: "DEMO", message: "", consent: false, website: "" });
    } catch (err) {
      const message = (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message;
      setFeedback({ success: false, text: message ?? "Impossible de confirmer l’envoi. Vérifiez votre connexion et réessayez." });
    } finally { lock.current = false; setSending(false); }
  }
  return <form className="rh-contact-form" onSubmit={submit}>
    <h3>Parlons de votre organisation</h3>
    <div className="rh-contact-fields"><label>Votre nom<input name="name" autoComplete="name" placeholder="Nom et prénom" required minLength={2} maxLength={120} value={form.name} onChange={e=>field("name",e.target.value)} disabled={sending}/></label><label>Entreprise<input name="company" autoComplete="organization" placeholder="Nom de l’entreprise" required minLength={2} maxLength={180} value={form.company} onChange={e=>field("company",e.target.value)} disabled={sending}/></label><label>Adresse e-mail<input name="email" type="email" autoComplete="email" placeholder="vous@entreprise.com" required maxLength={180} value={form.email} onChange={e=>field("email",e.target.value)} disabled={sending}/></label><label>Téléphone <small>(facultatif)</small><input name="phone" type="tel" autoComplete="tel" placeholder="+224 …" maxLength={40} value={form.phone} onChange={e=>field("phone",e.target.value)} disabled={sending}/></label></div>
    <label>Votre demande<select name="topic" value={form.topic} onChange={e=>field("topic",e.target.value)} disabled={sending}><option value="DEMO">Découvrir la plateforme / demander une démo</option><option value="INFORMATION">Informations et abonnement</option><option value="SUPPORT">Besoin d’assistance</option></select></label>
    <label>Message<textarea name="message" rows={4} required minLength={10} maxLength={1000} placeholder="Décrivez votre besoin en quelques mots…" value={form.message} onChange={e=>field("message",e.target.value)} disabled={sending}/></label>
    <div className="rh-contact-honeypot" aria-hidden="true"><label>Site web<input name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={e=>field("website",e.target.value)}/></label></div>
    <label className="rh-contact-consent"><input type="checkbox" required checked={form.consent} onChange={e=>field("consent",e.target.checked)} disabled={sending}/><span>J’accepte que mes coordonnées et ce message soient utilisés pour traiter ma demande. {data?.privacy && <button type="button" onClick={onPrivacy}>Politique de confidentialité</button>}</span></label>
    <small className="rh-contact-hint">Ne communiquez aucun mot de passe ni document confidentiel dans ce formulaire.</small>
    {feedback && <div className={feedback.success ? "rh-contact-success" : "rh-contact-error"} role={feedback.success ? "status" : "alert"}>{feedback.success && <CheckCircle2 size={19}/>}<span>{feedback.text}</span></div>}
    {error && <div className="rh-contact-error" role="status">Le service de contact est indisponible. <button type="button" onClick={retry}>Réessayer</button></div>}
    {data?.contactEnabled === false && <small role="status">Le formulaire est momentanément indisponible.</small>}
    <button type="submit" className="rh-landing-btn rh-landing-btn-primary rh-contact-submit" disabled={sending || loading || !data?.contactEnabled || !form.consent}>{sending ? "Envoi en cours…" : "Envoyer ma demande"}<ArrowRight size={18}/></button>
  </form>;
}

const faqs = [
  { q: "À qui s’adresse RH Plateforme ?", a: "Aux entreprises et organisations qui souhaitent centraliser leur gestion du personnel, leurs tâches, leurs documents et leur suivi opérationnel. Les fonctionnalités disponibles dépendent de la configuration de votre espace." },
  { q: "Comment créer mon espace entreprise ?", a: "Cliquez sur « Créer mon entreprise », renseignez les informations de votre organisation et créez votre compte administrateur. Vous pourrez ensuite configurer votre espace et gérer votre abonnement." },
  { q: "Comment régler mon abonnement ?", a: "Les souscriptions sont proposées en francs guinéens. Le paiement peut être déclaré via Mobile Money ou virement bancaire, selon les modalités affichées dans votre espace. La licence est activée après validation du règlement." },
  { q: "Mes données sont-elles séparées de celles des autres entreprises ?", a: "Chaque organisation dispose de son propre espace. Les comptes, rôles et règles d’accès définissent les informations que les utilisateurs peuvent consulter. Les autorisations internes restent configurables par l’entreprise." },
  { q: "Puis-je utiliser la plateforme sur mon téléphone ?", a: "Oui. RH Plateforme est une application web conçue pour les ordinateurs, tablettes et smartphones. L’accès s’effectue depuis un navigateur compatible." },
  { q: "Que faire si j’ai oublié mon mot de passe ?", a: "Contactez votre administrateur d’entreprise. Si vous êtes vous-même administrateur et avez perdu l’accès, adressez une demande à l’assistance via le formulaire de contact. Ne transmettez jamais votre ancien mot de passe." },
];

export default function LandingPage() {
  const root = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen,setMenuOpen] = useState(false), [activeGroup,setActiveGroup] = useState(0), [publication,setPublication] = useState<Publication | null>(null);
  const query = useQuery({ queryKey: ["saas", "public-landing"], queryFn: ({ signal }) => saasGet<LandingData>("/public/landing", signal), retry: false, staleTime: 60_000 });
  const data = query.data, name = data?.brand.displayName || "RH Plateforme", mark = data?.brand.mark || "RH", plans = data?.plans ?? [], group = moduleGroups[activeGroup]!;
  const support = data?.brand.supportContact || "", supportHref = /^\S+@\S+\.\S+$/.test(support) ? `mailto:${support}` : /^\+?[\d\s().-]{7,30}$/.test(support) ? `tel:${support.replace(/[^+\d]/g,"")}` : null;
  useEffect(() => { const previous = document.title; document.title = `${name} — La gestion RH, autrement`; return () => { document.title = previous; }; }, [name]);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 32);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  useEffect(() => {
    const element = root.current;
    if (!element || typeof IntersectionObserver === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver(entries => { entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add("rh-in-view"); observer.unobserve(entry.target); } }); }, { rootMargin: "0px 0px -36px 0px", threshold: 0.07 });
    element.querySelectorAll("[data-rh-reveal]").forEach(section=>observer.observe(section));
    return () => observer.disconnect();
  }, []);
  return <div className="rh-landing" ref={root} id="accueil">
    <LandingWelcomeMascot/>
    <a href="#contenu" className="ui-skip-link">Aller au contenu</a>
    <header className="rh-landing-header" data-scrolled={scrolled}><div className="rh-landing-wrap rh-landing-nav"><Brand name={name}/><nav className="rh-nav-desktop" aria-label="Navigation principale">{navigation.map(item=><a key={item.href} href={item.href}>{item.label}</a>)}</nav><div className="rh-nav-actions"><Link className="rh-login-link" to="/login">Me connecter</Link><Link className="rh-landing-btn rh-landing-btn-primary rh-nav-register" to="/register">Créer mon entreprise <ArrowUpRight size={15}/></Link><button type="button" className="rh-menu-toggle" aria-label={menuOpen ? "Fermer le menu" : "Ouvrir le menu"} aria-expanded={menuOpen} aria-controls="rh-mobile-nav" onClick={()=>setMenuOpen(value=>!value)}>{menuOpen ? <X size={23}/> : <Menu size={23}/>}</button></div></div>{menuOpen && <nav id="rh-mobile-nav" className="rh-mobile-nav" aria-label="Navigation mobile">{navigation.map(item=><a href={item.href} key={item.href} onClick={()=>setMenuOpen(false)}>{item.label}<ChevronRight size={16}/></a>)}<Link to="/login" onClick={()=>setMenuOpen(false)}>Me connecter<ArrowRight size={16}/></Link><Link to="/register" className="rh-landing-btn rh-landing-btn-primary" onClick={()=>setMenuOpen(false)}>Créer mon entreprise<ArrowRight size={16}/></Link></nav>}</header>
    <main id="contenu">
      <section className="rh-landing-hero"><div className="rh-hero-glow" aria-hidden="true"/><div className="rh-landing-wrap rh-hero-grid"><div className="rh-hero-copy"><p className="rh-hero-eyebrow"><span/>Votre solution de gestion RH & ERP</p><h1><span className="rh-hero-line">Vos équipes.</span><span className="rh-hero-line">Vos ambitions.</span><em className="rh-hero-line">Un seul espace.</em></h1><p className="rh-hero-lead">Centralisez vos ressources humaines, organisez le travail et pilotez l’activité de votre entreprise avec simplicité.</p><div className="rh-hero-actions"><Link to="/register" className="rh-landing-btn rh-landing-btn-bright">Créer mon entreprise<ArrowRight size={20}/></Link><a href="#fonctionnalites" className="rh-landing-btn rh-landing-btn-outline">Découvrir la plateforme<ArrowDown size={17}/></a></div><div className="rh-hero-benefits"><span><CheckCircle2 size={16}/> Espace dédié</span><span><CheckCircle2 size={16}/> Accès personnalisés</span>{data?.trialAvailable ? <span><CheckCircle2 size={16}/> Essai de 30 jours disponible</span> : <span><CheckCircle2 size={16}/> Abonnements en GNF</span>}</div></div><DashboardPreview name={name} mark={mark}/></div></section>
      <section className="rh-trust-strip" aria-label="Atouts de la plateforme"><div className="rh-landing-wrap rh-trust-grid">{[{ icon: Building2, title: "Un espace par entreprise", detail: "Votre organisation, vos paramètres." }, { icon: LockKeyhole, title: "Accès maîtrisés", detail: "Des droits selon les responsabilités." }, { icon: Smartphone, title: "Du bureau au mobile", detail: "Retrouvez vos outils dans votre navigateur." }, { icon: Wallet, title: "Pensée pour la Guinée", detail: "Facturation en francs guinéens." }].map(({ icon: Icon, title, detail })=><div key={title}><span><Icon size={23}/></span><div><strong>{title}</strong><p>{detail}</p></div></div>)}</div></section>

      <section id="fonctionnalites" className="rh-landing-section rh-features" data-rh-reveal><div className="rh-landing-wrap"><div className="rh-section-heading"><div><span className="rh-section-label">La plateforme</span><h2>Tout votre quotidien professionnel,<br className="rh-desktop-break"/> mieux organisé.</h2></div><p>Des modules complémentaires pour les ressources humaines, les responsables et la direction.</p></div><div className="rh-feature-tabs" role="group" aria-label="Catégories de fonctionnalités">{moduleGroups.map(({label,icon:Icon},index)=><button type="button" key={label} aria-pressed={activeGroup===index} className={activeGroup===index?"rh-tab-active":""} onClick={()=>setActiveGroup(index)}><Icon size={19}/>{label}<ChevronRight size={15} className="rh-tab-chevron"/></button>)}</div><div className="rh-feature-panel" key={group.label}><div className="rh-feature-intro"><span className="rh-module-icon rh-module-large"><group.icon size={28}/></span><h3>{group.title}</h3><p>{group.intro}</p><Link to="/register" className="rh-text-link">Découvrir dans mon espace <ArrowRight size={16}/></Link></div><div className="rh-module-grid">{group.items.map(({icon:Icon,title,detail})=><article key={title} className="rh-module-card"><span className="rh-module-icon"><Icon size={20}/></span><h4>{title}</h4><p>{detail}</p></article>)}</div></div><p className="rh-feature-note">Les modules et droits accessibles dépendent de la configuration de votre entreprise.</p></div></section>

      <section id="avantages" className="rh-landing-section rh-benefits-section" data-rh-reveal><div className="rh-landing-wrap rh-benefits-grid"><div className="rh-team-photo"><img src="/rh-team-landing.jpg" width="1536" height="1024" alt="Équipe de professionnels ouest-africains collaborant dans un bureau" loading="lazy" decoding="async"/><div className="rh-photo-callout"><span><UsersRound size={22}/></span><div><strong>Moins de dispersion.</strong><small>Plus de temps pour l’humain.</small></div></div></div><div className="rh-benefits-copy"><span className="rh-section-label">Votre organisation, vos règles</span><h2>Conçu pour faire avancer l’équipe, sans complexité.</h2><p>Donnez à chaque collaborateur les outils dont il a besoin, tout en gardant une vue claire sur les objectifs de votre organisation.</p><ul>{[{icon:ShieldCheck,title:"Maîtrisez les accès",detail:"Attribution des droits par rôle, séparation des espaces et suivi des opérations."},{icon:Network,title:"Travaillez avec une organisation claire",detail:"Départements, services, responsabilités et circuits de validation structurés."},{icon:Cloud,title:"Faites évoluer votre espace",detail:"Gérez votre abonnement, la capacité des comptes et les extensions de stockage."}].map(({icon:Icon,title,detail})=><li key={title}><span><Icon size={22}/></span><div><strong>{title}</strong><p>{detail}</p></div></li>)}</ul><a className="rh-text-link" href="#contact">Parler à notre équipe <ArrowRight size={17}/></a></div></div></section>

      <section className="rh-landing-section rh-start-section" data-rh-reveal><div className="rh-landing-wrap"><div className="rh-section-heading rh-centered-heading"><span className="rh-section-label">Premiers pas</span><h2>Votre espace en trois étapes.</h2><p>Un parcours simple, de la création de l’entreprise à son utilisation quotidienne.</p></div><div className="rh-step-grid">{[{number:"01",icon:Building2,title:"Créez votre entreprise",detail:"Renseignez votre organisation et créez votre compte administrateur."},{number:"02",icon:Wallet,title:"Choisissez votre offre",detail:"Sélectionnez la capacité adaptée à vos besoins et suivez votre souscription."},{number:"03",icon:UsersRound,title:"Invitez vos équipes",detail:"Configurez les services, créez les comptes et démarrez les activités après activation."}].map(({number:step,icon:Icon,title,detail})=><article key={step}><div className="rh-step-top"><span className="rh-module-icon"><Icon size={25}/></span><span>{step}</span></div><h3>{title}</h3><p>{detail}</p></article>)}</div><div className="rh-center-action"><Link to="/register" className="rh-landing-btn rh-landing-btn-primary">Créer mon entreprise<ArrowRight size={18}/></Link></div></div></section>

      <section id="tarifs" className="rh-landing-section rh-pricing-section" data-rh-reveal><div className="rh-landing-wrap"><div className="rh-section-heading rh-centered-heading"><span className="rh-section-label">Solutions & abonnements</span><h2>Une offre adaptée à votre organisation.</h2><p>Choisissez selon le nombre de comptes dont votre entreprise a besoin. Les tarifs affichés proviennent de notre catalogue.</p></div>
        {query.isLoading ? <div className="rh-price-placeholder" role="status"><span className="rh-loading-dot"/> Chargement des offres disponibles…</div> : query.isError ? <div className="rh-price-placeholder" role="alert">Le catalogue est momentanément indisponible. <button type="button" className="rh-text-link" onClick={()=>void query.refetch()}>Actualiser</button><a href="#contact" className="rh-text-link">Demander les tarifs <ArrowRight size={16}/></a></div> : plans.length ? <LandingPricing plans={plans}/> : <div className="rh-price-placeholder">Contactez-nous pour connaître les offres disponibles.<a href="#contact" className="rh-landing-btn rh-landing-btn-primary">Nous contacter<ArrowRight size={16}/></a></div>}
        <p className="rh-catalogue-note">Le catalogue des modules est commun aux offres. Leur accès dépend des autorisations de votre entreprise, des activations et des paramètres de votre espace.</p><div className="rh-pricing-note"><span><Wallet size={17}/> Mobile Money et virement bancaire</span>{data && <span>TVA {number.format(data.taxRateBps/100)} % · réductions éventuelles calculées lors de la souscription</span>}</div></div></section>

      <section className="rh-landing-section rh-faq-section" data-rh-reveal><div className="rh-landing-wrap rh-faq-grid"><div className="rh-faq-copy"><span className="rh-section-label">Questions fréquentes</span><h2>Vous souhaitez en savoir plus ?</h2><p>Retrouvez les réponses aux questions essentielles avant de créer votre espace.</p><a href="#contact" className="rh-text-link">Poser une autre question <ArrowRight size={17}/></a></div><div className="rh-faq-list">{faqs.map(({q,a})=><details key={q}><summary>{q}<ChevronDown size={18}/></summary><p>{a}</p></details>)}</div></div></section>

      <section id="contact" className="rh-landing-section rh-contact-section" data-rh-reveal><div className="rh-landing-wrap rh-contact-grid"><div className="rh-contact-copy"><span className="rh-section-label">Contact & accompagnement</span><h2>Construisons votre prochain espace de travail.</h2><p>Une question sur les fonctionnalités, une présentation de la plateforme ou un besoin d’assistance ? Décrivez-nous votre projet.</p>{support && <div className="rh-contact-method"><span>{supportHref?.startsWith("tel:") ? <Phone size={23}/> : <Mail size={23}/>}</span><div><strong>Contact commercial et assistance</strong>{supportHref ? <a href={supportHref}>{support}</a> : <p>{support}</p>}</div></div>}<div className="rh-contact-existing"><MessageCircle size={21}/><div><strong>Déjà client ?</strong><p>Retrouvez votre espace et l’assistance depuis votre compte.</p><Link to="/login">Me connecter <ArrowUpRight size={15}/></Link></div></div></div><ContactForm data={data} loading={query.isLoading} error={query.isError} retry={()=>void query.refetch()} onPrivacy={()=>setPublication(data?.privacy??null)}/></div></section>
      <section className="rh-final-cta"><div className="rh-landing-wrap"><div><h2>Prêt à moderniser votre gestion RH ?</h2><p>Organisez vos équipes. Suivez vos objectifs. Donnez vie à votre espace.</p></div><Link to="/register" className="rh-landing-btn rh-landing-btn-bright">Créer mon entreprise<ArrowRight size={19}/></Link></div></section>
    </main>
    <footer className="rh-landing-footer"><div className="rh-landing-wrap"><div className="rh-footer-main"><div><Brand name={name}/><p>La gestion RH et opérationnelle, à portée de vos équipes.</p></div><div className="rh-footer-links"><a href="#fonctionnalites">Fonctionnalités</a><a href="#tarifs">Tarifs</a><a href="#contact">Contact</a><Link to="/register">Créer mon entreprise</Link><Link to="/login">Me connecter</Link></div></div><div className="rh-footer-bottom"><small>© {new Date().getFullYear()} {name}. Tous droits réservés.</small><div>{data?.terms && <button type="button" onClick={()=>setPublication(data.terms)}>Conditions d’utilisation</button>}{data?.privacy && <button type="button" onClick={()=>setPublication(data.privacy)}>Confidentialité</button>}<a href="#accueil">Retour en haut ↑</a></div></div></div></footer>
    {publication && <PublicationDialog publication={publication} onClose={()=>setPublication(null)}/>}
  </div>;
}
