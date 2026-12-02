import { useSyncExternalStore } from "react";

// Keep in step with the compact reader rules in styles.css.
const COMPACT_READER = "(max-width: 40rem)";

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(COMPACT_READER);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function isCompact(): boolean {
  return window.matchMedia(COMPACT_READER).matches;
}

export function useCompactReader(): boolean {
  return useSyncExternalStore(subscribe, isCompact);
}
