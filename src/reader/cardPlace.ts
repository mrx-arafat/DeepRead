// Where a card the reader has just asked for opens. The line they selected stays where it is: beside the text the card
// comes to the line, and in the text, under its paragraph, the page moves only as far as the card needs to be seen.
import { AIR } from "./bringIn.ts";
import { blockText, rangeWithin } from "./domText.ts";
import { blockElement } from "./mountRegistry.ts";
import { type Box, clearBottom, footTop, inPages, mergeLines, pageRoom, showOnPage } from "./paging.ts";
import { updatePanels } from "./panelMax.ts";
import { topbarBottom } from "./readerViewport.ts";
import { coverOf } from "./tongue/covered.ts";
import { lineTop } from "./useReadingPosition.ts";

/** The gap between two cards in the margin, in px: the stylesheet's margin under a card. */
const GAP = 16;
/** The gap a card keeps above the foot of the window, in px: as in panelMax.ts. */
const FOOT_AIR = 12;
/** How much of a card in the text must show for its answer to be seen starting, in px. */
const START = 144;
/** With this much of it in the window, in px, the reader sees that the card has come. */
const HEAD = 72;

type Beside = {
  /** The part of the window the text shows in. */
  top: number;
  bottom: number;
  /** The selected line. */
  line: number;
  /** Where the card stands by itself, level with its paragraph or under the card above. */
  own: number;
  /** Where the room under the card above starts. */
  above: number;
  /** Where it would start without the notes the reader is writing: for one of those the card goes lower, and the page stays. */
  noteless?: number;
  /** The room the card is given where there is that much, and the least it can be read in. */
  need: number;
  least: number;
};

/** How far a card in the margin goes from its own place, and how far the page moves, which is not at all where there is room. */
export function besideLine({ top, bottom, line, own, above, noteless = above, need, least }: Beside): { shift: number; scroll: number } {
  const under = (start: number) => Math.max(start, top, Math.min(line, bottom - need));
  const at = under(above);
  const missing = Math.max(under(noteless) + least, at + HEAD) - bottom;
  return { shift: at - own, scroll: Math.max(0, Math.min(missing, line - top)) };
}

/**
 * How far a card in the margin goes up for an answer that has outgrown the room under it: by the `lack`, what of the
 * answer is out of sight, as far as the `floor`, the top of the page or the foot of the card above, and never down.
 */
export function riseBy({ lack, top, floor }: { lack: number; top: number; floor: number }): number {
  return Math.max(0, Math.min(lack, top - floor));
}

/**
 * How far the page moves for a card in the text that starts at `own`: by the least that puts `show` px of it in the
 * window, or fewer where the selected line would leave it.
 */
export function underPassage({ top, bottom, line, own, show }: { top: number; bottom: number; line: number; own: number; show: number }): number {
  if (own < top) return own - top;
  const wanted = Math.max(0, own - (bottom - show));
  const kept = line - top;
  return kept < wanted && kept >= own - (bottom - HEAD) ? kept : wanted;
}

/**
 * How far the page moves (up the book: below zero) to show `lines`, the first ones of a text that was opened or gone to:
 * by the least that shows them all, or as many as leave the line at `stay` on the screen. Where not one of them would be
 * seen that way, the reader gets what they asked for, and that line goes.
 */
export function startShift(lines: Box[], stay: number, view: Box): number {
  if (lines[0]!.top < view.top) return lines[0]!.top - view.top;
  for (const { bottom } of [...lines].reverse()) {
    const by = Math.max(0, bottom - view.bottom);
    if (stay - by >= view.top) return by;
  }
  return Math.max(0, lines.at(-1)!.bottom - view.bottom);
}

/** The one card that stands away from its own place. The next card asked for sends it back, so shifts never add up. */
let shifted: { card: HTMLElement; watch: ResizeObserver } | null = null;

export const inMargin = (card: HTMLElement): boolean => getComputedStyle(card).float === "right";

/** Where the room starts under the cards that come before this one in the margin, or under those with no words of the reader's own. */
function roomAfter(card: HTMLElement, noteless = false): number {
  let above = -Infinity;
  for (const other of card.closest("[data-chapter]")?.querySelectorAll<HTMLElement>(".note, .tip") ?? []) {
    if (other === card) break;
    if (inMargin(other) && !(noteless && other.matches(".note-box"))) above = Math.max(above, other.getBoundingClientRect().bottom + GAP);
  }
  return above;
}

/** Ends the watch on the card whose answer is still coming in. */
let settle: (() => void) | null = null;

