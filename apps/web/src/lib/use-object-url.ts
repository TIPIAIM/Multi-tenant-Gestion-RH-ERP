import { useMemo, useSyncExternalStore } from "react";

const emptySnapshot = () => "";

function createObjectUrlStore(blob: Blob | null | undefined, scope?: string | number) {
  let value = "";
  return {
    scope,
    snapshot: () => value,
    subscribe(notify: () => void) {
      if (!blob) return () => {};
      const url = URL.createObjectURL(blob);
      value = url;
      notify();
      return () => {
        value = "";
        URL.revokeObjectURL(url);
      };
    },
  };
}

export function useObjectUrl(blob: Blob | null | undefined, scope?: string | number): string {
  // A change of owner or revision owns a separate URL even if the blob is reused.
  const store = useMemo(() => createObjectUrlStore(blob, scope), [blob, scope]);
  return useSyncExternalStore(store.subscribe, store.snapshot, emptySnapshot);
}
