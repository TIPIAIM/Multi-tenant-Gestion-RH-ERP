import { useLocation } from "react-router-dom";
import { useChangedInputs } from "../../lib/use-changed-inputs";

export function useNoticeLocation(parameter: string): string | null {
  const location = useLocation();
  const id = new URLSearchParams(location.search).get(parameter);
  const changed = useChangedInputs([location.key, location.search, parameter]);
  return changed && id && /^[a-f\d]{24}$/i.test(id) ? id : null;
}
