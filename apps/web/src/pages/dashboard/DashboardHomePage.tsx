import PeriodicReportPanel from "./PeriodicReportPanel";
import { canOpenPeriodicReport } from "../../features/dashboard/periodic-report";
import KpiTrackingPanel from "./KpiTrackingPanel";
import DashboardPerformancePanel from "./DashboardPerformancePanel";
import { useAuth } from "../../features/auth/auth.context";
import { useTenantSettings } from "../../features/settings/settings.context";
import { useSaasAccount } from "../../features/saas/saas-api";
import { canAccessModulePath } from "../../config/navigation";
import { isModuleAllowedForPath } from "../../features/saas/module-access";
import { Activity, LayoutDashboard, Target } from "lucide-react";
import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowDownToLine, ArrowUpRight, Award, BriefcaseBusiness, Building2, CalendarDays,
  CheckSquare2, Clock3, FileBarChart2, GraduationCap, Info, MapPinned, MessageCircle,
  RefreshCw, TriangleAlert, Users, UsersRound, Wallet, type LucideIcon,
} from "lucide-react";
import { roleLabels } from "../../config/navigation";
import { getApiErrorMessage } from "../../features/auth/auth.api";
import { useDashboard } from "../../features/dashboard/use-dashboard";
import { dashboardLink } from "../../features/dashboard/dashboard-links";
import { attendanceDistribution, downloadSummary, periodLabels, taskDistribution, type Period } from "../../features/dashboard/dashboard.utils";

import type { ChartKind, ChartSeries } from "./DashboardChart";
import "./dashboard-home-page.css";
import "./dashboard-performance.css";

