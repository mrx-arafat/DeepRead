// Where the sentence being read sits in the window, when the page should follow it, and what a card must not cover.

type Box = { top: number; bottom: number };

/** Window space taken by the top bar and by the player: text there is not really on screen. */
export const TOP_EDGE = 52;
export const BOTTOM_EDGE = 90;

export type Place = "above" | "below" | "in";

// How far up the player and a phone's tools stand for the notice of a new version, which has the foot of the window
// (offline/UpdateNotice.tsx), in px. The notice stays until the page is loaded again.
let strip = 0;

export function setNoticeStrip(px: number): void {
  strip = px;
}

/** Whether a box (viewport coordinates) is above the window, below it, or at least partly in view. */
export function placeInView(box: Box, windowHeight: number): Place {
  if (box.bottom <= TOP_EDGE) return "above";
  if (box.top >= windowHeight - strip - BOTTOM_EDGE) return "below";
  return "in";
}

/** How far down the window a sentence comes that the top bar cut: clear of the bar, and no further. */
const CLEAR_TOP = 90;

/**
 * The scroll position that shows a sentence, or null when it is well in view already. One the top bar cuts comes down
 * just clear of it, so the page hardly moves under a reader who is on those lines; any other goes a third of the way down,
 * or as much higher as a long one needs to end above the player.
 * With `onward`, for a page that follows the voice by itself, null too when that is further back: a reader who has read a
 * little ahead keeps the lines they are on, and the voice comes down the window to them.
 */
export function scrollTopFor(box: Box, windowHeight: number, scrollY: number, onward = false): number | null {
  const end = windowHeight - strip - 140;
  if (box.top >= TOP_EDGE && box.bottom <= end) return null;
  const cut = box.top < TOP_EDGE && box.bottom > TOP_EDGE;
  const highest = Math.max(CLEAR_TOP, end - (box.bottom - box.top));
  const move = box.top - (cut ? CLEAR_TOP : Math.min(windowHeight * 0.3, highest));
  return onward && move < 0 ? null : scrollY + move;
}

/**
 * The lines a card about `word` must sit above or below: the word and the sentences the reader needs to see,
 * most important first, for as many of them as still leave the card (`card` tall) room on one side within
 * `view`. A sentence out of view needs no room; with no room at all, the card covers all but the word.
 */
export function clearSpan(word: Box, keep: Box[], card: number, view: Box): Box {
  const seen = keep.filter((box) => box.bottom > view.top && box.top < view.bottom);
  for (let count = seen.length; count > 0; count--) {
    const span = seen.slice(0, count).reduce(
      (all, box) => ({ top: Math.min(all.top, box.top), bottom: Math.max(all.bottom, box.bottom) }),
      word,
    );
    if (span.top - view.top >= card || view.bottom - span.bottom >= card) return span;
  }
  return word;
}

// A word's card beside the text, in rem: its own width, and the narrowest that keeps its four colours on one line.
const CARD = 21;
const NARROW_CARD = 19;
// Clear air beside that card, in px: to the window's edge, and at least that to the text.
const SIDE_AIR = 12;

/**
 * How wide a word's card is beside the text and how far from it, in px, with `room` px between the text and the window's
 * edge. With less room than the card and the notes' `gutter` take, it is first narrower, then nearer. Null where it would
 * lie over the text: how wide the window is does not say so, for the text column grows with its letters.
 */
export function besideText(room: number, gutter: number, rem: number): { width: number; gap: number } | null {
  const free = room - SIDE_AIR;
  const width = Math.max(NARROW_CARD * rem, Math.min(CARD * rem, free - gutter));
  const gap = Math.min(gutter, free - width);
  return gap < SIDE_AIR ? null : { width, gap };
}

export type Dock = { side: "top" | "bottom"; room: number };

// A meaning with its example, listening and the colours, on a narrow phone.
const CARD_ROOM = 290;

/**
 * Where a card about `word` stands on a phone: across the foot of the screen, or across its top when the word is too low
 * for that. `room` is how tall it may grow before it would touch the word, so the word is never covered and the text
 * never moves. The sentences in `keep` stay clear too where the card has room without them.
 */
export function dockFor(word: Box, keep: Box[], view: Box, wanted: number = CARD_ROOM): Dock {
  const span = clearSpan(word, keep, wanted, view);
  const below = view.bottom - span.bottom;
  const above = span.top - view.top;
  return below >= wanted || below >= above ? { side: "bottom", room: below } : { side: "top", room: above };
}
