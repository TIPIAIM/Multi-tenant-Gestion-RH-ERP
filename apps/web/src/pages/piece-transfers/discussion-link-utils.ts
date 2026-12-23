type SharedLink = { href: string; text: string; start: number; end: number };

/** A shared link is never a remote preview request. Only HTTP(S) destinations are accepted. */
export function extractDiscussionLinks(text?: string): SharedLink[] {
  if (!text) return [];
  const matches: SharedLink[] = [];
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const value = match[0].replace(/[.,;!?)\]}]+$/, "");
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol) || !url.hostname || url.username || url.password) continue;
      const start = match.index ?? 0;
      matches.push({ href: url.href, text: value, start, end: start + value.length });
    } catch { /* Malformed URLs remain plain text. */ }
  }
  return matches;
}
