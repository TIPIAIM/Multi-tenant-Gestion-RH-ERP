/**
 * Presentation-only helpers shared by the report exporters.
 * Stored report data and calculations remain untouched.
 */
export function normalizeReportText(value?: string | null): string {
  return (value ?? "").replace(/[ \t\r\n]+/g, " ").trim();
}

export function normalizeReportParagraphs(value?: string | null): string[] {
  return (value ?? "").replace(/\r\n?/g, "\n").split("\n").map(line => line.trim());
}

/** Split very wide tables evenly; retain the identifying column in every part. */
export function reportColumnGroups(count: number, maxColumns = 7): number[][] {
  if (!Number.isFinite(count) || count <= 0) return [];
  count = Math.floor(count);
  const limit = Math.max(2, Math.floor(maxColumns));
  if (count <= limit) return [Array.from({ length: count }, (_, index) => index)];

  const parts = Math.ceil((count - 1) / (limit - 1));
  const baseSize = Math.floor((count - 1) / parts);
  const remainder = (count - 1) % parts;
  let offset = 1;
  return Array.from({ length: parts }, (_, index) => {
    const size = baseSize + (index < remainder ? 1 : 0);
    const group = [0, ...Array.from({ length: size }, (_, item) => offset + item)];
    offset += size;
    return group;
  });
}

/** The descriptive column needs more room than numerical indicators. */
export function reportColumnWidths(count: number): number[] {
  if (count < 1) return [];
  if (count === 1) return [100];
  const first = count <= 3 ? 100 / count : count <= 5 ? 30 : 25;
  return [first, ...Array.from({ length: count - 1 }, () => (100 - first) / (count - 1))];
}

export type ReportRange = { top: number; bottom: number };
export type ReportTableRange = ReportRange & { header: ReportRange };
export type ReportPageSlice = { start: number; end: number; header?: ReportRange };

/** Horizontal cuts must not cross a rendered line, card, or table row. */
export function safeReportBreaks(points: number[], protectedRanges: ReportRange[]): number[] {
  const sortedRanges = protectedRanges.filter(range => range.bottom > range.top)
    .sort((left, right) => left.top - right.top);
  const merged: ReportRange[] = [];
  for (const range of sortedRanges) {
    const last = merged[merged.length - 1];
    // Adjacent ranges may share a valid boundary. Merge only overlaps.
    if (last && range.top < last.bottom) last.bottom = Math.max(last.bottom, range.bottom);
    else merged.push({ ...range });
  }
  let cursor = 0;
  return [...new Set(points.filter(Number.isFinite))].sort((left, right) => left - right)
    .filter(point => {
      while (cursor < merged.length && point >= merged[cursor].bottom) cursor++;
      const range = merged[cursor];
      return !range || point <= range.top;
    });
}

/** Reserve space to repeat column labels if a table continues on another page. */
export function paginateReport(totalHeight: number, pageHeight: number, breakpoints: number[], tables: ReportTableRange[] = []): ReportPageSlice[] {
  if (!(totalHeight > 0) || !(pageHeight > 0)) return [];
  const pages: ReportPageSlice[] = [];
  const safe = [...new Set(breakpoints)].sort((left, right) => left - right);
  let start = 0;
  while (start < totalHeight) {
    const table = tables.find(item => start >= item.header.bottom && start < item.bottom);
    const header = table?.header;
    const headerHeight = header ? header.bottom - header.top : 0;
    const repeated = headerHeight > 0 && headerHeight < pageHeight * 0.3 ? header : undefined;
    const available = Math.max(1, pageHeight - (repeated ? headerHeight + 6 : 0));
    const target = Math.min(totalHeight, start + available);
    let end = target;
    if (target < totalHeight) {
      const candidates = safe.filter(point => point > start + 1 && point <= target);
      if (candidates.length) {
        // If the only safe break would leave an almost-empty page, do not
        // discard it: preserve the next row or heading in full.
        end = candidates[candidates.length - 1];
      }
    }
    pages.push({ start, end, header: repeated });
    start = end;
  }
  return pages;
}
