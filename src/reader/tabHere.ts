// Tab goes on from what the reader is looking at. The book is one long scroll of chapters, each with its own buttons, so
// the browser's own Tab, which follows the whole page, went to the first chapter's or the next summary's and took the
// text along. Here it stops only at what is on the screen. The page's order is not touched, so a screen reader reads it
// as before, and what is further on is reached by reading on to it.
import { showStart } from "./cardPlace.ts";
import { chaptersIn, clearBottom, footTop, inPages, pageFrame } from "./paging.ts";
import { panelOpen } from "./panel.ts";
import { topbarBottom } from "./readerViewport.ts";

/** Something Tab can stop at, in the order of the page. */
export type Stop<T> = {
  element: T;
  /** In the flow of the book, where bringing it into view would move the text. */
  inBook: boolean;
  seen: boolean;
  /** The card or box in the text it belongs to, if any. One in the margin has no place of its own to scroll to. */
  card: unknown;
  /** The paragraph the reader is in. */
  reading?: boolean;
};

/**
 * Where Tab goes from `from` (`step` -1: Shift and Tab), or null when nothing is left that way. In the book only what is
 * on the screen counts, and the rest of the card the reader is in. From nowhere, or from something the reader has
 * scrolled away from, it goes by the paragraph they are in, or with none there by the first stop on the screen.
 */
export function nextStop<T>(stops: Stop<T>[], from: T | null, step: 1 | -1): Stop<T> | null {
  const focused = stops.findIndex((stop) => stop.element === from);
  const here = stops[focused];
  const card = here?.card ?? null;
  const stays = here && (!here.inBook || here.seen || (card !== null && stops.some((stop) => stop.card === card && stop.seen)));
  let at = focused + step;
  if (!stays) {
    const places = [stops.findIndex((stop) => stop.reading), stops.findIndex((stop) => stop.inBook && stop.seen), stops.findIndex((stop) => stop.inBook), 0];
    const start = places.find((place) => place >= 0)!;
    at = step === 1 ? start : start - 1;
  }
  for (; at >= 0 && at < stops.length; at += step) {
    const stop = stops[at]!;
    if (!stop.inBook || stop.seen || (stays && card !== null && stop.card === card)) return stop;
  }
  return null;
}

const STOPS = "a[href], button, input, select, textarea, summary, [tabindex]";
// The book's own words opened under a translation are a stop of their own, after the button that opened them.
const TEXT = "[data-block][tabindex]:not(.original *), [data-original-of]";
const CARD = "aside, .aid, .chapter-ask, .pause, .run-card, .book-end, .alone";

type Area = { top: number; bottom: number };

/** The part of the window the text is read in: between the bars, or on the page. */
const readingArea = (): Area => ({
  top: Math.max(topbarBottom(), inPages() ? pageFrame().top : 0),
  bottom: Math.min(clearBottom(), footTop(true)),
});

const reachable = (element: HTMLElement): boolean =>
  !element.matches(":disabled") && !element.closest("[inert]") && element.checkVisibility({ visibilityProperty: true });

/** A paragraph, or the translation read in its place, whose button is the stop. */
const boxOf = (text: HTMLElement): DOMRect => (text.closest(".alone") ?? text).getBoundingClientRect();

/**
 * The text's one stop in each chapter on the screen: the paragraph the reader was last at, or once that is off the
 * screen the first one that reaches below `line`, where their eyes are. A translation's button stands over its first
 * line, so there the first one whose start can be seen goes before one that began further up.
 */
function textStops(main: Element, line: number, { top, bottom }: Area): Map<Element, HTMLElement> {
  const stops = new Map<Element, HTMLElement>();
  for (const chapter of chaptersIn([...main.querySelectorAll("[data-chapter]")], line, bottom)) {
    const seen = [...chapter.querySelectorAll<HTMLElement>(TEXT)].filter((text) => {
      const box = boxOf(text);
      return box.bottom > line && box.top < bottom && reachable(text);
    });
    const begins = seen.filter((text) => !text.dataset.originalOf || boxOf(text).top >= top);
    const stop = begins.find((text) => text.tabIndex >= 0) ?? begins[0] ?? seen[0];
    if (stop) stops.set(chapter, stop);
  }
  return stops;
}

