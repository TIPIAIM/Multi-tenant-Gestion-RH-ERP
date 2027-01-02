import type { Roadmap, RoadmapItemInput } from "../../features/roadmaps/roadmap.types";

export type RoadmapItemForm = RoadmapItemInput & { localId: string };

export type RoadmapFormState = {
  calendarYear: string;
  title: string;
  overview: string;
  items: RoadmapItemForm[];
};

export function createEmptyItem(): RoadmapItemForm {
  return {
    localId:
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random()}`,
    title: "",
    description: "",
    kpiLabel: "",
    plannedPeriod: "",
    dueDate: "",
  };
}

export function buildInitialState(roadmap?: Roadmap | null): RoadmapFormState {
  return {
    calendarYear: String(roadmap?.calendarYear ?? new Date().getFullYear()),
    title: roadmap?.title ?? `Feuille de route annuelle ${new Date().getFullYear()}`,
    overview: roadmap?.overview ?? "",
    items: roadmap?.items?.length
      ? roadmap.items.map((item) => ({
          localId: item.id,
          title: item.title,
          description: item.description ?? "",
          kpiLabel: item.kpiLabel,
          plannedPeriod: item.plannedPeriod ?? "",
          dueDate: item.dueDate ? item.dueDate.slice(0, 10) : "",
        }))
      : [createEmptyItem()],
  };
}

/** Keep the existing payload and empty-line semantics independent of the accordion. */
export function sanitizeItems(items: RoadmapItemForm[]): RoadmapItemInput[] {
  return items
    .map((item) => ({
      title: item.title.trim(),
      description: item.description?.trim() || undefined,
      kpiLabel: item.kpiLabel.trim(),
      plannedPeriod: item.plannedPeriod?.trim() || undefined,
      dueDate: item.dueDate || undefined,
    }))
    .filter((item) =>
      item.title || item.description || item.kpiLabel || item.plannedPeriod || item.dueDate,
    );
}

export function isValidItem(item: RoadmapItemInput): boolean {
  return item.title.length >= 3 && item.kpiLabel.length >= 2;
}

export function itemStatus(item: RoadmapItemForm): "empty" | "incomplete" | "ready" {
  const [sanitized] = sanitizeItems([item]);
  return !sanitized ? "empty" : isValidItem(sanitized) ? "ready" : "incomplete";
}

export function initialExpandedItem(items: RoadmapItemForm[]): string | null {
  return items.find((item) => itemStatus(item) !== "ready")?.localId ?? null;
}
