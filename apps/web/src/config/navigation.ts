import type {LucideIcon} from "lucide-react";
import {Award,Wallet,Send,Building2,CalendarDaysIcon,CheckSquare2,Clock3Icon,FileBarChart2,LayoutDashboard,MapPinned,Settings2,Users,UsersRound,GraduationCap,BriefcaseBusiness,} from "lucide-react";
import type {UserRole} from "../features/auth/auth.types";
import { modulePath } from "./module-path";
import { featureForPath } from "../features/settings/module-access";
import type { FeatureFlagSettings } from "../features/settings/settings.types";
import { isModuleAllowedForPath, type ModuleAccess } from "../features/saas/module-access";
import { Files, DatabaseBackup, FileBadge, FileCheck2, ShieldCheck, CreditCard } from "lucide-react";

export type NavigationItem={label:string;to:string;icon:LucideIcon;roles:readonly UserRole[];available:boolean;badge?:string};
export type NavigationGroup={label:string;items:NavigationItem[]};
const allRoles:readonly UserRole[]=["TENANT_ADMIN","DIRECTION","RH_MANAGER","SERVICE_MANAGER","AGENT"];
export const roleLabels:Record<UserRole,string>={TENANT_ADMIN:"Administrateur",DIRECTION:"Direction",RH_MANAGER:"Responsable RH",SERVICE_MANAGER:"Chef de service",AGENT:"Agent"};
const navigationGroups:NavigationGroup[]=[
 {label:"Pilotage",items:[
  {label:"Tableau de bord",to:"/dashboard",icon:LayoutDashboard,roles:allRoles,available:true},
 ]},
 {label:"Organisation",items:[
  {label:"Structure organisationnelle",to:"/organisation",icon:Building2,roles:["TENANT_ADMIN","DIRECTION","RH_MANAGER","SERVICE_MANAGER"],available:true},
  {label:"Agents",to:"/agents",icon:Users,roles:["TENANT_ADMIN","DIRECTION","RH_MANAGER","SERVICE_MANAGER"],available:true},
  {label:"Utilisateurs",to:"/users",icon:UsersRound,roles:["TENANT_ADMIN","RH_MANAGER"],available:true},
 ]},
 {label:"Activités",items:[
  {label:"Tous les fichiers",to:"/files",icon:Files,roles:["TENANT_ADMIN","RH_MANAGER"],available:true},
  {label:"Communications",to:"/piece-transfers",icon:Send,roles:allRoles,available:true},
  {label:"Tâches",to:"/tasks",icon:CheckSquare2,roles:allRoles,available:true},
  {label:"Feuilles de route",to:"/roadmaps",icon:MapPinned,roles:allRoles,available:true},
 ]},
 {label:"Ressources humaines",items:[
  {label:"Paie",to:"/payroll",icon:Wallet,roles:["TENANT_ADMIN","RH_MANAGER","AGENT"],available:true},
  {label:"Pointage",to:"/attendance",icon:Clock3Icon,roles:allRoles,available:true},
  {label:"Congés & absences",to:"/leaves",icon:CalendarDaysIcon,roles:allRoles,available:true},
  {label:"Rapports",to:"/reports",icon:FileBarChart2,roles:["TENANT_ADMIN","DIRECTION","RH_MANAGER","SERVICE_MANAGER"],available:true},
  {label:"Évaluations",to:"/evaluations",icon:Award,roles:allRoles,available:true},
  {label:"Attestations",to:"/attestations",icon:FileCheck2,roles:allRoles,available:true},
  {label:"Certificats",to:"/certificats",icon:FileBadge,roles:allRoles,available:true},
  {label:"Formations",to:"/trainings",icon:GraduationCap,roles:allRoles,available:true},
  {
  label: "Recrutement",
  to: "/recruitment",
  icon: BriefcaseBusiness,
  roles: ["TENANT_ADMIN", "RH_MANAGER"],
  available: true,
},
 ]},
 {label:"Paramètres",items:[{
  label:"Configuration",to:"/settings",icon:Settings2,roles:["TENANT_ADMIN","RH_MANAGER","DIRECTION","SERVICE_MANAGER"],available:true},
  {
  label: "Journal de sécurité",
  to: "/audit",
  icon: ShieldCheck,
  roles: ["TENANT_ADMIN"],
  available: true,
}, {
  label: "Sauvegardes",
  to: "/backups",
  icon: DatabaseBackup,
  roles: ["TENANT_ADMIN"],
  available: true,
},
]
},
 {label:"Commercial",items:[{label:"Abonnement",to:"/abonnement",icon:CreditCard,roles:["TENANT_ADMIN"],available:true}]},
];
export function getNavigationGroups(role:UserRole):NavigationGroup[]{return navigationGroups.map(group=>({...group,items:group.items.filter(item=>item.roles.includes(role))})).filter(group=>group.items.length>0);}

export function canAccessModulePath(role: UserRole, pathname: string): boolean {
  const path = modulePath(pathname);
  if (path === "/") return allRoles.includes(role);
  return navigationGroups.some(group => group.items.some(item => item.available && item.to === path && item.roles.includes(role)));
}

export function getAccessibleNavigationGroups(role: UserRole, flags?: FeatureFlagSettings, access?: Partial<ModuleAccess>) {
  return getNavigationGroups(role).map(group => ({ ...group, items: group.items.filter(item => {
    const feature = featureForPath(item.to);
    return item.available && isModuleAllowedForPath(item.to, access) && (!feature || flags?.[feature] === true);
  }) })).filter(group => group.items.length > 0);
}

export function firstAvailableModule(role: UserRole, flags?: FeatureFlagSettings, access?: Partial<ModuleAccess>) {
  return getAccessibleNavigationGroups(role, flags, access)[0]?.items[0]?.to ?? (isModuleAllowedForPath("/abonnement", access) ? "/abonnement" : "/acces-restreint");
}
