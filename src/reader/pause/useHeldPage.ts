// Some of what stands at a chapter's end comes by itself: the chapter's kept words, the helper, an answer as it is
// written. Each makes its part taller, and a reader who has gone on past it must not lose the line being read.
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { inPages } from "../paging.ts";
import { anchorsScroll } from "../useChunkWindow.ts";
import { eyeLine } from "../useReadingPosition.ts";

/**
 * Moves the page along by what `part` grew since it was `before` px tall, when the reader is past it. Most browsers do
 * this by themselves, and a second time would take the line away as far again the other way; Safari on older iPhones
 * does not. A book in pages keeps its own place (usePages.ts).
 */
export function goAlong(part: HTMLElement, before: number): void {
  const { top, height } = part.getBoundingClientRect();
  if (height === before || top + before > eyeLine() || inPages() || anchorsScroll()) return;
  window.scrollBy({ top: height - before, behavior: "instant" });
}

/** Holds the page under a reader who is past `part`, whenever one of `comes` has changed. */
export function useHeldPage(part: RefObject<HTMLElement | null>, comes: readonly unknown[]): void {
  const tall = useRef<number | null>(null);
  useLayoutEffect(() => {
    const box = part.current;
    if (!box) return;
    if (tall.current !== null) goAlong(box, tall.current);
    tall.current = box.getBoundingClientRect().height;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the caller names what comes by itself
  }, comes);
  // What the reader opens or types changes its height too: that is theirs, and only noted.
  useEffect(() => {
    const box = part.current;
    if (!box) return;
    const seen = new ResizeObserver(() => {
      tall.current = box.getBoundingClientRect().height;
    });
    seen.observe(box);
    return () => seen.disconnect();
  }, [part]);
}
