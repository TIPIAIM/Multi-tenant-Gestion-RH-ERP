import type { FeatureFlagSettings } from "./settings.types";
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
  const segment = (path.split(/[?#]/)[0]!.split("/").filter(Boolean)[0] ?? "").toLowerCase();
  return Object.hasOwn(routeFeatures, segment) ? routeFeatures[segment] : undefined;
}