const ChartView=lazy(()=>import("./DashboardChart"));
const dateFormatter=new Intl.DateTimeFormat("fr-FR",{day:"numeric",month:"short",year:"numeric",timeZone:"Africa/Conakry"});
const dayFormatter=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Africa/Conakry"});
const timeFormatter=new Intl.DateTimeFormat("fr-FR",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Conakry"});
const fmt=new Intl.NumberFormat("fr-FR",{maximumFractionDigits:1});
const compact=new Intl.NumberFormat("fr-FR",{notation:"compact",maximumFractionDigits:1});
const palette={green:"#046242",teal:"#319486",navy:"#294d63",blue:"#7192aa",gold:"#c89a26",red:"#c25151",gray:"#99a8b0",light:"#d6e1e2"};
const colors=[palette.green,palette.navy,palette.gold,palette.teal,palette.gray,palette.red,palette.blue];
const sum=(a: number[])=>a.reduce((total,value)=>total+value,0);
const rest=(total:number,...values:number[])=>Math.max(0,total-sum(values));
const totalText=(n:number)=>fmt.format(n);
type Group="personnel"|"activity"|"rh";
type ChartSpec={
  id:string;group:Group;title:string;scope:string;description:string;icon:LucideIcon;kind:ChartKind;
  labels:string[];values?:number[];colors:string[];to:string;links?:string[];series?:ChartSeries[];
  metric?:string;valueLabel?:string;unit?:string;wide?:boolean;loading:boolean;error:boolean;
};
type Source={isPending:boolean;isError:boolean};
const groupLabels:Record<Group,string>={personnel:"Personnel",activity:"Activité",rh:"Ressources humaines"};
const statusLinks=(path:string,statuses:string[],extra:Record<string,string>={})=>statuses.map(status=>dashboardLink(path,{...extra,status}));
function ChartBoundaryFallback({children}:{children:ReactNode}) {
  return <div className="db-chart-fallback">{children}</div>;
}
class ChartBoundary extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return{failed:true};}
  render(){return this.state.failed?<ChartBoundaryFallback>Graphique indisponible. Les valeurs restent consultables ci-dessous.</ChartBoundaryFallback>:this.props.children;}
}
function ChartCard({chart:c}:{chart:ChartSpec}){
  const navigate=useNavigate(), Icon=c.icon;
  const [showInfo,setShowInfo]=useState(false);
  const target=(i:number)=>c.links?.[i]??c.to;
  const ready=c.values!==undefined;
  const hasValues=ready&&(sum(c.values!)+sum((c.series??[]).flatMap(s=>s.values)))>0;
  const radial=c.kind==="doughnut"||c.kind==="gauge";
  const total=c.metric??(ready&&radial?totalText(sum(c.values!)):undefined);
  const dataLinks=(c.kind==="area"||c.kind==="histogram")?null:c.labels.map((label,i)=><Link className="db-key" key={label} to={target(i)} title={`${label} : ${fmt.format(c.values?.[i]??0)} — ouvrir le module`}>
    <span className="db-key-dot" style={{background:c.colors[i%c.colors.length]}}/>
    <span className="db-key-label">{label}</span><strong>{fmt.format(c.values?.[i]??0)}{c.unit?" "+c.unit:""}</strong>
  </Link>);
  return <article className={`db-chart-card ${c.wide?"db-wide":""}`}>
    <header className="db-card-head">
      <span className="db-card-icon"><Icon size={15} strokeWidth={1.8}/></span>
      <div className="db-card-title"><h3>{c.title}</h3><span>{c.scope}</span></div>
      <div className="db-card-actions">
        <button type="button" className="db-icon-button db-help" aria-label={`Informations : ${c.title}`} aria-expanded={showInfo} onClick={()=>setShowInfo(open=>!open)} title="Informations sur le graphique"><Info size={14}/></button>
        <Link className="db-icon-button" to={c.to} aria-label={`Ouvrir le module : ${c.title}`} title="Ouvrir le module" data-tooltip="Ouvrir le module"><ArrowUpRight size={16}/></Link>
      </div>
    </header>
    {showInfo&&<div className="db-info-panel" role="note">{c.description}</div>}
    {ready&&c.metric&&!radial&&<div className="db-chart-metric">{c.metric}</div>}
    {c.error&&ready&&<span className="db-stale" role="status"><TriangleAlert size={12}/> Dernière valeur disponible</span>}
    {c.loading&&!ready?<div className="db-loading" role="status"><span/><span/><span/><span/><span/><span className="db-sr">Chargement du graphique</span></div>
      :c.error&&!ready?<div className="db-chart-fallback" role="status">Données indisponibles</div>
      :ready&&hasValues?<ChartBoundary key={c.kind}><Suspense fallback={<div className="db-chart-fallback">Chargement…</div>}>
        <ChartView title={c.title} kind={c.kind} labels={c.labels} values={c.values!} colors={c.colors} onSelect={i=>navigate(target(i))} totalLabel={total} valueLabel={c.valueLabel} series={c.series} unit={c.unit}/>
      </Suspense></ChartBoundary>:<div className="db-chart-fallback"><span className="db-zero">{c.kind==="gauge"?"—":"0"}</span><span>Aucune donnée sur ce périmètre</span></div>}
    {ready&&dataLinks&&(c.kind!=="gauge"||hasValues)&&<div className="db-key-grid" aria-label="Valeurs et accès aux données">{dataLinks}</div>}
    {ready&&(c.kind==="area"||c.kind==="histogram")&&<details className="db-data-details">
      <summary>Valeurs détaillées</summary>
      <div className="db-key-grid">{c.labels.map((label,i)=><Link className="db-key" to={target(i)} key={label}>
        <span className="db-key-label">{label}</span><strong>{fmt.format(c.values?.[i]??0)}{(c.series??[]).map(s=>" / "+fmt.format(s.values[i]??0)).join("")}</strong>
      </Link>)}</div>
    </details>}
  </article>;
}
function DashboardGeneralPage(){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),60000);return()=>window.clearInterval(timer);},[]);
  const today=dayFormatter.format(new Date(now));
  const [period,setPeriod]=useState<Period>("7d"),[group,setGroup]=useState<"all"|Group>("all"),[notice,setNotice]=useState("");
  const d=useDashboard(period,today);
  const charts:ChartSpec[]=[];
  const add=(enabled:boolean,q:Source,config:Omit<ChartSpec,"loading"|"error">)=>{if(enabled)charts.push({...config,loading:q.isPending,error:q.isError});};
  const a=d.agents.data,t=d.tasks.data,p=d.attendance.data,l=d.leaves.data,s=d.series.data,
    e=d.evaluations.data,r=d.reports.data,rm=d.roadmaps.data,u=d.users.data,tr=d.training.data,
    rec=d.recruitment.data,com=d.communication.data,adminCom=d.adminCommunication.data,pay=d.payroll.data,org=d.organization.data;
  const range={from:d.range.dateFrom,to:d.range.dateTo},rangeName=periodLabels[period];
  const current="État actuel · tous les enregistrements",attendanceTo=dashboardLink("/attendance",range);
  const taskVals=t?taskDistribution(t):undefined;
  add(d.enabled.attendance,d.series,{id:"timeline",group:"activity",title:"Présences & absences",scope:rangeName,description:"Nombre de fiches de pointage enregistrées par jour. Un jour sans fiche n’est pas une absence.",icon:Clock3,kind:"area",wide:true,labels:s?.days.map(day=>day.date.slice(8)+"/"+day.date.slice(5,7))??[],values:s?.days.map(day=>day.present),colors:[palette.green],series:s?[{label:"Absences enregistrées",values:s.days.map(day=>day.absent),color:palette.red}]:[],valueLabel:"Présences enregistrées",metric:s?compact.format(sum(s.days.map(day=>day.present)))+" présences":undefined,to:attendanceTo,links:s?.days.map(day=>dashboardLink("/attendance",{from:day.date,to:day.date}))});
  add(d.enabled.agents,d.agents,{id:"agents",group:"personnel",title:"Effectif par statut",scope:current,description:"Répartition des agents dans votre périmètre autorisé.",icon:Users,kind:"doughnut",labels:["Actifs","En congé","Inactifs","Suspendus","Départs"],values:a?[a.active,a.onLeave,a.inactive,a.suspended,a.left]:undefined,colors:[palette.green,palette.gold,palette.gray,palette.red,palette.navy],metric:a?totalText(a.total):undefined,to:"/agents",links:statusLinks("/agents",["ACTIVE","ON_LEAVE","INACTIVE","SUSPENDED","LEFT"])});
  add(d.enabled.tasks,d.tasks,{id:"tasks",group:"activity",title:"Tâches par statut",scope:current,description:"Cliquer sur un statut ouvre la liste des tâches correspondantes.",icon:CheckSquare2,kind:"doughnut",labels:["À faire","En cours","Bloquées","Terminées","Annulées"],values:taskVals,colors:[palette.navy,palette.gold,palette.red,palette.green,palette.gray],metric:t?totalText(t.total):undefined,to:"/tasks",links:statusLinks("/tasks",["TODO","IN_PROGRESS","BLOCKED","COMPLETED","CANCELLED"])});
  const eligible=t?Math.max(0,t.total-(taskVals?.[4]??0)):0;
  const rate=t&&eligible>0?Math.min(100,Math.round(t.completed/eligible*100)):undefined;
  add(d.enabled.tasks,d.tasks,{id:"task-rate",group:"activity",title:"Taux d’achèvement",scope:"Hors tâches annulées",description:"Tâches terminées divisées par les tâches non annulées. Sans tâches éligibles, aucun taux n’est calculé.",icon:CheckSquare2,kind:"gauge",labels:["Achevé","Restant"],values:t?(rate===undefined?[0,0]:[rate,100-rate]):undefined,colors:[palette.green,palette.light],metric:rate===undefined?undefined:rate+" %",unit:"%",to:"/tasks",links:[dashboardLink("/tasks",{status:"COMPLETED"}),"/tasks"]});
  add(d.enabled.tasks,d.tasks,{id:"task-alerts",group:"activity",title:"Échéances à surveiller",scope:"État actuel · catégories non exclusives",description:"Les tâches bloquées peuvent aussi être en retard. Les catégories ne sont pas additionnées.",icon:TriangleAlert,kind:"column",labels:["En retard","À échéance","Bloquées"],values:t?[t.overdue,t.dueSoon,t.blocked]:undefined,colors:[palette.red,palette.gold,palette.navy],to:"/tasks",links:[dashboardLink("/tasks",{due:"OVERDUE"}),dashboardLink("/tasks",{due:"NEXT_7_DAYS"}),dashboardLink("/tasks",{status:"BLOCKED"})]});
  add(d.enabled.attendance,d.attendance,{id:"attendance",group:"activity",title:"Pointages par statut",scope:rangeName,description:"Fiches de pointage, pas agents uniques. Les retards sont soustraits des présences pour éviter le double comptage.",icon:Clock3,kind:"bar",labels:["À l’heure","En retard","Absents","En congé","Télétravail","Mission","Justifiées"],values:p?attendanceDistribution(p):undefined,colors:[palette.green,palette.gold,palette.red,palette.navy,palette.teal,palette.blue,palette.gray],to:attendanceTo,links:statusLinks("/attendance",["PRESENT","LATE","ABSENT","ON_LEAVE","REMOTE","BUSINESS_TRIP","EXCUSED"],range)});
  add(d.enabled.attendance,d.series,{id:"duration",group:"activity",title:"Durées de travail",scope:rangeName+" · heures",description:"Histogramme des pointages clôturés de moins de 24 heures. "+(s?.excludedDurations??0)+" durée(s) de 24 heures ou plus exclue(s).",icon:Clock3,kind:"histogram",wide:true,labels:s?.durations.map(b=>b.label)??[],values:s?.durations.map(b=>b.count),colors:[palette.teal],to:attendanceTo,valueLabel:"Pointages clôturés"});
  add(d.enabled.leaves,d.leaves,{id:"leaves",group:"rh",title:"Demandes de congés",scope:String(d.year),description:"Demandes de l’année selon leur étape de validation.",icon:CalendarDays,kind:"doughnut",labels:["Brouillon","Soumises","Accord responsable","Accord RH","Approuvées","Refusées","Annulées"],values:l?[l.draft,l.submitted,l.managerApproved,l.rhApproved??rest(l.total,l.draft,l.submitted,l.managerApproved,l.approved,l.rejected,l.cancelled),l.approved,l.rejected,l.cancelled]:undefined,colors:[palette.gray,palette.gold,palette.blue,palette.teal,palette.green,palette.red,palette.navy],metric:l?totalText(l.total):undefined,to:dashboardLink("/leaves",{year:String(d.year)}),links:statusLinks("/leaves",["DRAFT","SUBMITTED","MANAGER_APPROVED","RH_APPROVED","APPROVED","REJECTED","CANCELLED"],{year:String(d.year)})});
  add(d.enabled.roadmaps,d.roadmaps,{id:"roadmaps",group:"activity",title:"Feuilles de route",scope:current,description:"État des feuilles de route du périmètre autorisé.",icon:MapPinned,kind:"bar",labels:["Brouillons","Soumises","Partielles","Approuvées","Retournées","Clôturées"],values:rm?[rm.draft,rm.submitted,rm.partiallyApproved,rm.approved,rm.returned,rm.closed]:undefined,colors:[palette.gray,palette.gold,palette.blue,palette.green,palette.red,palette.navy],to:dashboardLink("/roadmaps"),links:statusLinks("/roadmaps",["DRAFT","SUBMITTED","PARTIALLY_APPROVED","APPROVED","RETURNED","CLOSED"])});
  add(d.enabled.evaluations,d.evaluations,{id:"evaluations",group:"rh",title:"Cycle des évaluations",scope:current,description:"Évaluations par étape, y compris les archives.",icon:Award,kind:"bar",labels:["Brouillons","Auto-évaluées","Responsable","Validées RH","Archivées"],values:e?[e.draft,e.selfReviewed,e.managerReviewed,e.hrValidated,rest(e.total,e.draft,e.selfReviewed,e.managerReviewed,e.hrValidated)]:undefined,colors:[palette.gray,palette.blue,palette.gold,palette.green,palette.navy],to:dashboardLink("/evaluations"),links:statusLinks("/evaluations",["DRAFT","SELF_REVIEWED","MANAGER_REVIEWED","HR_VALIDATED","ARCHIVED"])});
  add(d.enabled.reports,d.reports,{id:"reports",group:"activity",title:"Rapports par état",scope:current,description:"Rapports de gestion par étape de validation.",icon:FileBarChart2,kind:"doughnut",labels:["Brouillons","Prêts","Validés","Archivés"],values:r?[rest(r.total,r.ready,r.validated,r.archived),r.ready,r.validated,r.archived]:undefined,colors:[palette.gray,palette.gold,palette.green,palette.navy],metric:r?totalText(r.total):undefined,to:dashboardLink("/reports"),links:statusLinks("/reports",["DRAFT","READY","VALIDATED","ARCHIVED"])});
  add(d.enabled.training,d.training,{id:"training",group:"rh",title:"Activité des formations",scope:"Indicateurs distincts · état actuel",description:"Inscriptions demandées, approuvées ou confirmées, et terminées avec résultat suivi. Les indicateurs ne sont pas cumulés.",icon:GraduationCap,kind:"column",labels:["Demandées","Approuv./confirm.","Terminées"],values:tr?[tr.requested,tr.approved,tr.completed]:undefined,colors:[palette.gold,palette.navy,palette.green],to:"/trainings",links:[dashboardLink("/trainings",{tab:"enrollments",status:"REQUESTED"}),dashboardLink("/trainings",{tab:"enrollments"}),dashboardLink("/trainings",{tab:"enrollments",status:"COMPLETED"})]});
  const stages=["APPLIED","SCREENING","INTERVIEW","OFFERED","HIRED","REJECTED","WITHDRAWN"];
  add(d.enabled.recruitment,d.recruitment,{id:"recruitment",group:"rh",title:"Candidatures par étape",scope:current,description:"Nombre de candidatures dans chaque étape du recrutement.",icon:BriefcaseBusiness,kind:"bar",labels:["Reçues","Présélection","Entretien","Offre","Recrutées","Refusées","Retirées"],values:rec?stages.map(stage=>rec.pipeline.find(x=>x._id===stage)?.total??0):undefined,colors:[palette.blue,palette.navy,palette.gold,palette.teal,palette.green,palette.red,palette.gray],to:dashboardLink("/recruitment",{tab:"applications"}),links:statusLinks("/recruitment",stages,{tab:"applications"})});
  add(d.enabled.payroll,d.payroll,{id:"payroll",group:"rh",title:"Bulletins de paie",scope:d.month+" · nombre de bulletins",description:"Nombre de bulletins par état pour le mois courant, sans exposer les montants individuels.",icon:Wallet,kind:"doughnut",labels:["Brouillons","Approuvés","Payés","Annulés"],values:pay?["DRAFT","APPROVED","PAID","CANCELLED"].map(status=>pay.counts.find(x=>x._id===status)?.count??0):undefined,colors:[palette.gray,palette.gold,palette.green,palette.red],to:dashboardLink("/payroll",{period:d.month}),links:statusLinks("/payroll",["DRAFT","APPROVED","PAID","CANCELLED"],{period:d.month})});
  const roles=["TENANT_ADMIN","DIRECTION","RH_MANAGER","SERVICE_MANAGER","AGENT"] as const;
  add(d.enabled.users,d.users,{id:"users",group:"personnel",title:"Comptes par rôle",scope:current,description:"Comptes utilisateurs actifs et inactifs, répartis par rôle.",icon:UsersRound,kind:"bar",labels:roles.map(role=>roleLabels[role]),values:u?roles.map(role=>u.byRole.find(x=>x.role===role)?.count??0):undefined,colors,to:"/users",links:roles.map(role=>dashboardLink("/users",{role}))});
  add(d.enabled.users,d.users,{id:"users-status",group:"personnel",title:"État des comptes",scope:current,description:"Comptes actifs ou désactivés.",icon:UsersRound,kind:"doughnut",labels:["Actifs","Inactifs"],values:u?[u.active,u.inactive]:undefined,colors:[palette.green,palette.gray],metric:u?fmt.format(u.total):undefined,to:"/users",links:statusLinks("/users",["ACTIVE","INACTIVE"])});
  add(d.enabled.organization,d.organization,{id:"organization",group:"personnel",title:"Structure organisationnelle",scope:"Unités actives et inactives",description:"Directions et services visibles dans votre périmètre organisationnel.",icon:Building2,kind:"bar",labels:["Dir. actives","Dir. inactives","Serv. actifs","Serv. inactifs"],values:org?[org.activeDirections,rest(org.directions,org.activeDirections),org.activeServices,rest(org.services,org.activeServices)]:undefined,colors:[palette.green,palette.gray,palette.teal,palette.blue],to:"/organisation"});
  add(d.enabled.adminCommunication,d.adminCommunication,{id:"com-admin",group:"activity",title:"Communications de l’entreprise",scope:"30 derniers jours · éléments actifs",description:"Communications et messages actifs créés dans les 30 derniers jours. Aucun contenu privé n’est chargé dans le tableau de bord.",icon:MessageCircle,kind:"column",labels:["Communications","Messages"],values:adminCom?[adminCom.communications,adminCom.messages]:undefined,colors:[palette.navy,palette.teal],to:dashboardLink("/piece-transfers",{view:"STATS"}),links:[dashboardLink("/piece-transfers",{view:"STATS"}),dashboardLink("/piece-transfers",{view:"MESSAGES"})]});
  add(d.enabled.communication,d.communication,{id:"com",group:"activity",title:"Mes communications",scope:"Activité personnelle · état actuel",description:"Messages envoyés et reçus dans votre périmètre personnel, et communications non lues. Les catégories ne s’additionnent pas.",icon:MessageCircle,kind:"column",labels:["Envoyés","Reçus","Non lues"],values:com?[com.messagesSent,com.messagesReceived,com.unread]:undefined,colors:[palette.navy,palette.teal,palette.gold],to:"/piece-transfers",links:["/piece-transfers","/piece-transfers","/piece-transfers?unread=1"]});
  const visible=charts.filter(c=>group==="all"||c.group===group);
  const hasData=charts.some(c=>c.values!==undefined),loading=d.settingsState.isLoading||d.account.isPending;
  const configurationError=d.settingsState.isError||d.account.isError;
  function exportData(){
    const rows:unknown[][]=[["Graphique","Catégorie","Valeur","Unité","Périmètre"],...charts.flatMap(c=>c.values===undefined?[[c.title,"Données indisponibles","","",c.scope]]:c.labels.flatMap((label,i)=>[[c.title,label,c.values?.[i],c.unit??"",c.scope],...(c.series??[]).map(series=>[c.title,series.label+" — "+label,series.values[i],c.unit??"",c.scope])]))];
    downloadSummary(rows);setNotice("Synthèse téléchargée.");
  }
  function refresh(){setNotice("");if(d.settingsState.isError)void d.settingsState.refetch();if(d.account.isError)void d.account.refetch();void d.refresh();}
  return <section className="db-home">
    <header className="db-dashboard-head">
      <div><h2>Tableau de bord</h2><div className="db-dashboard-meta"><span>{d.user?roleLabels[d.user.role]:"Votre espace"}</span><span className="db-meta-dot"/><span>{dateFormatter.format(new Date(now))}</span>{hasData&&<><span className="db-meta-dot"/><span>Actualisé à {timeFormatter.format(new Date(d.updatedAt))}</span></>}</div></div>
      <div className="db-tools">
        {d.enabled.attendance&&<label className="db-period"><CalendarDays size={14}/><span className="db-period-label">Pointage</span><select aria-label="Période du pointage" value={period} onChange={evt=>setPeriod(evt.target.value as Period)}>{Object.entries(periodLabels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>}
        <button className="db-icon-button db-tool" type="button" disabled={d.isFetching||loading} onClick={refresh} title="Actualiser" data-tooltip="Actualiser" aria-label="Actualiser"><RefreshCw size={16} className={d.isFetching?"db-spin":""}/></button>
        <button className="db-icon-button db-tool" type="button" onClick={exportData} disabled={!hasData} title="Exporter les graphiques en CSV" data-tooltip="Exporter CSV" aria-label="Exporter les données des graphiques en CSV"><ArrowDownToLine size={16}/></button>
      </div>
    </header>
    {charts.length>0&&<nav className="db-tabs" aria-label="Catégories de graphiques"><button type="button" aria-pressed={group==="all"} onClick={()=>setGroup("all")}>Tous</button>{(Object.keys(groupLabels) as Group[]).filter(key=>charts.some(c=>c.group===key)).map(key=><button type="button" key={key} aria-pressed={group===key} onClick={()=>setGroup(key)}>{groupLabels[key]}</button>)}</nav>}
    {notice&&<p className="db-status" role="status">{notice}</p>}
    {configurationError&&<div className="db-alert" role="alert"><TriangleAlert size={15}/> Configuration indisponible. Actualisez pour réessayer.</div>}
    {!!d.errors.length&&<details className="db-alert"><summary>Données temporairement indisponibles : {d.errors.map(x=>x.name).join(", ")}</summary>{d.errors.map(x=><p key={x.name}>{x.name} : {getApiErrorMessage(x.query.error)}</p>)}</details>}
    {loading&&<p className="db-status" role="status">Préparation des graphiques…</p>}
    {!loading&&!configurationError&&!charts.length&&<p className="db-status">Aucun indicateur disponible pour les modules autorisés.</p>}
    <div className="db-chart-grid">{(visible.length?visible:charts).map(chart=><ChartCard key={chart.id} chart={chart}/>)}</div>
  </section>;
}

/** Preserve the existing charts and only mount the selected view's queries. */
export default function DashboardHomePage() {
  const { user } = useAuth();
  const settings = useTenantSettings();
  const account = useSaasAccount();
  const [dashboardParams, setDashboardParams] = useSearchParams();
  const requestedView = dashboardParams.get("view");
  const view = requestedView === "kpi" || requestedView === "general" || requestedView === "periodic" ? requestedView : "performance";
  const setView = (next: "performance" | "general" | "kpi" | "periodic") => {
    const params = new URLSearchParams(dashboardParams);
    if (next === "performance") params.delete("view");
    else params.set("view", next);
    setDashboardParams(params);
  };
  const flags = settings.settings?.featureFlags;
  const permissions = ["tasks", "roadmaps", "evaluations"] as const;
  const permitted = permissions.filter(module => user && flags?.[module] &&
    canAccessModulePath(user.role, "/" + module) && isModuleAllowedForPath("/" + module, account.data?.modules));
  if (settings.isLoading || account.isPending) return <p className="db-status" role="status">Préparation du tableau de bord…</p>;
  if (!permitted.length || settings.isError || account.isError) return <DashboardGeneralPage/>;
  const allowTasks = permitted.includes("tasks"), allowRoadmaps = permitted.includes("roadmaps");
  const allowReports = Boolean(user && canOpenPeriodicReport(user.role, flags, account.data?.modules));
  const activeView = (view === "kpi" && !allowTasks && !allowRoadmaps || view === "periodic" && !allowReports) ? "performance" : view;
  return <>
    <nav className="dashboard-view-switch" aria-label="Vues du tableau de bord">
      <button type="button" aria-pressed={activeView === "performance"} onClick={() => setView("performance")}><Activity size={17} aria-hidden="true"/> Performances</button>
      {(allowTasks || allowRoadmaps) && <button type="button" aria-pressed={activeView === "kpi"} onClick={() => setView("kpi")}><Target size={17} aria-hidden="true"/> Suivi des KPI</button>}
      {allowReports && <button type="button" aria-pressed={activeView === "periodic"} onClick={() => setView("periodic")}><FileBarChart2 size={17} aria-hidden="true"/> Rapports périodiques</button>}
      <button type="button" aria-pressed={activeView === "general"} onClick={() => setView("general")}><LayoutDashboard size={17} aria-hidden="true"/> Vue générale</button>
    </nav>
    {activeView === "performance" ? <DashboardPerformancePanel accessKey={permitted.join(":")}/> : activeView === "kpi" ? <KpiTrackingPanel allowTasks={allowTasks} allowRoadmaps={allowRoadmaps}/> : activeView === "periodic" ? <PeriodicReportPanel accessKey={permitted.join(":") + ":reports"}/> : <DashboardGeneralPage/>}
  </>;
}
