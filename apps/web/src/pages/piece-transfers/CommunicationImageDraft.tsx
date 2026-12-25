import { useState } from "react";
import { ImageOff } from "lucide-react";
import { useObjectUrl } from "../../lib/use-object-url";
import "./communication-image-draft.css";

export function isCommunicationImage(file: File): boolean {
  return /^(image\/(jpeg|png|webp))$/i.test(file.type) ||
    ((!file.type || file.type === "application/octet-stream") && /\.(jpe?g|png|webp)$/i.test(file.name));
}

export default function CommunicationImageDraft({ file }: { file: File }) {
  const url = useObjectUrl(file);
  const [failedUrl, setFailedUrl] = useState("");

  return (
    <div className="communication-image-draft">
      {url && (failedUrl === url ? (
        <div className="communication-image-draft-fallback" role="status">
          <ImageOff size={18} aria-hidden="true" />
          <span>Aperçu indisponible</span>
        </div>
      ) : (
        <img
          src={url}
          alt={`Aperçu de ${file.name}`}
          decoding="async"
          onError={() => setFailedUrl(url)}
        />
      ))}
    </div>
  );
}
