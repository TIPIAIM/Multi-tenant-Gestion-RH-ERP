import { useChangedInputs } from "../../lib/use-changed-inputs";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronLeft, ChevronRight, Download, FileText, LoaderCircle, Minus, Plus, RotateCcw, Search, X } from "lucide-react";
import { getApiErrorMessage } from "../../features/auth/auth.api";
import { downloadPieceTransferFile, downloadPieceTransferMessageFile, getCommunicationAttachmentPreview } from "../../features/piece-transfers/piece-transfer.api";
import { hasPdfSignature, previewKind, sameCommunicationFile, type CommunicationFileSource } from "./communication-document-utils";
import type { OfficePreview } from "./communication-office-preview";
import "./communication-file-viewer.css";

type Content = { kind: "pdf" | "image" | "audio"; url: string } | { kind: "document"; document: OfficePreview; format: string } | { kind: "unsupported"; reason: string };
type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; content: Content };

function fileSize(bytes?: number) { return bytes ? bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} Ko` : `${(bytes / 1024 / 1024).toFixed(1)} Mo` : ""; }
function Highlight({ value, search }: { value: string; search: string }) {
  if (!search) return <>{value}</>;
  const lower = value.toLocaleLowerCase("fr"), needle = search.toLocaleLowerCase("fr");
  const parts = []; let start = 0, index = lower.indexOf(needle); let matches = 0;
  while (index !== -1 && matches++ < 500) {
    parts.push(<span key={`text-${start}`}>{value.slice(start,index)}</span>, <mark key={`hit-${index}`}>{value.slice(index,index + needle.length)}</mark>);
    start = index + needle.length; index = lower.indexOf(needle,start);
  }
  return <>{parts}{value.slice(start)}</>;
}

function DocumentReader({ document, format }: { document: OfficePreview; format: string }) {
  const [sectionIndex, setSectionIndex] = useState(0);
  const [search, setSearch] = useState("");
  const current = document.sections[sectionIndex];
  if (!current) return <div className="comm-reader-placeholder"><FileText size={32}/><strong>Aucun contenu lisible dans ce fichier.</strong></div>;
  const needle = search.trim();
  const values = current.rows ? current.rows.flatMap(row => row.cells) : current.paragraphs ?? [];
  const matches = needle ? values.filter(value => value.toLocaleLowerCase("fr").includes(needle.toLocaleLowerCase("fr"))).length : 0;
  const columns = current.rows ? Math.max(0, ...current.rows.map(row => row.cells.length)) : 0;
  const columnName = (index: number) => { let label = ""; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) label = String.fromCharCode(65 + (n - 1) % 26) + label; return label; };
  return <div className="comm-reader-document">
    <div className="comm-reader-controls">
      {document.sections.length > 1 && <div className="comm-reader-page-nav"><button type="button" disabled={sectionIndex === 0} aria-label="Section précédente" onClick={() => setSectionIndex(n => n - 1)}><ChevronLeft size={17}/></button><select value={sectionIndex} aria-label="Choisir une section" onChange={event => setSectionIndex(Number(event.target.value))}>{document.sections.map((section, index) => <option key={index} value={index}>{section.title}</option>)}</select><button type="button" disabled={sectionIndex === document.sections.length - 1} aria-label="Section suivante" onClick={() => setSectionIndex(n => n + 1)}><ChevronRight size={17}/></button></div>}
      <label className="comm-reader-search"><Search size={15}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Rechercher dans le contenu" aria-label="Rechercher dans le contenu" maxLength={100}/>{search && <button type="button" aria-label="Effacer la recherche" onClick={() => setSearch("")}><X size={15}/></button>}</label>
      {needle && <small role="status">{matches} {current.rows ? "cellule(s)" : "paragraphe(s)"}</small>}
    </div>
    <div className="comm-reader-format-note">{format === "TXT" ? "Texte" : "Aperçu de lecture — la mise en page originale est conservée dans le fichier téléchargé."}{document.limited && " Affichage limité pour préserver les performances."}</div>
    <div className="comm-reader-document-scroll" key={sectionIndex}>
      {current.rows ? <div className="comm-reader-sheet"><table><thead><tr><th scope="col">#</th>{Array.from({length: columns}, (_, i) => <th scope="col" key={i}>{columnName(i)}</th>)}</tr></thead><tbody>{current.rows.map((row,i) => <tr key={i}><th scope="row">{row.number}</th>{Array.from({length:columns},(_,col) => <td key={col}><Highlight value={row.cells[col] ?? ""} search={needle}/></td>)}</tr>)}</tbody></table>{!current.rows.length && <p>Cette feuille est vide.</p>}</div>
      : <article className="comm-reader-paper">{(current.paragraphs ?? []).map((paragraph,index) => <p key={index}><Highlight value={paragraph} search={needle}/></p>)}{!current.paragraphs?.length && <p>Aucun texte extractible.</p>}</article>}
    </div>
  </div>;
}

export default function CommunicationFileViewer({ source, onClose, onAccess, onNavigate }: { source: CommunicationFileSource; onClose: () => void; onAccess: () => void; onNavigate?: (source: CommunicationFileSource) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [mediaFailed, setMediaFailed] = useState(false);
  const onAccessRef = useRef(onAccess);
  useLayoutEffect(() => {
    onAccessRef.current = onAccess;
  }, [onAccess]);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.showModal();
    return () => { element?.close(); if (previous?.isConnected) previous.focus(); };
  }, []);
  if (useChangedInputs([source, attempt])) {
    setState({ status: "loading" });
    setZoom(1);
    setMediaFailed(false);
  }
  useEffect(() => {
    const controller = new AbortController(); let url: string | undefined;
    const load = async () => {
      try {
        const blob = await getCommunicationAttachmentPreview(source.transferId, source.messageId, source.index ?? 0, controller.signal);
        if (controller.signal.aborted) return;
        onAccessRef.current();
        const kind = previewKind(blob.type, source.fileName);
        let content: Content;
        if (kind === "pdf" || kind === "image" || kind === "audio") {
          if (kind === "pdf" && !hasPdfSignature(new Uint8Array(await blob.slice(0, 1024).arrayBuffer()))) throw new Error("Le fichier PDF est invalide ou endommagé.");
          if (controller.signal.aborted) return;
          url = URL.createObjectURL(blob);
          content = { kind, url };
        } else if (kind === "text") {
          const limit = 512 * 1024;
          const plain = await blob.slice(0,limit).text();
          const lines = plain.split(/\r?\n/);
          content = { kind: "document", format: "TXT", document: { sections: [{ title: "Texte", paragraphs: lines.slice(0, 4000) }], limited: blob.size > limit || lines.length > 4000 } };
        } else if (kind === "docx" || kind === "xlsx" || kind === "pptx") {
          const { readOfficePreview } = await import("./communication-office-preview");
          if (controller.signal.aborted) return;
          content = { kind: "document", format: kind.toUpperCase(), document: await readOfficePreview(blob, kind) };
        } else content = { kind: "unsupported", reason: "Ce format ne dispose pas d'un lecteur intégré. Téléchargez le fichier pour l'ouvrir dans votre application habituelle." };
        if (!controller.signal.aborted) setState({ status: "ready", content });
      } catch (error) {
        if (!controller.signal.aborted) setState({ status: "error", message: getApiErrorMessage(error) });
      }
    };
    void load();
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [source, attempt]);
  async function download() {
    if (!source.canDownload || downloading) return;
    setDownloading(true); setDownloadError("");
    try {
      if (source.messageId) await downloadPieceTransferMessageFile(source.transferId, source.messageId, source.index ?? 0, source.fileName);
      else await downloadPieceTransferFile(source.transferId, source.fileName);
      onAccessRef.current();
    } catch (error) { setDownloadError(getApiErrorMessage(error)); }
    finally { setDownloading(false); }
  }
  const content = state.status === "ready" ? state.content : undefined;
  const galleryItems = source.galleryItems ?? [];
  const galleryIndex = galleryItems.findIndex(item => sameCommunicationFile(item, source));
  function navigateImage(offset: number) {
    const item = galleryItems[galleryIndex + offset];
    if (galleryIndex >= 0 && item && !downloading) onNavigate?.({ ...item, galleryItems });
  }
  return createPortal(<dialog ref={dialog} className="comm-file-viewer" aria-label={`Lecture de ${source.fileName}`} onCancel={event => { event.preventDefault(); onClose(); }} onKeyDown={event => { if (event.key === "Escape" || event.key === "Tab") event.stopPropagation(); }}>
    <div className="comm-reader-shell">
      <header className="comm-reader-header"><button type="button" autoFocus onClick={onClose} aria-label="Retour à la discussion" title="Retour"><ArrowLeft size={20}/></button><div><strong title={source.fileName}>{source.fileName}</strong><small>{[source.fileName.split(".").pop()?.toUpperCase(),fileSize(source.bytes)].filter(Boolean).join(" · ")}</small></div>{source.canDownload && <button type="button" disabled={downloading} onClick={() => void download()} aria-label="Télécharger le fichier original" title="Télécharger">{downloading ? <LoaderCircle size={18} className="is-spinning"/> : <Download size={19}/>}</button>}<button type="button" onClick={onClose} aria-label="Fermer le lecteur" title="Fermer"><X size={20}/></button></header>
      {downloadError && <div className="comm-reader-error" role="alert">{downloadError}</div>}
      {galleryIndex >= 0 && galleryItems.length > 1 && onNavigate && <nav className="comm-reader-gallery-nav" aria-label="Navigation entre les images"><button type="button" disabled={galleryIndex === 0 || downloading} aria-label="Image précédente" title="Précédente" onClick={() => navigateImage(-1)}><ChevronLeft size={19}/></button><span aria-live="polite">{galleryIndex + 1} / {galleryItems.length}</span><button type="button" disabled={galleryIndex === galleryItems.length - 1 || downloading} aria-label="Image suivante" title="Suivante" onClick={() => navigateImage(1)}><ChevronRight size={19}/></button></nav>}
      {state.status === "loading" ? <div className="comm-reader-placeholder" role="status"><LoaderCircle size={28} className="is-spinning"/><strong>Ouverture du document…</strong></div>
      : state.status === "error" ? <div className="comm-reader-placeholder" role="alert"><FileText size={32}/><strong>Impossible d'afficher l'aperçu.</strong><p>{state.message}</p><button type="button" onClick={() => setAttempt(n => n + 1)}>Réessayer</button></div>
      : content?.kind === "document" ? <DocumentReader document={content.document} format={content.format}/>
      : content?.kind === "pdf" ? <div className="comm-reader-pdf">{navigator.pdfViewerEnabled === false ? <div className="comm-reader-placeholder"><FileText size={32}/><strong>Lecteur PDF indisponible sur ce navigateur.</strong><p>Utilisez le téléchargement pour lire toutes les pages.</p></div> : <object data={content.url} type="application/pdf" aria-label={source.fileName}><div className="comm-reader-placeholder"><FileText size={32}/><strong>Aperçu PDF indisponible.</strong><p>Téléchargez le document original pour le lire.</p></div></object>}<small>Si le document ne s'affiche pas correctement, utilisez le téléchargement.</small></div>
      : content?.kind === "image" && !mediaFailed ? <><div className="comm-reader-image-tools"><button type="button" disabled={zoom <= .5} aria-label="Réduire" title="Réduire" onClick={() => setZoom(n => Math.max(.5,n - .25))}><Minus size={16}/></button><span>{Math.round(zoom * 100)} %</span><button type="button" disabled={zoom >= 3} aria-label="Agrandir" title="Agrandir" onClick={() => setZoom(n => Math.min(3,n + .25))}><Plus size={16}/></button><button type="button" aria-label="Réinitialiser le zoom" title="Réinitialiser" onClick={() => setZoom(1)}><RotateCcw size={16}/></button></div><div className="comm-reader-image"><img src={content.url} alt={source.fileName} style={{ zoom }} onError={() => setMediaFailed(true)}/></div></>
      : content?.kind === "audio" && !mediaFailed ? <div className="comm-reader-placeholder"><audio controls src={content.url} onError={() => setMediaFailed(true)}/></div>
      : <div className="comm-reader-placeholder"><FileText size={34}/><strong>Aperçu indisponible</strong><p>{content?.kind === "unsupported" ? content.reason : "Le média ne peut pas être lu par ce navigateur."}</p>{source.canDownload && <button type="button" disabled={downloading} onClick={() => void download()}><Download size={16}/> Télécharger</button>}</div>}
    </div>
  </dialog>, document.body);
}
