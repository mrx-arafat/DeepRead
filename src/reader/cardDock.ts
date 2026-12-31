// A card the reader has just asked for, where there is no margin to put it in. In the text, under its paragraph, it would
// push away what they are reading or stand out of sight, so it first stands at the edge of the screen (useDock.ts), with
// the lines it is about in view. Once the reader closes it or reads on, it is the ordinary card under its paragraph.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { flushSync } from "react-dom";
import { overlayOpen } from "../overlayOpen.ts";
import { passageLines, type Passage } from "./cardPlace.ts";
import { isFreshNote, takeFreshNote } from "./freshNote.ts";
import { blockElement } from "./mountRegistry.ts";
import { type Box, footTop, inPages, pageFrame, showOnPage } from "./paging.ts";
import { updatePanels } from "./panelMax.ts";
import { topbarBottom } from "./readerViewport.ts";
import type { Dock } from "./sentenceView.ts";
import { sideDrawn, watchSide } from "./tongue/sideBySide.ts";
import { hull, useDock } from "./useDock.ts";

/** Where cards stand beside the text instead: as in the stylesheet. */
export const MARGIN = "(min-width: 72rem)";

/**
 * Whether cards stand beside the text now: the window is that wide, and the text is not in two columns, where the
 * second one has the margin's place (tongue/sideBySide.ts).
 */
export const marginNow = (): boolean => window.matchMedia(MARGIN).matches && !sideDrawn();

/** Tells of the margin coming or going, with the window's width or with the second column. */
export function watchMargin(onChange: () => void): () => void {
  const query = window.matchMedia(MARGIN);
  query.addEventListener("change", onChange);
  const unwatch = watchSide(onChange);
  return () => {
    query.removeEventListener("change", onChange);
    unwatch();
  };
}
/** How long the page rests, in ms, before a card that was read past takes its place: a scroll on its way is not cut short. A turned page does not wait. */
const REST_MS = 150;
/** With this part of the window free under the passage, one in so many, the card is at the foot, under the thumb. */
const ENOUGH = 3;

const outside = (box: Box, view: Box): boolean => box.bottom <= view.top || box.top >= view.bottom;

/**
 * Whether the reader is done with a card and it can go to its place unseen: its passage is off the screen, and so is `place`,
 * from the end of its paragraph to that of the older cards under it. Null for a page just turned to: it comes with the
 * card in it, and nobody sees the text make room.
 */
export const gone = (passage: Box, place: Box | null, view: Box): boolean => outside(passage, view) && (!place || outside(place, view));

/**
 * Runs `change`, which puts a card in the text, and keeps `line` where it was on the screen. The browser's own scroll
 * anchoring is off meanwhile, or the text would move a second time. `turn`: the card's place is on this very page of a book
 * in pages, which is never moved by a part of one, so it turns to the page the line is on now.
 */
export function holdStill(change: () => void, line: () => Box | null, turn = false): void {
  const { style } = document.documentElement;
  const before = line()?.top;
  style.overflowAnchor = "none";
  change();
  const after = line();
  const by = after && before !== undefined ? after.top - before : 0;
  if (Math.abs(by) >= 0.5) {
    if (turn) showOnPage(after!);
    else window.scrollBy({ top: by, behavior: "instant" });
  }
  requestAnimationFrame(() => style.removeProperty("overflow-anchor"));
}

/** Between the page's bars, or its margins. */
const pageView = (): Box => ({ top: Math.max(topbarBottom(), inPages() ? pageFrame().top : 0), bottom: footTop(true) });

/** The paragraph or the card in the text that `view` starts with. */
function firstShown(view: Box): HTMLElement | null {
  let first: { thing: HTMLElement; top: number } | null = null;
  for (const thing of document.querySelectorAll<HTMLElement>("main.page :is([data-block], .note:not([data-dock]))")) {
    const box = thing.getBoundingClientRect();
    if (!outside(box, view) && box.top < (first?.top ?? Infinity)) first = { thing, top: box.top };
  }
  return first?.thing ?? null;
}

type CardDock = {
  /** The reader has just asked for this card. */
  fresh: boolean;
  /** It stands at an edge of the screen now. */
  docked: boolean;
  /** Which edge; empty in its very first drawing, before anything can be measured. */
  side: Dock["side"] | "" | undefined;
  style: CSSProperties | undefined;
  /** Puts it under its paragraph, and the keyboard's place on the paragraph if it was in the card. */
  close: () => void;
};

