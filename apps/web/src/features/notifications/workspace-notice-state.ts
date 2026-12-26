import { modulePath } from "../../config/module-path";

const noticeModules = ["tasks", "attendance", "leaves", "evaluations", "trainings", "roadmaps", "reports", "agents", "users", "organisation", "payroll", "recruitment", "attestations", "certificats", "settings", "files", "backups"] as const;
export type NoticeModule = typeof noticeModules[number];
export function noticeModule(path: string): NoticeModule | undefined {
  const key = modulePath(path).slice(1);
  return noticeModules.find(module => module === key);
}
