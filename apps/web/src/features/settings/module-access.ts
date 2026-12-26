import type { FeatureFlagSettings } from "./settings.types";
import { modulePath } from "../../config/module-path";
export const routeFeatures: Record<string, keyof FeatureFlagSettings> = {
  agents: "agents",
  tasks: "tasks",
  attendance: "attendance",
  leaves: "leave",
  roadmaps: "roadmaps",
  evaluations: "evaluations",
  reports: "reports",
  payroll: "payroll",
  trainings: "training",
  recruitment: "recruitment",
};
export function featureForPath(path: string) {
  const segment = modulePath(path).slice(1);
  return Object.hasOwn(routeFeatures, segment) ? routeFeatures[segment] : undefined;
}
