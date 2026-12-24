import { useCallback, useEffect, useRef, useState } from "react";
import { CONTROLS, gestureTaken } from "./usePages.ts";

/** How far a finger moves the text on, in px, before the bars go: a wobble or a small correction keeps them. */
const HIDE_AFTER = 24;
/** Coming back takes less: a reader who scrolls up is looking for them. */
const SHOW_AFTER = 12;

export type Bars = { away: boolean; at: number };

/**
 * The bars after the reader's finger or wheel has got to `to`, in px of text moved on. `at` is where the last change of
 * direction began, so a long scroll down does not have to be undone before a small one up counts.
 */
export function barsAfter({ away, at }: Bars, to: number): Bars {
  if (away) {
    if (to > at) return { away, at: to };
    return at - to >= SHOW_AFTER ? { away: false, at: to } : { away, at };
  }
  if (to < at) return { away, at: to };
  return to - at >= HIDE_AFTER ? { away: true, at: to } : { away, at };
}

/**
 * On a phone the bars step aside as the reader scrolls on, and come back for a small scroll up, a tap on blank paper, or
 * the top of the book. They follow the reader's own finger or wheel and never the page's scroll position: the page also
 * moves by itself, to follow the voice, to reach a found word, as a chapter loads above, and none of that is a wish for
 * the bars. They only slide over the text, so nothing on the page moves with them.
 */
export function useQuietBars(on: boolean): { away: boolean; toggle: () => void } {
  const [away, setAway] = useState(false);
  // The same, for the listeners: they outlive a render, and several moves can come between two.
  const bars = useRef<Bars>({ away: false, at: 0 });
  const set = useCallback((next: Bars) => {
    bars.current = next;
    setAway(next.away);
  }, []);
  const toggle = useCallback(() => set({ away: !bars.current.away, at: 0 }), [set]);

  useEffect(() => {
    if (!on) return set({ away: false, at: 0 });
    // How far the gesture going on now has moved the text; each new one starts from nothing.
    let travel = 0;
    const start = () => {
      travel = 0;
      bars.current.at = 0;
    };
    const move = (by: number) => {
      travel += by;
      set(barsAfter(bars.current, travel));
    };

    let finger: number | null = null;
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches.length === 1 ? event.touches[0] : undefined;
      finger = touch && !gestureTaken(event.target) ? touch.clientY : null;
      start();
    };
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      // Two fingers zoom, and a finger on a selection's handle is choosing words.
      if (finger === null || !touch || event.touches.length > 1 || window.getSelection()?.isCollapsed === false) return;
      move(finger - touch.clientY);
      finger = touch.clientY;
    };
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !gestureTaken(event.target)) move(event.deltaY);
    };
    const onScroll = () => {
      if (window.scrollY <= 8 && bars.current.away) set({ away: false, at: travel });
    };
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("scroll", onScroll);
    };
  }, [on, set]);

  return { away, toggle };
}

/** Whether a press landed on bare paper: between paragraphs or in the margin, on no text and no control. */
export function onBarePaper(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("main.page") !== null && !target.closest(CONTROLS);
}