/**
 * Stands a card the reader has just asked for at an edge of the screen, where it has no margin. From its first drawing: for
 * one moment in the text, and the browser would scroll the page by the card's height to hold what is under it. A card
 * that cannot stand there (no passage on the screen) is left with its mark (freshNote.ts), to be placed in the text.
 * `onEscape`: what Escape does while the card is at the edge, if not `close`.
 */
export function useCardDock(panel: RefObject<HTMLElement | null>, passage: Passage & { id: string }, onEscape?: () => void): CardDock {
  const [fresh] = useState(() => isFreshNote(passage.id));
  const [docked, setDocked] = useState(() => fresh && passage.quote !== "" && !marginNow());
  const now = useRef(docked);
  const last = useRef<Box[]>([]);
  // The words may go off the page with their part of the book before the card does.
  const lines = () => {
    const found = passageLines(passage);
    if (found.length > 0) last.current = found;
    return last.current;
  };
  const about = () => hull(lines().slice(0, 2));
  const paragraph = () => blockElement(passage.blockId);
  function readOn(): boolean {
    const passage = hull(lines());
    if (inPages()) return gone(passage, null, readingView());
    const block = paragraph();
    const top = (block?.closest(".alone") ?? block)?.getBoundingClientRect().bottom ?? passage.bottom;
    return gone(passage, { top, bottom: Math.max(top, block?.closest(".row")?.getBoundingClientRect().bottom ?? top) }, readingView());
  }

  /** Where the text can be read now: what the card itself does not cover. */
  function readingView(): Box {
    const { top, bottom } = pageView();
    const side = panel.current?.dataset.dock;
    const card = side ? panel.current!.getBoundingClientRect() : null;
    return side === "top" ? { top: Math.max(top, card!.bottom), bottom } : { top, bottom: Math.min(bottom, card?.top ?? bottom) };
  }

  function land(hold?: () => Box): void {
    if (!now.current) return;
    now.current = false;
    const unseen = readOn();
    // A turned page keeps its first line. While scrolling it is what the reader sees that stays, clear of this card.
    const shown = unseen ? firstShown(inPages() ? pageView() : readingView()) : null;
    holdStill(
      () => {
        flushSync(() => setDocked(false));
        updatePanels();
      },
      hold ?? (unseen ? () => shown?.getBoundingClientRect() ?? null : about),
      !unseen && inPages(),
    );
  }
  function close(): void {
    const held = panel.current?.contains(document.activeElement);
    land();
    if (held) paragraph()?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!docked) return;
    if (lines().length > 0 && !outside(hull(lines()), readingView())) return void takeFreshNote(passage.id);
    now.current = false;
    setDocked(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the card comes
  }, []);

  const does = useRef({ land, escape: onEscape ?? close });
  useEffect(() => {
    does.current = { land, escape: onEscape ?? close };
  });
  const dock = useDock(docked, about, () => [hull(lines())], typeof window === "undefined" ? undefined : window.innerHeight / ENOUGH, land);
  useEffect(() => {
    if (!docked) return;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const listening = new AbortController();
    const { signal } = listening;
    const onScroll = () => {
      clearTimeout(rest);
      const landIfRead = () => void (readOn() && does.current.land());
      if (inPages()) landIfRead();
      else rest = setTimeout(landIfRead, REST_MS);
    };
    // Before the page's own Escape, which would stop the player with the card still there. What was opened over the card
    // comes first, and the search while the reader types in it.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || overlayOpen() || document.querySelector(".word-popover, .selection-bar, .find-bar:focus-within")) return;
      event.stopPropagation();
      does.current.escape();
    };
    window.addEventListener("scroll", onScroll, { passive: true, signal });
    window.addEventListener("keydown", onKey, { capture: true, signal });
    signal.addEventListener("abort", watchMargin(() => does.current.land()));
    return () => {
      clearTimeout(rest);
      listening.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the passage is fixed for the life of the card
  }, [docked]);

  return {
    fresh,
    docked,
    side: docked ? (dock?.side ?? "") : undefined,
    // At most half of the window, so that the page is still a page.
    style: dock ? { ...dock.style, maxHeight: `min(${dock.style.maxHeight}px, 50vh)` } : undefined,
    close,
  };
}
