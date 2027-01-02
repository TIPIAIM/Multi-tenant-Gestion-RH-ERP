import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, BellRing, CalendarClock, Check, ClipboardCheck, Clock3, MapPinned, X } from "lucide-react";
import { useAuth } from "../auth/auth.context";
import { api } from "../../lib/api";
import { notificationPollingInterval } from "./polling-interval";
import "./deadline-reminder.css";

type NoticeItem = {
  kind: "task" | "roadmap";
  resourceId: string;
  itemId?: string;
  title: string;
  reference: string;
  dueAt: string;
};
type Reminder = NoticeItem & { key: string; stage: number };
type ReminderData = { items: Reminder[]; total: number };
type Escalation = {
  key: string; level: "service" | "department" | "company"; thresholdHours: number; expiresAt: string;
  taskTotal: number; roadmapTotal: number; total: number; items: NoticeItem[];
};
const dateFormatter = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Conakry" });
const isSupervisor = (role: string) => ["SERVICE_MANAGER", "DIRECTION", "RH_MANAGER", "TENANT_ADMIN"].includes(role);
const noticeLink = (item: NoticeItem) => item.kind === "task" ? "/tasks?task=" + encodeURIComponent(item.resourceId)
  : "/roadmaps?roadmap=" + encodeURIComponent(item.resourceId) + "&item=" + encodeURIComponent(item.itemId ?? "");

function EscalationNotice({ digest, headingId, dismiss }: { digest: Escalation; headingId: string; dismiss: () => void }) {
  const level = digest.level === "service" ? "Votre service" : digest.level === "department" ? "Votre département" : "Votre organisation";
  return createPortal(
    <aside className="deadline-reminder deadline-reminder--urgent deadline-reminder--digest" role="dialog" aria-modal="false" aria-labelledby={headingId}
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); dismiss(); } }}>
      <div className="deadline-reminder__head">
        <span className="deadline-reminder__bell"><BellRing size={21} aria-hidden="true" /></span>
        <div className="deadline-reminder__heading">
          <h2 id={headingId}>Relance hiérarchique</h2>
          <span className="deadline-reminder__stage"><Clock3 size={13} aria-hidden="true" /> Retards de {digest.thresholdHours} h ou plus</span>
        </div>
        <button className="deadline-reminder__close" type="button" onClick={dismiss} aria-label="Fermer la relance" title="Fermer la relance"><X size={20} /></button>
      </div>
      <div className="deadline-reminder__digest-summary" role="status" aria-live="polite">
        <strong>{level} · {digest.total} en retard</strong>
        <div className="deadline-reminder__digest-counts">
          <span><ClipboardCheck size={16} aria-hidden="true" /> <b>{digest.taskTotal}</b> tâche(s)</span>
          <span><MapPinned size={16} aria-hidden="true" /> <b>{digest.roadmapTotal}</b> objectif(s)</span>
        </div>
      </div>
      <div className="deadline-reminder__digest-list" aria-label="Échéances les plus anciennes">
        {digest.items.map(item => {
          const Icon = item.kind === "task" ? ClipboardCheck : MapPinned;
          return <Link className="deadline-reminder__digest-item" key={item.kind+":"+item.resourceId+":"+ (item.itemId ?? "")}
            to={noticeLink(item)} onClick={dismiss}>
            <Icon size={17} aria-hidden="true" />
            <span><strong>{item.title}</strong><small>{item.reference} · <time dateTime={item.dueAt}>{dateFormatter.format(new Date(item.dueAt))}</time></small></span>
            <ArrowUpRight size={15} aria-hidden="true" />
          </Link>;
        })}
      </div>
      {digest.total > digest.items.length && <p className="deadline-reminder__remaining">{digest.total - digest.items.length} autre(s) retard(s) dans vos modules.</p>}
      <div className="deadline-reminder__actions">
        <button type="button" className="deadline-reminder__open" onClick={dismiss}><Check size={16} aria-hidden="true" /> J'ai compris</button>
      </div>
    </aside>, document.body);
}

