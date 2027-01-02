import DeadlineReminderModal from "../features/notifications/DeadlineReminderModal";
import { useChangedInputs } from "../lib/use-changed-inputs";
import { WorkspaceNoticePanel } from "../features/notifications/WorkspaceNotices";
import TaskNotificationsPanel from "../pages/tasks/TaskNotificationsPanel";
import { noticeModule, useWorkspaceNotices } from "../features/notifications/workspace-notices";
import { modulePath } from "../config/module-path";
import LeaveNotificationToasts from "../features/leaves/LeaveNotificationToasts";
import RoadmapNotificationToasts from "../features/roadmaps/RoadmapNotificationToasts";
import TaskNotificationToasts from "../features/tasks/TaskNotificationToasts";
import { useTaskNoticePopups } from "../features/tasks/task-popup-query";

import ConnectedUserAvatar from "../features/auth/ConnectedUserAvatar";

import { useTenantSettings } from "../features/settings/settings.context";
import { appearanceVariables } from "../features/settings/settings.appearance";
import CommunicationMentionNotice from "../features/piece-transfers/CommunicationMentionNotice";
import { useSaasAccount } from "../features/saas/saas-api";
import { isModuleAllowedForPath } from "../features/saas/module-access";
//FADES-RH-COM
import { 
    useEffect,
    useState,
    useRef,
    Suspense,
  } from "react";

   import { useQuery } from "@tanstack/react-query";
  import {
    Bell,
    BellRing,
    ChevronDown,
    LogOut,
    KeyRound,
    CreditCard,
    Menu,
    PanelLeftClose,
    PanelLeftOpen,
    Search,
    ShieldCheck,
    X,
  } from "lucide-react";
  import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
  import { getAccessibleNavigationGroups, roleLabels } from "../config/navigation";
  import { searchNavigationGroups } from "../config/navigation-search";
  import { useAuth } from "../features/auth/auth.context";
  import { getCurrentTenant } from "../features/tenant/tenant.api";
  import "./dashboard-layout.css";
  import "./sidebar-hover.css";
  import "./communication-notifications.css";
  import "./sidebar-navigation.css";
  import { usePieceTransferNotifications } from "../features/piece-transfers/use-piece-transfer-notifications";
  export default function DashboardLayout() {
    const { user, logout } = useAuth();
    const saasAccount = useSaasAccount();
    const location = useLocation();
    const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({});
    const navigate = useNavigate();
    const { settings: publishedSettings } = useTenantSettings();
    const showNotificationPopups = publishedSettings?.notifications.enabled !== false &&
      publishedSettings?.notifications.inAppEnabled !== false;
    const workspaceNotices = useWorkspaceNotices(user, Boolean(publishedSettings && showNotificationPopups));
    const communicationsAllowed = isModuleAllowedForPath("/piece-transfers", saasAccount.data?.modules);
    const tasksAllowed = isModuleAllowedForPath("/tasks", saasAccount.data?.modules);
    const roadmapsAllowed = isModuleAllowedForPath("/roadmaps", saasAccount.data?.modules);
    const leavesAllowed = isModuleAllowedForPath("/leaves", saasAccount.data?.modules);
    const taskPopups = useTaskNoticePopups(user?.tenantId, user?.id, Boolean(tasksAllowed && user?.role === "AGENT" && showNotificationPopups && publishedSettings?.featureFlags.tasks));
    const activeNoticeModule = noticeModule(location.pathname);
    const noticeStatus = (workspaceNotices.error as { response?: { status?: number } } | null)?.response?.status;
    const taskStatus = (taskPopups.error as { response?: { status?: number } } | null)?.response?.status;
    const noticeData = showNotificationPopups && noticeStatus !== 401 && noticeStatus !== 403 ? workspaceNotices.data : undefined;
    const activeNotices = activeNoticeModule && isModuleAllowedForPath(location.pathname, saasAccount.data?.modules) ? noticeData?.[activeNoticeModule] : undefined;
    const notificationsQuery = usePieceTransferNotifications(communicationsAllowed);
    const unreadMessages = notificationsQuery.data?.unreadMessages ?? 0;
    const unreadCommunications = notificationsQuery.data?.unreadCommunications ?? 0;
    const notificationsKnown = Boolean(notificationsQuery.data) && !notificationsQuery.isError;
    const notificationLabel = !notificationsKnown
      ? notificationsQuery.isError ? "Notifications momentanément indisponibles" : "Vérification des messages non lus"
      : unreadMessages > 0
        ? `${unreadMessages} message${unreadMessages > 1 ? "s" : ""} non lu${unreadMessages > 1 ? "s" : ""} dans ${unreadCommunications} communication${unreadCommunications > 1 ? "s" : ""}`
        : "Aucun message non lu";

    const [isSidebarOpen, setIsSidebarOpen] = useState(false);
    const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
      try { return window.localStorage.getItem("fades-rh-sidebar-collapsed") !== "false"; }
      catch { return true; }
    });
    const [isSidebarHovered, setIsSidebarHovered] = useState(false);
    const [isSidebarFocused, setIsSidebarFocused] = useState(false);
    const [isPreviewSuppressed, setIsPreviewSuppressed] = useState(false);
    const [moduleQuery, setModuleQuery] = useState("");
    const [isSearchFocused, setIsSearchFocused] = useState(false);
    const [searchFocusRequest, setSearchFocusRequest] = useState(0);
    const handledFocusRequest = useRef(0);
    const isSidebarPreview = isSidebarCollapsed && !isSidebarOpen && !isPreviewSuppressed && (isSidebarHovered || isSidebarFocused || isSearchFocused || Boolean(moduleQuery.trim()));
    const isVisuallyCollapsed = isSidebarCollapsed && !isSidebarPreview && !isSidebarOpen;
    const sidebarRef = useRef<HTMLElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const navigationRef = useRef<HTMLElement>(null);
    const menuButtonRef = useRef<HTMLButtonElement>(null);
    const profileRef = useRef<HTMLDivElement>(null);
    const profileButtonRef = useRef<HTMLButtonElement>(null);
    const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
    const [isLoggingOut, setIsLoggingOut] = useState(false);
    const tenantQuery = useQuery({
      queryKey: ["current-tenant", user?.tenantId],
      queryFn: getCurrentTenant,
      staleTime: 1000 * 60 * 10,
    });
    useEffect(() => {
      try { window.localStorage.setItem("fades-rh-sidebar-collapsed", String(isSidebarCollapsed)); }
      catch { /* Le stockage bloqué ne doit pas bloquer la navigation. */ }
    }, [isSidebarCollapsed]);
    useEffect(() => {
      const desktop = window.matchMedia("(min-width: 1024px)");
      const handleChange = () => {
        setIsSidebarHovered(false);
        setIsSidebarFocused(false);
        setIsPreviewSuppressed(false);
        setIsSearchFocused(false);
        setModuleQuery("");
        if (desktop.matches) setIsSidebarOpen(false);
      };
      desktop.addEventListener("change", handleChange);
      return () => desktop.removeEventListener("change", handleChange);
    }, []);
    useEffect(() => {
      if (!isSidebarOpen) return;
      const sidebar = sidebarRef.current;
      const menuButton = menuButtonRef.current;
      const focusables = () => Array.from(sidebar?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), [tabindex="0"]',
      ) ?? []).filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
      const focusTimer = window.setTimeout(() => { if (!sidebar?.contains(document.activeElement)) focusables()[0]?.focus(); }, 220);
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); setIsSidebarOpen(false); setModuleQuery(""); }
        if (event.key !== "Tab") return;
        const elements = focusables();
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (!first || !last) { event.preventDefault(); return; }
        if (!sidebar?.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
        else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      };
      document.addEventListener("keydown", onKeyDown);
      return () => {
        window.clearTimeout(focusTimer);
        document.removeEventListener("keydown", onKeyDown);
        if (document.activeElement && sidebar?.contains(document.activeElement)) menuButton?.focus();
      };
    }, [isSidebarOpen]);
    useEffect(() => {
      if (handledFocusRequest.current === searchFocusRequest || isVisuallyCollapsed) return;
      searchInputRef.current?.focus();
      handledFocusRequest.current = searchFocusRequest;
    }, [searchFocusRequest, isVisuallyCollapsed, isSidebarOpen]);
    useEffect(() => {
      const keyboardSearch = (event: KeyboardEvent) => {
        if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.key.toLowerCase() !== "m" || event.repeat || event.defaultPrevented) return;
        if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
        if (document.querySelector('dialog[open], [aria-modal="true"]:not(#dashboard-sidebar)')) return;
        event.preventDefault(); setIsPreviewSuppressed(false); setIsSidebarFocused(true);
        if (!window.matchMedia("(min-width: 1024px)").matches) setIsSidebarOpen(true);
        setSearchFocusRequest((current) => current + 1);
      };
      document.addEventListener("keydown", keyboardSearch);
      return () => document.removeEventListener("keydown", keyboardSearch);
    }, []);
    useEffect(() => {
      if (!isSidebarPreview) return;
      const closeOutside = (event: PointerEvent) => {
        if (event.target instanceof Node && !sidebarRef.current?.contains(event.target)) {
          setModuleQuery(""); setIsSearchFocused(false); setIsSidebarHovered(false); setIsSidebarFocused(false);
        }
      };
      document.addEventListener("pointerdown", closeOutside);
      return () => document.removeEventListener("pointerdown", closeOutside);
    }, [isSidebarPreview]);
    useEffect(() => {
      if (!isProfileMenuOpen) return;
      const onPointerDown = (event: PointerEvent) => {
        if (event.target instanceof Node && !profileRef.current?.contains(event.target)) setIsProfileMenuOpen(false);
      };
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") { setIsProfileMenuOpen(false); profileButtonRef.current?.focus(); }
      };
      document.addEventListener("pointerdown", onPointerDown);
      document.addEventListener("keydown", onKeyDown);
      return () => {
        document.removeEventListener("pointerdown", onPointerDown);
        document.removeEventListener("keydown", onKeyDown);
      };
    }, [isProfileMenuOpen]);
    if (useChangedInputs([location.pathname, location.search])) {
      setIsSidebarOpen(false);
      setIsProfileMenuOpen(false);
      setModuleQuery("");
      setIsSearchFocused(false);
    }
    useEffect(() => {
      if (!isSidebarOpen) {
        return;
      }
      const previousOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      return () => {
        document.body.style.overflow = previousOverflow;
      };
    }, [isSidebarOpen]);
    if (!user) {
      return null;
    }
    const accountRoleLabel = saasAccount.data?.owner ? "Propriétaire SaaS" : roleLabels[user.role];
    const navigationGroups = getAccessibleNavigationGroups(user.role, publishedSettings?.featureFlags, saasAccount.data?.modules)
      .filter(group => group.label !== "Commercial" || Boolean(saasAccount.data))
      .map(group => group.label === "Commercial" && saasAccount.data?.operator
        ? { ...group, items: group.items.map(item => ({ ...item, label: "Administration SaaS" })) } : group);
    const hasSubscription = navigationGroups.some(group => group.items.some(item => item.to === "/abonnement"));
    if (!hasSubscription && saasAccount.data && (saasAccount.data.operator || (navigationGroups.length === 0 && isModuleAllowedForPath("/abonnement", saasAccount.data.modules)))) {
      navigationGroups.push({ label: "Commercial", items: [{
        label: saasAccount.data.operator ? "Administration SaaS" : "Abonnement",
        to: "/abonnement", icon: CreditCard, roles: [user.role], available: true,
      }] });
    }
    const visibleNavigationGroups = searchNavigationGroups(navigationGroups, moduleQuery);
    const visibleModules = visibleNavigationGroups.flatMap(group => group.items);
    const searchingModules = Boolean(moduleQuery.trim());
    const activeNavigationItem = navigationGroups
      .flatMap((group) => group.items)
      .find(
        (item) =>
          item.available &&
          modulePath(location.pathname) === item.to,
      );
    const pageTitle = activeNavigationItem?.label ?? (modulePath(location.pathname) === "/abonnement" ? "Abonnement" : "Tableau de bord");
    const organizationName = publishedSettings?.institution.shortName ?? tenantQuery.data?.name ?? "Mon organisation";
    const logoUrl = publishedSettings?.branding.logoUrl || tenantQuery.data?.branding.logoUrl;
    const tenantTheme = appearanceVariables(publishedSettings?.branding ?? tenantQuery.data?.branding);
    const sidebarClassName = [
      "dashboard-sidebar",
      isSidebarOpen ? "is-open" : "",
      isVisuallyCollapsed ? "is-collapsed" : "",
      isSidebarPreview ? "is-preview" : "",
    ]
      .filter(Boolean)
      .join(" ");
    function activateSidebarSearch(): void {
      setIsPreviewSuppressed(false); setIsSidebarFocused(true);
      if (!window.matchMedia("(min-width: 1024px)").matches) setIsSidebarOpen(true);
      setSearchFocusRequest((current) => current + 1);
    }
    function closeMobileSidebar(): void { setIsSidebarOpen(false); setModuleQuery(""); setIsSearchFocused(false); }
    function toggleSidebar(): void {
      if (isSidebarCollapsed) { setIsPreviewSuppressed(false); setIsSidebarCollapsed(false); }
      else {
        setModuleQuery(""); setIsSearchFocused(false); setIsSidebarHovered(false); setIsSidebarFocused(false);
        setIsPreviewSuppressed(true); setIsSidebarCollapsed(true);
      }
    }
    function moduleDestination(path: string): string {
      if (path === "/piece-transfers" && unreadMessages > 0) return `${path}?unread=1`;
      if (path === "/tasks" && user?.role === "AGENT" && showNotificationPopups && (taskPopups.data?.unreadCount ?? 0) > 0) return `${path}?notifications=1`;
      return path;
    }
    function resetModuleSearch(): void { setModuleQuery(""); setIsSearchFocused(false); setIsSidebarOpen(false); }
    function focusModule(index: number): void {
      const links = Array.from(navigationRef.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? []);
      links[index]?.focus();
    }
    function openFirstModule(): void {
      const first = visibleModules[0];
      if (!first || !searchingModules) return;
      resetModuleSearch(); navigate(moduleDestination(first.to));
      window.requestAnimationFrame(() => document.getElementById("main-content")?.focus());
    }
    async function handleLogout(): Promise<void> {
      setIsLoggingOut(true);
      try {
        await logout();
      } finally {
        setIsLoggingOut(false);
        setIsProfileMenuOpen(false);
      }
    }
    return (
      <div
        className={`dashboard-app ${
          isSidebarCollapsed ? "is-sidebar-collapsed" : ""
        }`}
        style={tenantTheme}
      >
        <a className="ui-skip-link" href="#main-content">Aller au contenu</a>
        <button className={`dashboard-sidebar-backdrop ${isSidebarOpen ? "is-visible" : ""}`} type="button" tabIndex={-1} aria-hidden={!isSidebarOpen} aria-label="Fermer le menu" onClick={closeMobileSidebar}/>
        <aside ref={sidebarRef} id="dashboard-sidebar" className={sidebarClassName} aria-label="Navigation principale" role={isSidebarOpen ? "dialog" : undefined} aria-modal={isSidebarOpen || undefined}
          onPointerLeave={() => { setIsSidebarHovered(false); setIsPreviewSuppressed(false); }}
          onPointerCancel={() => setIsSidebarHovered(false)}
          onFocusCapture={(event) => {
            if (window.matchMedia("(min-width: 1024px)").matches && event.target.matches(":focus-visible")) {
              if (!event.target.closest(".dashboard-sidebar-toggle")) setIsPreviewSuppressed(false);
              setIsSidebarFocused(true);
              if (event.target.closest(".dashboard-sidebar-search-launch")) setSearchFocusRequest((current) => current + 1);
            }
          }}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setIsSidebarFocused(false);
          }}
        >
          <div className="sidebar-background-orb sidebar-orb-one" />
          <div className="sidebar-background-orb sidebar-orb-two" />
          <div className="sidebar-background-grid" />
          <div className="dashboard-sidebar-content">
            <div className="dashboard-sidebar-top">
            <div className="dashboard-sidebar-toolbar">
              <div className="dashboard-brand-shell" title={`${organizationName} - Organisation active`}
                onPointerEnter={event => {
                  // Expand from the brand, not a navigation row: moving the
                  // rows under the pointer can otherwise open a different module.
                  if (event.pointerType === "mouse" && window.matchMedia("(min-width: 1024px) and (hover: hover) and (pointer: fine)").matches) {
                    setIsPreviewSuppressed(false); setIsSidebarHovered(true);
                  }
                }}>
                <div className="dashboard-logo-wrap">
                  {logoUrl ? <img src={logoUrl} alt={`Logo de ${organizationName}`} className="dashboard-tenant-logo" /> : <span className="dashboard-brand-name">RH</span>}
                </div>
              </div>
              {!isSidebarOpen && <button className="dashboard-sidebar-toggle" aria-controls="dashboard-sidebar" aria-expanded={!isVisuallyCollapsed} aria-pressed={!isSidebarCollapsed} type="button" onClick={toggleSidebar}
                aria-label={isSidebarCollapsed ? isSidebarPreview ? "Garder la barre latérale ouverte" : "Déployer la barre latérale" : "Réduire la barre latérale"} data-tooltip={isSidebarCollapsed ? isSidebarPreview ? "Garder ouverte" : "Déployer" : "Réduire"} title={isSidebarCollapsed ? isSidebarPreview ? "Garder la barre latérale ouverte" : "Déployer la barre latérale" : "Réduire la barre latérale"}>
                {isSidebarCollapsed ? <PanelLeftOpen size={17}/> : <PanelLeftClose size={17}/>}
              </button>}
              {isSidebarOpen && <button
                className="dashboard-sidebar-close"
                type="button"
                aria-label="Fermer le menu"
                data-tooltip="Fermer le menu"
                onClick={closeMobileSidebar}
              >
                <X size={20} />
              </button>}
            </div>
              {isVisuallyCollapsed && !isSidebarOpen && <button className="dashboard-sidebar-search-launch" type="button" aria-label="Rechercher un module" aria-keyshortcuts="Alt+M" title="Rechercher un module (Alt+M)" data-tooltip="Rechercher un module" onClick={activateSidebarSearch}><Search size={17}/></button>}
              <form className="dashboard-sidebar-search" role="search" aria-label="Recherche des modules" onSubmit={event => { event.preventDefault(); openFirstModule(); }}>
                <label htmlFor="sidebar-module-search"><Search size={16} aria-hidden="true"/></label>
                <input id="sidebar-module-search" ref={searchInputRef} type="text" inputMode="search" autoComplete="off" spellCheck={false} maxLength={80} aria-label="Rechercher un module" aria-controls="dashboard-navigation" aria-keyshortcuts="Alt+M" placeholder="Rechercher un module" value={moduleQuery}
                  onFocus={() => setIsSearchFocused(true)} onBlur={() => setIsSearchFocused(false)}
                  onChange={event => { setModuleQuery(event.target.value); navigationRef.current?.scrollTo({ top: 0 }); }}
                  onKeyDown={event => {
                    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); focusModule(event.key === "ArrowDown" ? 0 : visibleModules.length - 1); }
                    if (event.key === "Escape" && moduleQuery) { event.preventDefault(); event.stopPropagation(); setModuleQuery(""); }
                  }}/>
                {moduleQuery ? <button type="button" aria-label="Effacer la recherche" title="Effacer" onClick={() => { setModuleQuery(""); searchInputRef.current?.focus(); }}><X size={15}/></button> : !isSidebarOpen && <kbd aria-hidden="true" title="Alt+M">Alt M</kbd>}
              </form>
            </div>
            <nav className="dashboard-navigation" ref={navigationRef} id="dashboard-navigation" aria-label="Modules disponibles" onKeyDown={event => {
              if (!searchingModules || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
              const links = Array.from(navigationRef.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? []);
              const index = links.indexOf(document.activeElement as HTMLAnchorElement);
              if (index < 0) return;
              event.preventDefault(); const next = index + (event.key === "ArrowDown" ? 1 : -1);
              if (next < 0) searchInputRef.current?.focus(); else focusModule(Math.min(next, links.length - 1));
            }}>
              {searchingModules && <span role="status" aria-live="polite" className="dashboard-sidebar-search-count">{visibleModules.length} module{visibleModules.length !== 1 ? "s" : ""}</span>}
              {searchingModules && visibleModules.length === 0 && <div className="dashboard-sidebar-empty"><Search size={20}/><span>Aucun module trouvé.</span><button type="button" onClick={() => { setModuleQuery(""); searchInputRef.current?.focus(); }}>Effacer la recherche</button></div>}
              {visibleNavigationGroups.map((group, index) => {
                const expanded = isVisuallyCollapsed || searchingModules || !closedGroups[group.label];
                const groupId = `dashboard-nav-group-${index}`;
                return (
                <section key={group.label} className="dashboard-nav-group">
                  <button type="button" className="dashboard-nav-group-title" aria-expanded={expanded}
                    aria-controls={groupId} disabled={searchingModules}
                    onClick={() => setClosedGroups(current => ({ ...current, [group.label]: !current[group.label] }))}>
                    {group.label}<ChevronDown size={14} aria-hidden="true" />
                  </button>
                  <div id={groupId} className="dashboard-nav-group-panel" data-expanded={expanded} inert={!expanded}>
                  <div className="dashboard-nav-list">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isCommunications = item.to === "/piece-transfers";
                      const module = noticeModule(item.to);
                      const notices = module ? noticeData?.[module] : undefined;
                      // A due date is an actionable commercial reminder, not an unread message.
                      const subscriptionReminder = item.to === "/abonnement" && user.role === "TENANT_ADMIN" && !saasAccount.data?.operator
                        ? saasAccount.data?.license.reminder : null;
                      // For agents, use the existing personal-task unread source, not a duplicate activity counter.
                      const count = module === "tasks" && user.role === "AGENT"
                        ? (showNotificationPopups && publishedSettings?.featureFlags.tasks && taskStatus !== 401 && taskStatus !== 403 ? taskPopups.data?.unreadCount ?? 0 : 0)
                        : notices?.unread ?? 0;
                      const moduleLabel = subscriptionReminder ? `${item.label} · ${subscriptionReminder.days > 0 ? `échéance dans ${subscriptionReminder.days} jours` : "échéance dépassée"}` : count > 0 ? `${item.label} · ${count} notification${count > 1 ? "s" : ""} non lue${count > 1 ? "s" : ""}` : item.label;

                      return (
                        <NavLink
                          key={item.label}
                          to={moduleDestination(item.to)}
                          onClick={event => { if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) resetModuleSearch(); }}
                          data-tooltip={isCommunications ? `${item.label} · ${notificationLabel}` : moduleLabel}
                          aria-label={isCommunications ? `${item.label} · ${notificationLabel}` : moduleLabel}
                          title={isCommunications ? notificationLabel : moduleLabel}
                          className={({ isActive }) =>
                            `dashboard-nav-link ${isCommunications || count > 0 || subscriptionReminder ? "dashboard-communications-link" : ""} ${
                              isActive ? "is-active" : ""
                            }`
                          }
                        >
                          <span className="dashboard-nav-item-main">
                            <Icon size={18} />
                            <span>{item.label}</span>

                          </span>
                          {isCommunications && (
                            <span className={`dashboard-communication-status ${!notificationsKnown ? "is-unknown" : unreadMessages > 0 ? "has-unread" : "is-clear"}`} aria-hidden="true">
                              {unreadMessages > 0 ? <BellRing size={14} /> : <Bell size={14} />}
                              {unreadMessages > 0 ? <span className="dashboard-communication-count">{unreadMessages > 99 ? "99+" : unreadMessages}</span> : <span className="dashboard-communication-dot" />}
                            </span>
                          )}
                          {count > 0 && (
                            <span className="dashboard-communication-status dashboard-module-notice has-unread" aria-hidden="true">
                              <span className="dashboard-communication-count">{count > 99 ? "99+" : count}</span>
                            </span>
                          )}
                          {subscriptionReminder && <span className="dashboard-communication-status dashboard-module-notice has-unread" aria-hidden="true"><span className="dashboard-communication-count">!</span></span>}
                        </NavLink>
                      );
                    })}
                  </div>
                  </div>
                </section>
                );
              })}
            </nav>
            <div className="dashboard-sidebar-footer">
              <div className="dashboard-security-status" title={`${user.fullName} · ${accountRoleLabel}`}>
                <ShieldCheck size={16} />
                   <span>{accountRoleLabel}</span>
              </div>
            </div>
          </div>
        </aside>
        <div className="dashboard-main">
          <header className="dashboard-topbar">
            <div className="dashboard-topbar-left">
              <button
                className="dashboard-menu-button"
                ref={menuButtonRef}
                aria-controls="dashboard-sidebar"
                aria-expanded={isSidebarOpen}
                type="button"
                aria-label="Ouvrir le menu"
                onClick={() => setIsSidebarOpen(true)}
              >
                <Menu size={21} />
              </button>
              <div className="dashboard-page-heading">
               
                <h1>{pageTitle}</h1>
              </div>
            </div>
            <div className="dashboard-topbar-right">
             
              {communicationsAllowed && <NavLink to={unreadMessages > 0 ? "/piece-transfers?unread=1" : "/piece-transfers"}
                className={`dashboard-communication-shortcut ${!notificationsKnown ? "is-unknown" : unreadMessages > 0 ? "has-unread" : "is-clear"}`}
                aria-label={`Communications · ${notificationLabel}`} title={notificationLabel}>
                {unreadMessages > 0 ? <BellRing size={19} /> : <Bell size={19} />}
                {unreadMessages > 0 ? <span className="dashboard-communication-count">{unreadMessages > 99 ? "99+" : unreadMessages}</span> : <span className="dashboard-communication-dot" />}
              </NavLink>}
              <div ref={profileRef} className="dashboard-profile-container">
                <button
                  className="dashboard-profile-button"
                  ref={profileButtonRef}
                  aria-label="Menu du compte"
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={isProfileMenuOpen}
                  onClick={() =>
                    setIsProfileMenuOpen((currentValue) => !currentValue)
                  }
                >
                  <span className="dashboard-profile-avatar">
                    <ConnectedUserAvatar />
                  </span>
                   
                  <ChevronDown size={17} />
                </button>
                {isProfileMenuOpen && (
                  <div className="dashboard-profile-menu" role="menu">
                    <div className="dashboard-profile-menu-info">
                      <strong>{user.fullName}</strong>
                      <span>{user.email}</span>
                    </div>
                    <button type="button" role="menuitem" onClick={() => { setIsProfileMenuOpen(false); navigate("/change-password"); }}>
                      <KeyRound size={16} />
                      <span>Modifier le mot de passe</span>
                    </button>
                    <button type="button" role="menuitem" onClick={() => { setIsProfileMenuOpen(false); navigate("/confidentialite"); }}>
                      <ShieldCheck size={16} />
                      <span>Confidentialité et données</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleLogout()}
                      disabled={isLoggingOut}
                    >
                      <LogOut size={17} />
                      <span>
                        {isLoggingOut
                          ? "Déconnexion..."
                          : "Se déconnecter"}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>
          <main id="main-content" tabIndex={-1} className="dashboard-content">
            <span className="communication-sr-only" role="status" aria-live="polite" aria-atomic="true">{notificationLabel}</span>
            {showNotificationPopups && <>
              {publishedSettings && <DeadlineReminderModal tasks={tasksAllowed && publishedSettings.featureFlags.tasks} roadmaps={roadmapsAllowed && publishedSettings.featureFlags.roadmaps} taskReminders={publishedSettings.notifications.taskReminderEnabled !== false} roadmapReminders={publishedSettings.notifications.roadmapReminderEnabled !== false} escalations={publishedSettings.notifications.overdueEscalationEnabled !== false} settingsVersion={publishedSettings.activeVersion} />}
              {communicationsAllowed && <CommunicationMentionNotice />}
              {tasksAllowed && publishedSettings?.featureFlags.tasks !== false && <TaskNotificationToasts />}
              {roadmapsAllowed && <RoadmapNotificationToasts />}
              {leavesAllowed && <LeaveNotificationToasts />}
              {tasksAllowed && activeNoticeModule === "tasks" && user && ["AGENT", "DIRECTION", "SERVICE_MANAGER", "RH_MANAGER", "TENANT_ADMIN"].includes(user.role) && publishedSettings?.featureFlags.tasks && <TaskNotificationsPanel />}
              {activeNoticeModule && activeNotices && !(activeNoticeModule === "tasks" && user?.role === "AGENT") && <WorkspaceNoticePanel key={`${user?.tenantId}:${user?.id}:${activeNoticeModule}`} module={activeNoticeModule} notices={activeNotices} />}
            </>}
            <Suspense fallback={<span className="ui-sr-only" role="status">Chargement du module…</span>}>
              <Outlet />
            </Suspense>
          </main>
        </div>
      </div>
    );
  }