/** Whether its middle is on the screen. What its own card has scrolled out of sight counts as being at the card's edge. */
function inSight(element: HTMLElement, card: Element | null, { top, bottom }: Area): boolean {
  const box = element.getBoundingClientRect();
  const edge = card?.getBoundingClientRect();
  const middle = (box.top + box.bottom) / 2;
  const at = edge ? Math.min(Math.max(middle, edge.top), edge.bottom) : middle;
  return at > top && at < bottom;
}

function stopsNow(main: Element, eyeLine: number): Stop<HTMLElement>[] {
  const area = readingArea();
  const texts = textStops(main, eyeLine, area);
  const active = document.activeElement;
  const stops: Stop<HTMLElement>[] = [];
  for (const element of document.querySelectorAll<HTMLElement>(STOPS)) {
    // A card at the edge of the screen (cardDock.ts) is always in sight, like the page's own bars.
    const inBook = main.contains(element) && !element.closest("[data-dock]");
    if (inBook && element.matches(TEXT)) {
      const chosen = texts.get(element.closest("[data-chapter]")!) === element;
      if (!chosen && element !== active) continue;
      const box = boxOf(element);
      stops.push({ element, inBook, seen: chosen || (box.bottom > area.top && box.top < area.bottom), card: element.closest(".alone"), reading: chosen && box.top <= eyeLine });
      continue;
    }
    if ((element.tabIndex < 0 && element !== active) || !reachable(element)) continue;
    const card = inBook ? element.closest(CARD) : null;
    stops.push({ element, inBook, seen: inBook && inSight(element, card, area), card: card && getComputedStyle(card).float === "right" ? null : card });
  }
  return stops;
}

/** Lets the browser go on from the very end (or start) of the page, out of it, without a stop off the screen on the way. */
function leavePage(step: 1 | -1): void {
  const edge = document.createElement("span");
  edge.tabIndex = -1;
  edge.style.position = "fixed";
  document.body[step === 1 ? "append" : "prepend"](edge);
  edge.addEventListener("blur", () => edge.remove(), { once: true });
  edge.focus({ preventScroll: true });
}

/** Keeps Tab with the reader while a book is open. `eyeLine` tells where their eyes are; returns the way to stop. */
export function followTab(eyeLine: () => number): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    // A window over the page keeps Tab to itself.
    if (document.querySelector("dialog[open]") || [...document.querySelectorAll("[popover]")].some(panelOpen)) return;
    const main = document.querySelector("main.page");
    if (!main?.querySelector("[data-chapter]")) return;
    const step = event.shiftKey ? -1 : 1;
    const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    const stops = stopsNow(main, eyeLine());
    const next = nextStop(stops, active, step);
    if (!next) return leavePage(step);
    // Among the page's own bars the browser knows the way.
    const at = stops.findIndex((stop) => stop.element === active);
    if (!next.inBook && at >= 0 && !stops[at]!.inBook && stops[at + step] === next) return;
    event.preventDefault();
    next.element.focus({ preventScroll: true });
    // The rest of a card that runs off the screen comes by the least that shows it, a paragraph in it by its first line.
    // One on the screen stays where it is. In a card at the edge of the screen only the card itself scrolls.
    const inside = next.card !== null && stops[at]?.card === next.card;
    const area = readingArea();
    const { top, bottom } = next.element.getBoundingClientRect();
    if (next.element.closest("[data-dock]")) next.element.scrollIntoView({ block: "nearest", behavior: "instant" });
    else if (inside && next.element.matches("[data-block]")) (top >= area.top || bottom <= area.top) && showStart(next.element, 1, "instant");
    else if ((inside || !next.element.matches(TEXT)) && !inSight(next.element, null, area)) next.element.scrollIntoView({ block: "nearest", behavior: "instant" });
  };
  window.addEventListener("keydown", onKeyDown);
  return () => window.removeEventListener("keydown", onKeyDown);
}
