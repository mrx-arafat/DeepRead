// How tall an open card (a question's answer, a chapter's preview or recap) may be: what the window leaves below its top,
// above the footer (styles.css: max-height: var(--panel-max)). An explanation has no other cap: it scrolls inside
// only when it is longer than the page shows at once. Every open card follows the scroll, and a book can have dozens of
// them, so they share one listener and one pass per frame: every read comes before any write (a write between two reads
// makes the second lay the whole page out again), the footer is looked up once, and a card is written only when its
// value changes. Above its cap, or above the page's own height, the value is clamped: only the cards in the window
// change as the page moves.
import { footTop } from "./paging.ts";

/** Keeps a card from collapsing to nothing at the foot of the window. */
const MIN_PX = 48;
/** The gap left above the footer, in px. */
const MARGIN_PX = 12;

/** Each open card with its cap in rem, or none: then it may be as tall as the page shows at once. */
const panels = new Map<HTMLElement, number | undefined>();
const followers = new Set<HTMLElement>();
const written = new WeakMap<HTMLElement, number>();
let frame: number | undefined;
let listening = { resize: false, scroll: false };

/** Measures every tracked card and writes the `--panel-max` of those whose value changed. */
export function updatePanels(): void {
  if (frame !== undefined) {
    cancelAnimationFrame(frame);
    frame = undefined;
  }
  if (panels.size === 0) return;
  const root = getComputedStyle(document.documentElement);
  const rem = parseFloat(root.fontSize) || 16;
  const bottom = footTop(true) - MARGIN_PX;
  // The page starts under the top bar and its margin (styles.css: scroll-padding-top), and ends above the footer.
  const page = Math.max(MIN_PX, bottom - (parseFloat(root.scrollPaddingTop) || 0));
  const changed: Array<[HTMLElement, number]> = [];
  for (const [panel, cap] of panels) {
    const value = Math.min(cap === undefined ? page : Math.ceil(cap * rem), Math.max(MIN_PX, bottom - panel.getBoundingClientRect().top));
    if (written.get(panel) !== value) changed.push([panel, value]);
  }
  for (const [panel, value] of changed) {
    written.set(panel, value);
    panel.style.setProperty("--panel-max", `${value}px`);
  }
}

/** One measuring pass at the next frame, however many events ask for it. */
function schedule(): void {
  frame ??= requestAnimationFrame(updatePanels);
}

function listen(): void {
  if (panels.size > 0 && !listening.resize) {
    window.addEventListener("resize", schedule);
    listening.resize = true;
  }
  if (followers.size > 0 && !listening.scroll) {
    window.addEventListener("scroll", schedule, { passive: true });
    listening.scroll = true;
  }
}

function unlisten(): void {
  if (followers.size === 0 && listening.scroll) {
    window.removeEventListener("scroll", schedule);
    listening.scroll = false;
  }
  if (panels.size === 0) {
    if (listening.resize) window.removeEventListener("resize", schedule);
    listening.resize = false;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  }
}

/**
 * Keeps `panel`'s `--panel-max` right until `stop` is called: measured at the next frame (in time for the first paint of
 * the commit that mounted it, together with the other cards of that commit), when the window resizes and, with
 * `followScroll`, as the page scrolls. The light tier does not follow the scroll: its cards change with the window alone.
 * `capRem` is the card's own cap in the stylesheet, where it has one.
 */
export function trackPanel(panel: HTMLElement, followScroll: boolean, capRem?: number): () => void {
  panels.set(panel, capRem);
  if (followScroll) followers.add(panel);
  listen();
  schedule();
  return () => {
    panels.delete(panel);
    followers.delete(panel);
    written.delete(panel);
    unlisten();
  };
}
