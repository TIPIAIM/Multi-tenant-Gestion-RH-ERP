import { modulePath } from "../../config/module-path";

const noticeModules = ["tasks", "attendance", "leaves", "evaluations", "trainings", "roadmaps", "reports", "agents", "users", "organisation", "payroll", "recruitment", "attestations", "certificats", "settings", "files", "backups"] as const;
export type NoticeModule = typeof noticeModules[number];
export function noticeModule(path: string): NoticeModule | undefined {
  const key = modulePath(path).slice(1);
  return noticeModules.find(module => module === key);
}

export type NoticeItem = { _id: string; actorName?: string; title: string; createdAt: string; resourceId?: string; resourceVersion?: string; resourceKind?: string };
export type Notices = { unread: number; snapshot: string; items: NoticeItem[] };
export type WorkspaceNoticeData = Partial<Record<NoticeModule, Notices>>;

// Only subtract entries known to be present in this cache, never a newer event or an already-read item.
export function acknowledgeNoticeItems(current: Notices, ids: readonly string[]): Notices {
  const read = new Set(ids);
  const items = current.items.filter(item => !read.has(item._id));
  return { ...current, items, unread: Math.max(0, current.unread - (current.items.length - items.length)) };
}
export function acknowledgeNoticeSnapshot(current: Notices, through: string): Notices {
  if (Date.parse(current.snapshot) <= Date.parse(through)) return { ...current, unread: 0, items: [] };
  return acknowledgeNoticeItems(current, current.items.filter(item => Date.parse(item.createdAt) <= Date.parse(through)).map(item => item._id));
}
// Route allowlist: never navigate to a URL supplied by an event. Older or deleted
// resources remain consultable at module level without inventing record identifiers.
export function noticeDestination(module: NoticeModule, item: NoticeItem): { path: string; direct: boolean } {
  const base = `/${module}`;
  if (!item.resourceId || !/^[a-f\d]{24}$/i.test(item.resourceId)) return { path: base, direct: false };
  if (module === "leaves" && item.resourceKind === "balance") return { path: base, direct: false };
  const params: Partial<Record<NoticeModule, string>> = {
    tasks: "task", leaves: "request", roadmaps: "roadmap", evaluations: "evaluation",
    reports: "report", agents: "agent", users: "user", organisation: "unit", attendance: "attendance", payroll: "payroll", attestations: "document", certificats: "document",
  };
  if (module === "trainings" && item.resourceKind === "session") return { path: `${base}?session=${item.resourceId}`, direct: true };
  if (module === "trainings" && item.resourceKind === "need") return { path: `${base}?tab=needs&need=${item.resourceId}`, direct: true };
  if (module === "recruitment" && (item.resourceKind === "application" || item.resourceKind === "job")) return { path: `${base}?${item.resourceKind}=${item.resourceId}`, direct: true };
  const param = params[module];
  return param ? { path: `${base}?${param}=${encodeURIComponent(item.resourceId)}`, direct: true } : { path: base, direct: false };
}
