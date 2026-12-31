import { useSyncExternalStore } from "react";

// A phone, held either way: on its side it is wide, but only about 360px tall. ReaderPage marks the page with
// data-compact, which the compact reader rules in styles.css follow.
const COMPACT_READER = "(max-width: 40rem), (max-height: 30rem) and (pointer: coarse)";

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(COMPACT_READER);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** A phone, held either way, as the window is now. */
export function isCompact(): boolean {
  return window.matchMedia(COMPACT_READER).matches;
}

export function useCompactReader(): boolean {
  // Rendered to a string (the tests do), there is no screen: not compact.
  return useSyncExternalStore(subscribe, isCompact, () => false);
}

/** Where the text starts under the top bar: the window's own top while a phone's bar has slid away. */
export function topbarBottom(): number {
  return Math.max(0, document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0);
}