function sendBack(): void {
  settle?.();
  if (!shifted) return;
  shifted.watch.disconnect();
  window.removeEventListener("resize", recheck);
  shifted.card.style.marginTop = "";
  shifted = null;
}

/** The card above may grow as its answer comes, and a narrower window has no margin. */
function recheck(): void {
  if (!shifted) return;
  const { card } = shifted;
  if (!card.isConnected || !inMargin(card)) return sendBack();
  const over = roomAfter(card) - card.getBoundingClientRect().top;
  if (over > 0) card.style.marginTop = `${(parseFloat(card.style.marginTop) || 0) + over}px`;
}

function shiftBy(card: HTMLElement, by: number): void {
  if (Math.abs(by) < 1) return;
  card.style.marginTop = `${by}px`;
  const watch = new ResizeObserver(recheck);
  for (const other of card.closest("[data-chapter]")?.querySelectorAll(".note, .tip") ?? []) if (other !== card) watch.observe(other);
  window.addEventListener("resize", recheck);
  shifted = { card, watch };
}

/** Where a card's passage starts on the page now, in the book's words or the translation over them. */
function passageTop({ blockId, quote, offset }: Passage): number | null {
  const block = quote ? blockElement(blockId) : null;
  if (!block) return null;
  const firstLine = quote.split(/\s*\n\s*/)[0] ?? "";
  return lineTop(block, offset ?? Math.max(0, blockText(block).indexOf(firstLine)));
}

export type Passage = { blockId: string; quote: string; offset?: number };

/** The lines from one character of a paragraph to another, in the book's words or, by their share of it, in the translation over them. */
function linesOf(block: HTMLElement, start: number, end: number): Box[] {
  const cover = coverOf(block);
  // Copied by hand: the numbers of the browser's own boxes do not come along in a copy.
  if (!cover) return [...(rangeWithin(block, start, end)?.getClientRects() ?? [])].map(({ top, bottom }) => ({ top, bottom }));
  const box = cover.getBoundingClientRect();
  const at = (offset: number) => box.top + (box.height * offset) / Math.max(1, blockText(block).length);
  const step = parseFloat(getComputedStyle(cover).lineHeight) || box.height;
  const lines: Box[] = [];
  for (let top = at(start); top < at(end); top += step) lines.push({ top, bottom: Math.min(top + step, box.bottom) });
  return lines;
}

/** The lines of a card's passage where they are on the page now, first to last. It may run over several paragraphs. */
export function passageLines({ blockId, quote, offset }: Passage): Box[] {
  const first = quote ? blockElement(blockId) : null;
  if (!first) return [];
  const parts = quote.split(/\s*\n\s*/);
  const blocks = parts.length > 1 ? [...(first.closest("[data-chapter]")?.querySelectorAll<HTMLElement>("[data-block]") ?? [])] : [first];
  const from = blocks.indexOf(first);
  return mergeLines(
    parts.flatMap((part, at) => {
      const block = blocks[from + at];
      const start = !block ? -1 : at === 0 ? (offset ?? Math.max(0, blockText(block).indexOf(part))) : blockText(block).indexOf(part);
      return start < 0 ? [] : linesOf(block!, start, start + part.length);
    }),
  );
}

/**
 * Shows the first `count` lines of a paragraph that was opened or gone to, and no more of it, so the page moves as little
 * as it can. `stay`: what the reader is looking at above it, the line that should not leave the screen, and the top of its
 * paragraph. A book in pages turns to one that starts with that paragraph, or that line, or else with the text itself.
 */
export function showStart(text: Element, count: number, behavior: ScrollBehavior, stay?: { line: number; top: number }): void {
  const { top, bottom } = text.getBoundingClientRect();
  const step = parseFloat(getComputedStyle(text).lineHeight) || bottom - top;
  const view = { top: topbarBottom() + AIR, bottom: Math.min(clearBottom(), footTop(true)) - AIR };
  const missing = () => {
    const box = text.getBoundingClientRect();
    const lines = Array.from({ length: count }, (_, at) => ({ top: box.top + at * step, bottom: Math.min(box.top + (at + 1) * step, box.bottom) }));
    return startShift(lines, box.top - (stay ? top - stay.line : 0), view);
  };
  if (!inPages()) return glide(missing, behavior);
  const by = missing();
  if (Math.abs(by) < 1) return;
  const end = by > 0 ? view.bottom + by : top + step;
  const start = [stay?.top, stay?.line].find((from) => from !== undefined && end - from <= pageRoom()) ?? top;
  showOnPage({ top: start, bottom: end });
}

const READER_INPUT = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
/** With no scrolling for this long, in ms, a scroll has ended. Safari before 26.2 does not say so itself. */
const QUIET = 120;

