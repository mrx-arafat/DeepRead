// Where a card the reader has just asked for opens. The line they selected stays where it is: beside the text the card
// comes to the line, and in the text, under its paragraph, the page moves only as far as the card needs to be seen.
import { AIR } from "./bringIn.ts";
import { blockText } from "./domText.ts";
import { blockElement } from "./mountRegistry.ts";
import { clearBottom, footTop, inPages, showOnPage } from "./paging.ts";
import { updatePanels } from "./panelMax.ts";
import { topbarBottom } from "./readerViewport.ts";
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
  /** The room the card is given where there is that much, and the least it can be read in. */
  need: number;
  least: number;
};

/** How far a card in the margin goes from its own place, and how far the page moves, which is not at all where there is room. */
export function besideLine({ top, bottom, line, own, above, need, least }: Beside): { shift: number; scroll: number } {
  const at = Math.max(above, top, Math.min(line, bottom - need));
  return { shift: at - own, scroll: Math.max(0, Math.min(at + least - bottom, line - top)) };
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

/** The one card that stands away from its own place. The next card asked for sends it back, so shifts never add up. */
let shifted: { card: HTMLElement; watch: ResizeObserver } | null = null;

const inMargin = (card: HTMLElement): boolean => getComputedStyle(card).float === "right";

/** Where the room starts under the cards that come before this one in the margin. */
function roomAfter(card: HTMLElement): number {
  let above = -Infinity;
  for (const other of card.closest("[data-chapter]")?.querySelectorAll<HTMLElement>(".note, .tip") ?? []) {
    if (other === card) break;
    if (inMargin(other)) above = Math.max(above, other.getBoundingClientRect().bottom + GAP);
  }
  return above;
}

function sendBack(): void {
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

type Passage = { blockId: string; quote: string; offset?: number };

const READER_INPUT = ["wheel", "touchmove", "pointerdown", "keydown"] as const;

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
  document.addEventListener("scrollend", () => {
    listening.abort();
    glide(left, behavior);
  }, { signal: listening.signal });
}

/** Opens a card the reader has just asked for. `need` and `least`: the room it takes beside the text, in rem. */
export function placeCard(card: HTMLElement, passage: Passage, { need, least, whole = false, behavior }: { need: number; least: number; whole?: boolean; behavior: ScrollBehavior }): void {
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
    return;
  }
  const { top, bottom } = view();
  const room = bottom - top;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const own = card.getBoundingClientRect().top;
  const { shift, scroll } = besideLine({ top, bottom, line: passageTop(passage) ?? own, own, above: roomAfter(card), need: Math.min(need * rem, room), least: Math.min(least * rem, room) });
  shiftBy(card, shift);
  updatePanels();
  if (scroll < 1) return;
  if (inPages()) showOnPage(card.getBoundingClientRect());
  else window.scrollBy({ top: scroll, behavior });
}
