const accents: Record<string, string> = {
  a: "[aàáâãäå]", e: "[eéèêë]", i: "[iíìîï]", o: "[oóòôöõ]",
  u: "[uúùûü]", c: "[cç]", n: "[nñ]", y: "[yÿý]",
};

/** French-language, literal search: user input cannot introduce regex operators. */
export function discussionSearchPattern(input: string): RegExp {
  const folded = input.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return new RegExp([...folded].map(letter => accents[letter] ?? letter.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(""), "i");
}

type FileKind = "MEDIA" | "DOCUMENTS" | "AUDIO";

/** A filename hit must belong to the requested type, not to another file in the same message. */
export function discussionFileSearchCondition(kind: FileKind, search?: string): Record<string, unknown> {
  const mimeType = kind === "MEDIA" ? /^image\//i : kind === "AUDIO" ? /^audio\//i : /^(?!(?:image|audio)\/).+/i;
  const available = { mimeType, status: { $ne: "DELETED" } };
  const legacy = { "attachment.mimeType": mimeType, "attachment.status": { $ne: "DELETED" } };
  const matchingType = { $or: [{ attachments: { $elemMatch: available } }, legacy] };
  if (!search?.trim()) return matchingType;
  const term = discussionSearchPattern(search.trim());
  return { $or: [
    { $and: [matchingType, { $or: [{ body: term }, { senderNameSnapshot: term }] }] },
    { attachments: { $elemMatch: { ...available, originalFileName: term } } },
    { ...legacy, "attachment.originalFileName": term },
  ] };
}
