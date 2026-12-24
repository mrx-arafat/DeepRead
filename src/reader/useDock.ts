import { useLayoutEffect, useState, type CSSProperties } from "react";
import { type Dock, dockFor } from "./sentenceView.ts";

type Box = { top: number; bottom: number };

// Clear air between the card and the line it is about.
const GAP = 10;

/** What already stands at the foot of the window and has to stay in reach: the player, or the search. */
function footHeight(): number {
  const tops = [...document.querySelectorAll(".listen-bar, .find-bar")].map((box) => box.getBoundingClientRect().top);
  return Math.max(0, window.innerHeight - Math.min(window.innerHeight, ...tops));
}

/**
 * Stands a card at the foot or the top of a phone's screen, whichever leaves the passage it is about in view.
 * Measured as the card opens and as the window changes size, not as the page scrolls: a card must not change ends
 * under the thumb. Null where cards float beside the text instead.
 */
export function useDock(on: boolean, about: () => Box, keep: () => Box[], wanted?: number): { side: Dock["side"]; style: CSSProperties } | null {
  const [dock, setDock] = useState<(Dock & { foot: number }) | null>(null);
  useLayoutEffect(() => {
    if (!on) return setDock(null);
    const place = () => {
      const foot = footHeight();
      const word = about();
      setDock({ ...dockFor({ top: word.top - GAP, bottom: word.bottom + GAP }, keep(), { top: 0, bottom: window.innerHeight - foot }, wanted), foot });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the passage is fixed for the life of the card
  }, [on]);
  if (!on || !dock) return null;
  return { side: dock.side, style: { maxHeight: dock.room, ...(dock.side === "bottom" ? { bottom: dock.foot } : {}) } };
}
