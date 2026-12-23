/** Helpers for the evaluation document rendering, without changing its data. */
export function normalizeEvaluationInline(value?: string | null): string {
  return (value ?? "").replace(/[ \t\r\n]+/g, " ").trim();
}

export function normalizeEvaluationParagraphs(value?: string | null): string[] {
  return (value ?? "").replace(/\r\n?/g, "\n").split("\n").map(line => line.trim());
}

/** Preserve blank lines and original codes, wrapping each paragraph independently. */
export function wrapEvaluationParagraphs(text: string, wrap: (line: string) => string[]): string[] {
  if (!text.trim()) return [];
  return normalizeEvaluationParagraphs(text).flatMap(line => line ? wrap(line) : [""]);
}

/** Determine how many full lines can fit in the available portion of a page. */
export function evaluationLinesThatFit(space: number, lineHeight: number, overhead = 0): number {
  if (!Number.isFinite(space) || !Number.isFinite(lineHeight) || lineHeight <= 0) return 0;
  return Math.max(0, Math.floor((space - overhead) / lineHeight));
}

export const EVALUATION_DOCUMENT_LAYOUT = {
  pageTop: 21,
  pageBottom: 277,
  margin: 15,
  width: 180,
  bodySize: 11,
  tableSize: 9.5,
} as const;
