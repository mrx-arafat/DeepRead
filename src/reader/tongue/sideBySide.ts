// "Side by side" in Aa: Both, with each paragraph's translation beside the English and not under it. The page is the
// same page, only laid out in another way, so this is a flag on Both and not a way of reading of its own: whatever asks
// what a page shows still hears "both". Two columns need room. Where the window has none the page is Both as ever, and
// it stands side by side again once it has; a phone never has it, held either way. Beside two columns there is no
// margin either: the second one has its place, and the cards stand under their paragraph (side.css).
import { useLayoutEffect, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { isCompact } from "../readerViewport.ts";
import "./side.css";

/** The least a column is wide, in text sizes: some 45 letters, the shortest line that still reads well. */
const LEAST_COLUMN = 22;
/** What stands around two columns, in px: the gutter between them (2.5rem) and the paper either side (1.5rem each). */
const AROUND = 88;

/** Whether a window `width` px wide has room for two columns of text `size` px tall. */
export const roomForTwo = (width: number, size: number): boolean => width >= 2 * LEAST_COLUMN * size + AROUND;

/**
 * Whether a chapter of a page in two columns is set in pairs. It is while its translation is there, is being made, or
 * was not asked for yet (a chapter still far from the screen): the English then stands where it will stay, and the
 * other side fills in. One that will get none, because making it failed or the admin turned translation off, has the
 * page to itself, in one column in the middle, and so has a chapter with nothing to read.
 */
export const inPairs = (status: "off" | "loading" | "ready" | "failed" | "refused", blocks: number): boolean =>
  blocks > 0 && status !== "failed" && status !== "refused";

// The window's width, as the page is laid out in it: without a scrollbar that takes room.
const widthNow = (): number => document.documentElement.clientWidth;
const widthWatchers = new Set<() => void>();

/**
 * Draws the page for the width the window has now, one column or two, before this returns. Whoever holds the reader's
 * place through a new width (useReadingPosition.ts) calls it first, to find the place in the page as it will stand.
 */
export function drawWidth(): void {
  if (widthWatchers.size === 0) return;
  flushSync(() => {
    for (const watcher of widthWatchers) watcher();
  });
}

function watchWidth(watcher: () => void): () => void {
  if (widthWatchers.size === 0) window.addEventListener("resize", drawWidth);
  widthWatchers.add(watcher);
  return () => {
    widthWatchers.delete(watcher);
    if (widthWatchers.size === 0) window.removeEventListener("resize", drawWidth);
  };
}

/**
 * Whether the window has room for two columns at this text size. A phone never has, and whether it is one is asked of
 * the window as it is now: the answer drawn with the page is a moment older when a width changes, and a window dragged
 * from a phone's width to a wide one would be found without room.
 */
export function useRoomForTwo(size: number): boolean {
  return useSyncExternalStore(
    watchWidth,
    () => !isCompact() && roomForTwo(widthNow(), size),
    () => false,
  );
}

// What the open book's page is, for those who are not drawn with it: the cards, and the keeper of the reader's place.
let asked = false;
let drawn = false;
const sideWatchers = new Set<() => void>();

/** The open book is set to two columns, with room for them now or not: its place is held through a new window width. */
export const sideAsked = (): boolean => asked;

/** The page stands in two columns now, so nothing stands beside the text. */
export const sideDrawn = (): boolean => drawn;

export function watchSide(watcher: () => void): () => void {
  sideWatchers.add(watcher);
  return () => void sideWatchers.delete(watcher);
}

/** The reader's page says how it stands, for as long as it is open. */
export function useTellSide(set: boolean, shown: boolean): void {
  useLayoutEffect(() => {
    asked = set;
    if (drawn !== shown) {
      drawn = shown;
      for (const watcher of sideWatchers) watcher();
    }
  }, [set, shown]);
  useLayoutEffect(
    () => () => {
      asked = false;
      if (!drawn) return;
      drawn = false;
      for (const watcher of sideWatchers) watcher();
    },
    [],
  );
}

/** Which column a press began in: the book's own words, or the reader's language beside them. */
export type Column = "book" | "own";

/** The column of `target` in a page of two; null outside the text, in a card, or where the words span both. */
export function columnOf(target: EventTarget | null): Column | null {
  if (!(target instanceof Element) || !target.closest(".chapter[data-side] .chapter-text")) return null;
  if (target.closest(".note, .row-under")) return null;
  if (target.closest(".block-translation")) return "own";
  return target.closest("[data-block]") ? "book" : null;
}

/**
 * A press in a page of two columns: a selection made from here stays in the column it began in, as in a printed
 * bilingual book, where a drag never runs from one language into the other. Marked on the text, and the stylesheet
 * keeps the other column from being selected. A selection left in the other column goes first, or it would stay
 * drawn where no drag can reach it any more, and the first drag here would be lost.
 */
export function pickColumn(event: { target: EventTarget | null; currentTarget: HTMLElement; shiftKey?: boolean }): void {
  const text = event.currentTarget;
  const column = columnOf(event.target);
  if (!column) return;
  if (text.dataset.picking !== column) {
    const selection = window.getSelection();
    // Shift and a press lengthens the selection that is there: it is left to the browser, in the column it has.
    if (event.shiftKey && selection && !selection.isCollapsed) return;
    const held = selection && selection.rangeCount > 0 ? columnOf(nodeElement(selection.anchorNode)) : null;
    if (held && held !== column) selection!.removeAllRanges();
    text.dataset.picking = column;
  }
}

const nodeElement = (node: Node | null): Element | null => (node instanceof Element ? node : (node?.parentElement ?? null));
