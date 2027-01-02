import { useId, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, BellRing, CalendarClock, Check, ClipboardCheck, Clock3, MapPinned, X } from "lucide-react";
import { useAuth } from "../auth/auth.context";
import { api } from "../../lib/api";
import { notificationPollingInterval } from "./polling-interval";
import "./deadline-reminder.css";

type Reminder = {
  key: string;
  kind: "task" | "roadmap";
  resourceId: string;
  itemId?: string;
  title: string;
  reference: string;
  dueAt: string;
  stage: 24 | 48;
};
type ReminderData = { items: Reminder[]; total: number };
const dateFormatter = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Conakry" });

function DeadlineSession({ tenantId, userId, role, tasks, roadmaps }: { tenantId: string; userId: string; role: string; tasks: boolean; roadmaps: boolean }) {
  const headingId = useId();
  const client = useQueryClient();
  const queryKey = ["deadline-reminders", tenantId, userId, role] as const;
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.get<{ data: ReminderData }>("/workspace-notices/deadlines", { signal })).data.data,
    retry: false,
    staleTime: 10_000,
    refetchInterval: current => notificationPollingInterval(current.state, 30_000),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const status = (query.error as { response?: { status?: number } } | null)?.response?.status;
  const items = (query.data?.items ?? []).filter(item =>
    !dismissed.has(item.key) && +new Date(item.dueAt) > Date.now() &&
    (item.kind === "task" ? tasks : roadmaps));
  const active = items[0];
  function dismiss(item: Reminder) {
    // Immediately free the interface; a successful server acknowledgment is
    // durable across devices. If the connection fails, it can reappear next login.
    setDismissed(old => new Set([...old, item.key]));
    void api.put("/workspace-notices/deadlines/acknowledge", { key: item.key }).then(() => {
      client.setQueryData<ReminderData>(queryKey, current => current ? {
        items: current.items.filter(value => value.key !== item.key),
        total: Math.max(0, current.total - 1),
      } : current);
      void client.invalidateQueries({ queryKey });
    }).catch(() => { /* The user is never blocked by a failed acknowledgment. */ });
  }
  if (!active || status === 401 || status === 403 || status === 402) return null;
  const urgent = active.stage === 24;
  const Icon = active.kind === "task" ? ClipboardCheck : MapPinned;
  const link = active.kind === "task" ? "/tasks?task=" + encodeURIComponent(active.resourceId)
    : "/roadmaps?roadmap=" + encodeURIComponent(active.resourceId) + "&item=" + encodeURIComponent(active.itemId ?? "");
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
        <button type="button" className="deadline-reminder__dismiss" onClick={() => dismiss(active)}><Check size={16} aria-hidden="true" /> J’ai compris</button>
        <Link className="deadline-reminder__open" to={link} onClick={() => dismiss(active)}>
          Consulter <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </div>
      {count > 1 && <div className="deadline-reminder__remaining">{count - 1} autre{count > 2 ? "s" : ""} échéance{count > 2 ? "s" : ""} à consulter</div>}
    </aside>, document.body);
}

export default function DeadlineReminderModal({ tasks, roadmaps }: { tasks: boolean; roadmaps: boolean }) {
  const { user } = useAuth();
  if (!user || (!tasks && !roadmaps)) return null;
  return <DeadlineSession key={user.tenantId + ":" + user.id + ":" + user.role}
    tenantId={user.tenantId} userId={user.id} role={user.role} tasks={tasks} roadmaps={roadmaps} />;
}