type NoticeOptions = { tasks: boolean; roadmaps: boolean; taskReminders: boolean; roadmapReminders: boolean; escalations: boolean; settingsVersion: number };
function DeadlineSession({ tenantId, userId, role, tasks, roadmaps, taskReminders, roadmapReminders, escalations, settingsVersion }: NoticeOptions & { tenantId: string; userId: string; role: string }) {
  const headingId = useId();
  const client = useQueryClient();
  const queryKey = ["deadline-reminders", tenantId, userId, role, tasks, roadmaps, taskReminders, roadmapReminders, settingsVersion] as const;
  const escalationKey = ["performance-escalations", tenantId, userId, role, tasks, roadmaps, escalations, settingsVersion] as const;
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const query = useQuery({
    queryKey,
    enabled: (tasks && taskReminders) || (roadmaps && roadmapReminders),
    queryFn: async ({ signal }) => (await api.get<{ data: ReminderData }>("/workspace-notices/deadlines", { signal })).data.data,
    retry: false,
    staleTime: 10_000,
    refetchInterval: current => notificationPollingInterval(current.state, 30_000),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const escalation = useQuery({
    queryKey: escalationKey,
    enabled: escalations && isSupervisor(role),
    queryFn: async ({ signal }) => (await api.get<{ data: Escalation | null }>("/workspace-notices/performance-escalations", { signal })).data.data,
    retry: false,
    staleTime: 60_000,
    refetchInterval: current => {
      const status = (current.state.error as { response?: { status?: number } } | null)?.response?.status;
      return status === 401 || status === 402 || status === 403 ? false : current.state.error ? 180_000 : 120_000;
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const items = (query.isError ? [] : query.data?.items ?? []).filter(item =>
    !dismissed.has(item.key) && +new Date(item.dueAt) > Date.now() &&
    (item.kind === "task" ? tasks && taskReminders : roadmaps && roadmapReminders));
  const active = items[0];
  const candidate = escalations && isSupervisor(role) && !escalation.isError ? escalation.data : null;
  const digest = candidate && !dismissed.has(candidate.key) && +new Date(candidate.expiresAt) > Date.now()
    && (tasks || !candidate.taskTotal) && (roadmaps || !candidate.roadmapTotal) ? candidate : null;

  function dismiss(item: Reminder) {
    setDismissed(old => new Set([...old, item.key]));
    void api.put("/workspace-notices/deadlines/acknowledge", { key: item.key }).then(() => {
      client.setQueryData<ReminderData>(queryKey, current => current ? {
        items: current.items.filter(value => value.key !== item.key),
        total: Math.max(0, current.total - 1),
      } : current);
      void client.invalidateQueries({ queryKey });
    }).catch(() => { /* Never block the interface; the reminder may reappear next session. */ });
  }
  function dismissDigest(item: Escalation) {
    setDismissed(old => new Set([...old, item.key]));
    void api.put("/workspace-notices/performance-escalations/acknowledge", { key: item.key }).then(() => {
      client.setQueryData<Escalation | null>(escalationKey, current => current?.key === item.key ? null : current);
      void client.invalidateQueries({ queryKey: escalationKey });
    }).catch(() => { /* Never block the interface; the reminder may reappear next session. */ });
  }
  if (!active) return digest ? <EscalationNotice digest={digest} headingId={headingId} dismiss={() => dismissDigest(digest)} /> : null;
  const urgent = active.stage <= 24;
  const Icon = active.kind === "task" ? ClipboardCheck : MapPinned;
  const count = Math.max(items.length, (query.data?.total ?? items.length) - (query.data?.items.filter(item => dismissed.has(item.key)).length ?? 0));

  return createPortal(
    <aside className={"deadline-reminder" + (urgent ? " deadline-reminder--urgent" : "")}
      role="dialog" aria-modal="false" aria-labelledby={headingId}
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); dismiss(active); } }}>
      <div className="deadline-reminder__head">
        <span className="deadline-reminder__bell"><BellRing size={21} aria-hidden="true" /></span>
        <div className="deadline-reminder__heading">
          <h2 id={headingId}>Échéance proche</h2>
          <span className="deadline-reminder__stage"><Clock3 size={13} aria-hidden="true" /> Échéance sous {active.stage} h</span>
        </div>
        <button className="deadline-reminder__close" type="button" onClick={() => dismiss(active)}
          aria-label="Fermer le rappel" title="Fermer le rappel"><X size={20} /></button>
      </div>
      <div key={active.key} className="deadline-reminder__body" role="status" aria-live="polite" aria-atomic="true">
        <div className="deadline-reminder__type"><Icon size={15} aria-hidden="true" /> {active.kind === "task" ? "Tâche" : "Objectif de feuille de route"} <span>{active.reference}</span></div>
        <strong className="deadline-reminder__title">{active.title}</strong>
        <div className="deadline-reminder__date"><CalendarClock size={16} aria-hidden="true" /> Échéance : <time dateTime={active.dueAt}>{dateFormatter.format(new Date(active.dueAt))}</time></div>
      </div>
      <div className="deadline-reminder__actions">
        <button type="button" className="deadline-reminder__dismiss" onClick={() => dismiss(active)}><Check size={16} aria-hidden="true" /> J'ai compris</button>
        <Link className="deadline-reminder__open" to={noticeLink(active)} onClick={() => dismiss(active)}>
          Consulter <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </div>
      {count > 1 && <div className="deadline-reminder__remaining">{count - 1} autre{count > 2 ? "s" : ""} échéance{count > 2 ? "s" : ""} à consulter</div>}
    </aside>, document.body);
}

export default function DeadlineReminderModal(options: NoticeOptions) {
  const { user } = useAuth();
  if (!user || (!options.tasks && !options.roadmaps)) return null;
  return <DeadlineSession key={user.tenantId + ":" + user.id + ":" + user.role}
    tenantId={user.tenantId} userId={user.id} role={user.role} {...options} />;
}