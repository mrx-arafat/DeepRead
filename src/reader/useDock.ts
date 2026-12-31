import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";
import type { Box } from "./paging.ts";
import { BOTTOM_EDGE, type Dock, dockFor, TOP_EDGE } from "./sentenceView.ts";

// Clear air between the card and the line it is about.
const GAP = 10;
// With less room than this at its edge, in px, a card goes to the other one if there is more there.
export const LEAST = 176;
const PINCHED = 1.01;

/** What stands at the foot of the window and has to stay in reach: the player, the search, or the buttons that turn the page. */
const FOOT = ".listen-bar, .find-bar, .page-turn-dock";

/** Where a bar at the foot stands in the window, also while it still slides in: a transform is not counted. */
export const standsAt = (bar: HTMLElement): Box => ({ top: bar.offsetTop, bottom: bar.offsetTop + bar.offsetHeight });

/** What can be seen of the window: down to what stands at its foot, or to the keyboard where that is higher. A browser moves neither edge for its keyboard. */
export function viewBetween(height: number, feet: Box[], seen: Pick<VisualViewport, "offsetTop" | "height" | "scale"> | null): Box {
  const foot = Math.min(height, ...feet.filter((box) => box.bottom > box.top).map((box) => box.top));
  // A pinch also makes the view smaller than the window, and has no keyboard to stand on.
  if (!seen || seen.scale > PINCHED) return { top: 0, bottom: foot };
  return { top: Math.max(0, seen.offsetTop), bottom: Math.min(foot, seen.offsetTop + seen.height) };
}

/**
 * The part of a window `height` px tall for a card that floats by its words: under the top bar, down to where the player
 * stands without a notice under it. Where the player stands higher, down to a little above it.
 */
export function floatView(height: number, player: Box | null): Box {
  return { top: TOP_EDGE + 12, bottom: Math.min(height - BOTTOM_EDGE, player ? player.top - GAP : height) };
}

/** That part of the window as it is now. */
export function floatViewNow(): Box {
  const player = document.querySelector<HTMLElement>(".listen-bar");
  return floatView(window.innerHeight, player && standsAt(player));
}

/** The same, as what floating-ui keeps a card clear of at the window's edges. */
export function floatEdges(): Box {
  const { top, bottom } = floatViewNow();
  return { top, bottom: window.innerHeight - bottom };
}

/** As tall as a card wants to be, also while it is held shorter. */
export const fullHeight = (card: HTMLElement | null): number => (card ? card.offsetHeight - card.clientHeight + card.scrollHeight : 0);

/** Whether a floating card goes under or over its word, and how tall it may be there before it would lie on it. */
export function floatPlace(word: Box, keep: Box[], card: HTMLElement | null): Dock {
  const { side, room } = dockFor(word, keep, floatViewNow(), fullHeight(card) + GAP);
  return { side, room: Math.max(LEAST, Math.floor(room - GAP)) };
}

/** From the first of these to the end of the last. */
export const hull = (boxes: Box[]): Box => ({ top: Math.min(...boxes.map((box) => box.top)), bottom: Math.max(...boxes.map((box) => box.bottom)) });

/**
 * The room for a card that already stands at `side`, with as many of the lines in `keep` clear as leave it enough. It stays
 * there, under the reader's thumb, unless the lines it is about leave it too little and the other edge has more.
 */
export function redock(side: Dock["side"], about: Box, keep: Box[], view: Box, wanted?: number): Dock {
  const within = (at: number) => Math.min(Math.max(at, view.top), view.bottom);
  const seen = { top: within(about.top), bottom: within(about.bottom) };
  const roomBy = (lines: Box) => (side === "bottom" ? view.bottom - within(lines.bottom) : within(lines.top) - view.top);
  for (let count = keep.length; count > 0; count--) {
    const room = roomBy(hull([seen, ...keep.slice(0, count)]));
    if (room >= LEAST) return { side, room };
  }
  const room = roomBy(seen);
  if (room >= LEAST) return { side, room };
  const best = dockFor(seen, keep, view, wanted);
  return best.room > room && best.room >= LEAST ? best : { side, room };
}

