import { useEffect, useRef, useState } from "react";
import { Download, LoaderCircle, RotateCcw, X } from "lucide-react";
import { getApiErrorMessage } from "../features/auth/auth.api";
import type { DownloadOptions } from "../lib/download-file";
import "./download-control.css";

type DownloadState =
  | { status: "idle" | "started" | "cancelled" }
  | { status: "pending"; percent?: number }
  | { status: "error"; message: string };

export default function DownloadControl({
  fileName, bytes, label, download, disabled, iconOnly, buttonClassName, generatesFile = false,
}: {
  fileName: string;
  bytes?: number;
  label?: string;
  download: (options: DownloadOptions) => Promise<void>;
  disabled?: boolean;
  iconOnly?: boolean;
  buttonClassName?: string;
  generatesFile?: boolean;
}) {
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<DownloadState>({ status: "idle" });

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  async function start() {
    if (disabled || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setState({ status: "pending" });
    try {
      await download({
        signal: controller.signal,
        onProgress: (loaded, total) => {
          if (active.current !== controller || controller.signal.aborted) return;
          const expected = total || bytes;
          const percent = expected ? Math.min(99, Math.floor(100 * loaded / expected)) : undefined;
          setState(current => current.status === "pending" && current.percent === percent
            ? current : { status: "pending", percent });
        },
      });
      if (active.current === controller) setState({ status: "started" });
    } catch (error) {
      if (active.current === controller) {
        setState(controller.signal.aborted
          ? { status: "cancelled" }
          : { status: "error", message: getApiErrorMessage(error) });
      }
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  const pending = state.status === "pending";
  const failed = state.status === "error";
  const action = failed ? "Réessayer le téléchargement de" : "Télécharger";
  const Icon = pending ? LoaderCircle : failed ? RotateCcw : Download;
  const pendingLabel = generatesFile ? "Préparation…" :
    state.status === "pending" && state.percent !== undefined ? `${state.percent} %` : "Téléchargement…";

  return (
    <div className="download-control">
      <div className="download-actions">
        <button type="button" className={buttonClassName} disabled={pending || disabled} aria-busy={pending}
          aria-label={`${action} ${fileName}`} title={`${action} ${fileName}`} onClick={() => void start()}>
          <Icon size={12} className={pending ? "is-spinning" : undefined} aria-hidden="true" />
          {!iconOnly && <span>{pending ? pendingLabel : failed ? "Réessayer" : label ?? "Télécharger"}</span>}
        </button>
        {pending && !generatesFile && (
          <button type="button" className="download-cancel" aria-label={`Annuler le téléchargement de ${fileName}`}
            onClick={() => active.current?.abort()} title="Annuler le téléchargement">
            <X size={12} aria-hidden="true" />
          </button>
        )}
      </div>
      {pending && !generatesFile && <progress value={state.percent} max={100} aria-label={`Téléchargement de ${fileName}`} />}
      <div role="status">
        {state.status === "started" && "Téléchargement lancé."}
        {state.status === "cancelled" && "Téléchargement annulé."}
      </div>
      {failed && <p className="download-error" role="alert">{state.message}</p>}
    </div>
  );
}