/**
 * Moves the page by what `left` says is still missing. A chapter that comes in above corrects the page at once, which
 * ends a smooth scroll half way, with the card still out of sight: it goes on from there, unless the reader has moved.
 */
function glide(left: () => number, behavior: ScrollBehavior): void {
  const by = left();
  if (Math.abs(by) < 1) return;
  window.scrollBy({ top: by, behavior });
  if (behavior !== "smooth") return;
  const listening = new AbortController();
  for (const input of READER_INPUT) window.addEventListener(input, () => listening.abort(), { signal: listening.signal, passive: true, capture: true });
  const goOn = (): void => {
    listening.abort();
    glide(left, behavior);
  };
  const saysSo = "onscrollend" in document;
  if (saysSo) return document.addEventListener("scrollend", goOn, { signal: listening.signal });
  // Counted from the last move, so a page that cannot move any further is not asked again.
  let quiet: ReturnType<typeof setTimeout> | undefined;
  document.addEventListener("scroll", () => {
    clearTimeout(quiet);
    quiet = setTimeout(goOn, QUIET);
  }, { signal: listening.signal, passive: true });
  listening.signal.addEventListener("abort", () => clearTimeout(quiet));
}

/**
 * A card stands by its line while its answer is short. As the answer outgrows the room under the card, the card goes up
 * by what does not fit, so the answer is not left to scroll in a small box under an empty margin. The text beside it
 * does not move. It ends when the reader moves the page themselves, or asks for another card.
 */
function followAnswer(card: HTMLElement, answer: HTMLElement, view: () => Box): void {
  let frame: number | undefined;
  const listening = new AbortController();
  const rise = (): void => {
    frame = undefined;
    if (!card.isConnected || !inMargin(card)) return stop();
    const by = riseBy({ lack: answer.scrollHeight - answer.clientHeight, top: card.getBoundingClientRect().top, floor: Math.max(view().top, roomAfter(card)) });
    if (by < 1) return;
    const at = (parseFloat(card.style.marginTop) || 0) - by;
    if (shifted?.card === card) card.style.marginTop = `${at}px`;
    else shiftBy(card, at);
    updatePanels();
  };
  // One look per frame, however many words came in.
  const watch = new MutationObserver(() => {
    frame ??= requestAnimationFrame(rise);
  });
  const stop = (): void => {
    watch.disconnect();
    listening.abort();
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (settle === stop) settle = null;
  };
  watch.observe(answer, { childList: true, subtree: true, characterData: true });
  for (const input of READER_INPUT) window.addEventListener(input, stop, { signal: listening.signal, passive: true, capture: true });
  settle = stop;
}

/**
 * Opens a card the reader has just asked for. `need` and `least`: the room it takes beside the text, in rem. `answer`:
 * the part of the card its answer comes into, for a card that goes up as the answer grows. `whole`: a card to write in,
 * which is always seen to its foot. Returns the room it has down to the foot of the window, in rem.
 */
export function placeCard(card: HTMLElement, passage: Passage, { need, least, whole = false, answer, behavior }: { need: number; least: number; whole?: boolean; answer?: HTMLElement | null; behavior: ScrollBehavior }): number {
  sendBack();
  const view = () => ({ top: topbarBottom() + AIR, bottom: Math.min(clearBottom(), footTop(true)) - FOOT_AIR });
  if (!inMargin(card)) {
    const missing = () => {
      const { top, bottom } = view();
      const box = card.getBoundingClientRect();
      const show = Math.min(whole ? box.height : START, box.height, bottom - top);
      return underPassage({ top, bottom, line: passageTop(passage) ?? -Infinity, own: box.top, show });
    };
    // A book in pages is turned to the page the card is on, never moved by a part of one.
    if (!inPages()) glide(missing, behavior);
    else if (missing() !== 0) showOnPage(card.getBoundingClientRect());
    return Infinity;
  }
  const { top, bottom } = view();
  const room = bottom - top;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const own = card.getBoundingClientRect().top;
  const { shift, scroll } = besideLine({ top, bottom, line: passageTop(passage) ?? own, own, above: roomAfter(card), noteless: roomAfter(card, !whole), need: Math.min(need * rem, room), least: Math.min(least * rem, room) });
  shiftBy(card, shift);
  updatePanels();
  if (answer) followAnswer(card, answer, view);
  if (scroll >= 1) {
    if (inPages()) showOnPage(card.getBoundingClientRect());
    else window.scrollBy({ top: scroll, behavior });
  }
  return Math.ceil(bottom - (own + shift - scroll)) / rem;
}
