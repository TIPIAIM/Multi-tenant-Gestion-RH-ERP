export type PreviewKind = "pdf" | "image" | "audio" | "text" | "docx" | "xlsx" | "pptx" | "unsupported";

export type CommunicationFileReference = {
  transferId: string;
  messageId?: string;
  index?: number;
  fileName: string;
  mimeType?: string;
  bytes?: number;
  canDownload: boolean;
};
export type CommunicationFileSource = CommunicationFileReference & { galleryItems?: readonly CommunicationFileReference[] };

export function sameCommunicationFile(a: CommunicationFileReference, b: CommunicationFileReference): boolean {
  return a.transferId === b.transferId && a.messageId === b.messageId && (a.index ?? 0) === (b.index ?? 0);
}

const rasterTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const audioTypes = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/x-m4a", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/wave"]);

/** Never render arbitrary HTML/SVG, even if the file has a misleading extension. */
export function previewKind(mime: string | undefined, name: string): PreviewKind {
  const type = (mime ?? "").split(";")[0]!.trim().toLowerCase();
  if (rasterTypes.has(type)) return "image";
  if (audioTypes.has(type)) return "audio";
  if (type === "application/pdf") return "pdf";
  if (type === "text/plain") return "text";
  if (type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "xlsx";
  if (type === "application/vnd.openxmlformats-officedocument.presentationml.presentation") return "pptx";
  if (type === "application/octet-stream" || type === "application/zip" || !type) {
    const extension = name.split(".").pop()?.toLowerCase();
    if (extension === "docx" || extension === "xlsx" || extension === "pptx") return extension;
  }
  return "unsupported";
}

export function hasPdfSignature(bytes: Uint8Array): boolean {
  // Reject HTML or arbitrary binary content disguised as a PDF.
  return /^\s*%PDF-\d\.\d/.test(new TextDecoder("ascii").decode(bytes.slice(0, 1024)));
}

export const MAX_PREVIEW_XML = 12 * 1024 * 1024;
export function allowedOfficePart(kind: "docx" | "xlsx" | "pptx", name: string): boolean {
  if (kind === "docx") return name === "word/document.xml";
  if (kind === "xlsx") return /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(name);
  return /^ppt\/slides\/slide\d+\.xml$/.test(name);
}

export function spreadsheetColumn(reference: string): number {
  const letters = reference.match(/^[A-Z]+/i)?.[0]?.toUpperCase() ?? "";
  return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}
