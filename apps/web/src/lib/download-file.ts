import { isAxiosError } from "axios";
import { api } from "./api";

export type DownloadOptions = {
  signal?: AbortSignal;
  onProgress?: (loaded: number, total?: number) => void;
};

export async function downloadFile(path: string, fileName: string, options: DownloadOptions = {}, params?: object) {
  const { signal, onProgress } = options;
  const response = await api.get<Blob>(path, {
    responseType: "blob",
    timeout: 90_000,
    signal,
    params,
    onDownloadProgress: onProgress && (({ loaded, total }) => onProgress(loaded, total)),
  }).catch(async (error: unknown) => {
    const body = isAxiosError<Blob>(error) ? error.response?.data : undefined;
    if (body instanceof Blob && body.type.includes("json")) {
      const data = await body.text().then(
        (text) => JSON.parse(text) as { error?: { message?: string; code?: string } } | null,
      ).catch(() => null);
      if (data?.error?.code?.endsWith("_KPI_FILE_MISSING")) {
        throw new Error("Le fichier d’origine est introuvable. Demandez à son auteur de le joindre à nouveau.", { cause: error });
      }
      if (data?.error?.message) throw new Error(data.error.message, { cause: error });
    }
    throw error;
  });

  signal?.throwIfAborted();
  const blob = response.data;
  if (response.status === 204 || /^(text\/html|application\/json)\b/i.test(blob.type)) {
    throw new Error("Le serveur n’a pas renvoyé de fichier téléchargeable.");
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  try {
    anchor.href = url;
    anchor.download = fileName || "fichier";
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_500);
  }
}
