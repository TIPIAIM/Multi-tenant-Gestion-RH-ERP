export type GalleryKind = "MEDIA" | "DOCUMENTS" | "LINKS" | "AUDIO";
type SearchableFile = { originalFileName: string; mimeType?: string; status?: string; canView: boolean; canDownload: boolean };

export function normalizeDiscussionText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr");
}

export function matchesDiscussionText(term: string, ...values: (string | undefined)[]): boolean {
  const normalized = normalizeDiscussionText(term.trim());
  return !normalized || values.some(value => value !== undefined && normalizeDiscussionText(value).includes(normalized));
}

export function galleryFileMatches(file: SearchableFile, kind: GalleryKind, term = "", sender?: string, caption?: string): boolean {
  if (file.status === "DELETED" || (!file.canView && !file.canDownload) || kind === "LINKS") return false;
  const mime = (file.mimeType ?? "").toLowerCase();
  const correctType = kind === "MEDIA" ? mime.startsWith("image/") : kind === "AUDIO" ? mime.startsWith("audio/") : Boolean(mime) && !mime.startsWith("image/") && !mime.startsWith("audio/");
  return correctType && matchesDiscussionText(term, file.originalFileName, sender, caption);
}

const dayFormatter = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" });
export function groupGalleryByDate<T extends { createdAt?: string }>(records: readonly T[]): { day: string; records: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const date = record.createdAt ? new Date(record.createdAt) : null;
    const day = date && Number.isFinite(date.getTime()) ? dayFormatter.format(date) : "Date inconnue";
    const group = groups.get(day);
    if (group) group.push(record); else groups.set(day, [record]);
  }
  return [...groups].map(([day, records]) => ({ day, records }));
}