/** A card that stays at the edge until the reader is done with it. `leave` puts it away, without moving the lines in `hold`. */
type Lasting = { leave: (hold: () => Box) => void; place: () => void; about: () => Box };
let standing: Lasting | null = null;

/** One lasting card at a time stands at an edge: the one that was there leaves. Returns the way to give the edge up. */
export function takeEdge(card: Lasting): () => void {
  const before = standing;
  standing = card;
  // Not at once: this runs as React puts the new card on the page, and the old one needs React to go. Still before the
  // screen is drawn. The new card's lines may have moved in the book then, so it is measured again, and stands there at once:
  // the page has scrolled, and a card found over its own lines would be taken for one that was read past (cardDock.ts).
  if (before) {
    queueMicrotask(() => {
      before.leave(card.about);
      flushSync(card.place);
    });
  }
  return () => {
    if (standing === card) standing = null;
  };
}

/**
 * Stands a card at the foot or the top of a phone's screen, whichever leaves the passage it is about in view.
 * Measured as the card opens, as the window changes size, and as the player, the search or the keyboard comes or goes;
 * not as the page scrolls: a card must not change ends under the thumb. Null where cards float beside the text instead.
 * `leave`: for a card that stays until the reader is done with it, called when another such card takes the edge. One that
 * goes at the next press (a word's card, the selection bar) has none, and only stands over the card that is there.
 */
export function useDock(on: boolean, about: () => Box, keep: () => Box[], wanted?: number, leave?: (hold: () => Box) => void): { side: Dock["side"]; style: CSSProperties } | null {
  const [dock, setDock] = useState<(Dock & { view: Box; height: number }) | null>(null);
  const leaving = useRef(leave);
  useLayoutEffect(() => {
    leaving.current = leave;
  });
  useLayoutEffect(() => {
    if (!on) return setDock(null);
    const measure = (side: Dock["side"] | null) => {
      const height = window.innerHeight;
      const view = viewBetween(height, [...document.querySelectorAll<HTMLElement>(FOOT)].map(standsAt), window.visualViewport);
      const { top, bottom } = about();
      const passage = { top: top - GAP, bottom: bottom + GAP };
      const next = side ? redock(side, passage, keep(), view, wanted) : dockFor(passage, keep(), view, wanted);
      return { ...next, room: Math.min(next.room, view.bottom - view.top), view, height };
    };
    const place = () => setDock(measure(null));
    const follow = () => setDock((was) => {
      const now = measure(was?.side ?? null);
      return was && was.side === now.side && was.room === now.room && was.height === now.height && was.view.top === now.view.top && was.view.bottom === now.view.bottom ? was : now;
    });
    place();
    const letGo = leaving.current && takeEdge({ leave: (hold) => leaving.current?.(hold), place, about });
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", follow);
    window.visualViewport?.addEventListener("scroll", follow);
    // The player, the search and the page's buttons are drawn right in the reader, and grow with what they say.
    const sizes = new ResizeObserver(follow);
    const watch = () => {
      sizes.disconnect();
      for (const box of document.querySelectorAll(FOOT)) sizes.observe(box);
    };
    const comings = new MutationObserver(() => {
      watch();
      follow();
    });
    const reader = document.querySelector(".reader");
    if (reader) comings.observe(reader, { childList: true });
    watch();
    return () => {
      letGo?.();
      comings.disconnect();
      sizes.disconnect();
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", follow);
      window.visualViewport?.removeEventListener("scroll", follow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the passage is fixed for the life of the card
  }, [on]);
  if (!on || !dock) return null;
  const edge = dock.side === "bottom" ? { bottom: dock.height - dock.view.bottom } : dock.view.top > 0 ? { top: dock.view.top } : {};
  return { side: dock.side, style: { maxHeight: dock.room, ...edge } };
}
