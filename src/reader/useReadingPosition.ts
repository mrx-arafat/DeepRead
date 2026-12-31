import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useHistoryState } from "wouter/use-browser-location";
import type { Block, BookDetail, Chapter, ReadingProgress } from "../../shared/types.ts";
import { ofAnotherReader } from "../api.ts";
import { tierParams } from "../deviceTier.ts";
import { isStoredCopy } from "../offline/bookStore.ts";
import { bookPercent, chapterMinutesLeft, indexAtLine } from "./book.ts";
import { footTop, inPages, pageFrame } from "./paging.ts";
import { blockText, rangeWithin } from "./domText.ts";
import { blockElement, ensureMounted } from "./mountRegistry.ts";
import { coverOf, uncover } from "./tongue/covered.ts";
import { drawWidth, sideAsked } from "./tongue/sideBySide.ts";
import { BOOK_START } from "./passageLink.ts";
import { forgetPlace, resumeAt, retryPlace, savePlace } from "./placeStore.ts";
import { followTab } from "./tabHere.ts";

type Position = {
  /** The chapter at the top of the window. */
  chapterId: string | null;
  /** How much of the whole book lies above the top of the window, 0 to 100. */
  percent: number;
  /** About how many minutes of that chapter are left to read; null until it is measured. */
  minutesLeft: number | null;
  /** The closing panel has entered the visible reading area. */
  completed: boolean;
};

export type ReadingPosition = Position & {
  detour: ReadingDetour | null;
  returning: boolean;
  detourError: string | null;
  visitPlace: (target: Place, how?: VisitHow) => boolean;
  /** The page the reader is on: the one a visit leads back to while there is one. */
  placeNow: () => Place | null;
  holdForLink: () => { giveUp: () => void } | null;
  backFromVisit: () => void;
  returnToPlace: () => void;
  cancelReturn: () => void;
  stayHere: () => void;
};

export interface VisitHow {
  /** Takes this page of history instead of adding one. */
  replace?: boolean;
  /** False leaves the focus where it is, in the search field, say. */
  focus?: boolean;
  /** The reader's page, when it is no longer the one on screen (a phone's keyboard moved it). */
  from?: Place | null;
}

/** How the page stood when a visit left it: how far above the eye line the top of the reader's line was (under it: less than nothing), in a window this wide and text this size. */
export interface Stand {
  above: number;
  width: number;
  size: string;
}

export interface ReadingDetour {
  bookId: string;
  returnTo: Place;
  /** Kept beside the place, never in it: the saved place stays where its line begins. */
  stand?: Stand;
  returning?: boolean;
  from?: Place;
}

/** The chapter at the eye line, and the block there or next below it; no block once its text is behind the reader. */
type Spot = { chapter: HTMLElement; block: HTMLElement | null; blocks: NodeListOf<HTMLElement> };

/** How often, and how many times, the opening asks for the text of the place it opens at: about a second and a half. */
const WAIT_MS = 30;
/** What a reader does to move the page. The page also scrolls without them, as a chapter gives way to another. */
export const READER_INPUT = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
const WAIT_TRIES = 50;

/** Where the reader's eyes are: just under the top bar. */
export const EYE_LINE = 96;

/** The eye line now: in pages, the first line of the page, so the place kept is the line a reopened page starts on. */
export const eyeLine = (): number => (inPages() ? pageFrame().top + 2 : EYE_LINE);

const bottomOf = (elements: ArrayLike<HTMLElement>, part: (element: HTMLElement) => Element | null) => (index: number) => {
  const element = elements[index];
  return element ? (part(element) ?? element).getBoundingClientRect().bottom : 0;
};

// The empty space after a chapter's last box leads into the next chapter, so it counts as that one's start.
const chapterContent = (chapter: HTMLElement) => chapter.lastElementChild;
// A note under its paragraph (small screens) counts as part of that paragraph.
const blockRow = (block: HTMLElement) => block.closest(".row");

/**
 * The chapter and block at the eye line, found by their positions so that anything over the text (the way back
 * to earlier chapters, a popover, the chapter list) cannot hide them.
 */
function spotAtEyeLine(): Spot | null {
  const chapters = document.querySelectorAll<HTMLElement>("[data-chapter]");
  if (chapters.length === 0) return null;
  // Above the first chapter on the page counts as its start, below the last as its end.
  const at = indexAtLine(chapters.length, bottomOf(chapters, chapterContent), eyeLine());
  const chapter = chapters[Math.min(at, chapters.length - 1)];
  if (!chapter) return null;
  const blocks = chapter.querySelectorAll<HTMLElement>("[data-block]");
  // Mobile scrolling retains the DOM inside measured chunks. Probe chunk wrappers first:
  // asking for arbitrary offscreen paragraph geometry would force skipped chunks to render.
  const chunks = chapter.querySelectorAll<HTMLElement>(".text-chunk");
  let candidates: ArrayLike<HTMLElement> = blocks;
  if (chunks.length && chunks[0]!.getBoundingClientRect().height > 0) {
    const chunkAt = indexAtLine(chunks.length, bottomOf(chunks, (element) => element), eyeLine());
    const chunk = chunks[chunkAt];
    if (chunk?.dataset?.placeholder !== undefined) return null;
    candidates = chunk?.querySelectorAll<HTMLElement>("[data-block]") ?? [];
    // A figure-only chunk points to the following source text. Find it without probing
    // distant descendant geometry, which would force skipped chunks to render.
    if (!candidates.length) {
      for (let next = chunkAt + 1; next < chunks.length; next++) {
        const following = chunks[next]!.querySelectorAll<HTMLElement>("[data-block]");
        if (following.length) return { chapter, block: following[0]!, blocks };
      }
      return { chapter, block: null, blocks };
    }
  }
  let block = candidates[indexAtLine(candidates.length, bottomOf(candidates, blockRow), eyeLine())] ?? null;
  if (!block && candidates !== blocks && candidates.length) {
    // Trailing figures can occupy the eye line after this chunk's last source paragraph.
    // Keep the next logical text anchor rather than prematurely marking the chapter complete.
    const last = Array.prototype.indexOf.call(blocks, candidates[candidates.length - 1]) as number;
    block = blocks[last + 1] ?? null;
  }
  return { chapter, block, blocks };
}

/** The book block at the top of the window, if any. */
export function blockAtTop(): HTMLElement | null {
  return spotAtEyeLine()?.block ?? null;
}

/**
 * Where reading begins from here, aloud or at speed: the one of `blocks` at the eye line, or with none there (a picture,
 * the card at the end of a chapter) the first one below it.
 */
export function blockAtLine(blocks: Block[]): Block | undefined {
  const known = (id: string | undefined): Block | undefined => (id ? blocks.find((block) => block.id === id) : undefined);
  const here = known(blockAtTop()?.dataset.block);
  if (here) return here;
  const line = eyeLine();
  for (const element of document.querySelectorAll<HTMLElement>("main.page [data-block]")) {
    const block = element.getBoundingClientRect().bottom > line ? known(element.dataset.block) : undefined;
    if (block) return block;
  }
  return undefined;
}

/** A range over the character at `offset`, moved on past spaces: one where a line wraps may have no box of its own. */
function charRange(block: HTMLElement, offset: number): Range {
  const text = blockText(block);
  let at = Math.min(Math.max(offset, 0), text.length - 1);
  while (at < text.length - 1 && /\s/.test(text.charAt(at))) at++;
  return rangeWithin(block, at, at + 1)!;
}

/** Where the line at `line` starts in the full block text. */
export function offsetAtLine(block: HTMLElement, line: number): number {
  const text = blockText(block);
  // Under a translation read alone, the same share of the paragraph: the two run at different lengths.
  const cover = coverOf(block)?.getBoundingClientRect();
  if (cover) return interpolatedOffset(text.length, cover.top, cover.bottom, line);
  const box = block.getBoundingClientRect();
  // While the translated paragraph is at the eye line its source is already above it.
  // Preserve the exact end offset without binary-searching source character rectangles.
  if (box.bottom <= line) return text.length;
  if (box.top >= line) return 0;
  return indexAtLine(text.length, (index) => charRange(block, index).getBoundingClientRect().bottom, line);
}

/**
 * About where the line at `line` starts, in a block of `length` characters whose box runs from `top` to `bottom`: the
 * share of the text that the box has above the line. For prose it lands within a line or two of `offsetAtLine`, from one
 * rectangle instead of a search that measures a range of characters at every step.
 */
export function interpolatedOffset(length: number, top: number, bottom: number, line: number): number {
  if (bottom <= line) return length;
  if (top >= line || bottom <= top) return 0;
  return Math.floor((length * (line - top)) / (bottom - top));
}

/** `offsetAtLine`, estimated, for the tick that runs while the page moves and the exact line is not needed. */
function offsetNearLine(block: HTMLElement, line: number): number {
  const box = (coverOf(block) ?? block).getBoundingClientRect();
  return interpolatedOffset(blockText(block).length, box.top, box.bottom, line);
}

/** The line holding a logical character offset, even when inline styles split its text nodes. */
export function lineTop(block: HTMLElement, offset: number): number {
  const cover = coverOf(block)?.getBoundingClientRect();
  if (cover) return cover.top + (cover.height * offset) / Math.max(1, blockText(block).length);
  return blockText(block).length > 0 ? charRange(block, offset).getBoundingClientRect().top : block.getBoundingClientRect().top;
}

// The place the last text size change kept on screen. Until the reader scrolls, the next change keeps that same
// place: taking the start of the line it reflowed into instead would creep back through the text with every tap.
let kept: { block: HTMLElement; offset: number; top: number } | null = null;

/**
 * Runs `change`, which reflows the book (a new text size), then scrolls so that the line the reader is on stays where
 * it was on screen, as in an e-reader. The browser's own scroll anchoring does not hold it through a text size change.
 */
export function keepingLine(change: () => void): void {
  const blockId = kept?.block.dataset.block;
  const current = blockId ? blockElement(blockId) : kept?.block;
  const again = kept && current?.isConnected && lineTop(current, kept.offset) === kept.top ? { ...kept, block: current } : null;
  const block = again?.block ?? blockAtTop();
  if (!block) return change();
  const offset = again?.offset ?? offsetAtLine(block, eyeLine());
  const top = lineTop(block, offset);
  const beforeEye = eyeLine();
  change();
  const afterEye = eyeLine();
  window.scrollBy(0, lineTop(block, offset) - (beforeEye === afterEye ? top : afterEye));
  kept = { block, offset, top: lineTop(block, offset) };
}

/**
 * How far into its chapter the spot is, 0 to 1, by the text above the line the reader is on (the server counts it the
 * same way, so the shelf agrees with the top bar). Above the text (heading, preview) is 0; the recap after it is 1.
 */
// Source blocks are immutable for the lifetime of their mounted chapter. Highlights can wrap
// their text nodes, and translations/notes can change row height, without changing source lengths.
const chapterLengths = new WeakMap<HTMLElement, { first?: HTMLElement; last?: HTMLElement; count: number; prefix: number[] }>();

function fractionRead({ chapter, block, blocks }: Spot, offset: number): number {
  if (!block) return 1;
  if (block.dataset.charsBefore !== undefined && chapter.dataset.chars !== undefined) {
    const above = Number(block.dataset.charsBefore);
    const total = Number(chapter.dataset.chars);
    if (Number.isFinite(above) && above >= 0 && Number.isFinite(total) && total >= 0) {
      return total > 0 ? (above + offset) / total : 0;
    }
  }
  let lengths = chapterLengths.get(chapter);
  if (!lengths || lengths.count !== blocks.length || lengths.first !== blocks[0] || lengths.last !== blocks[blocks.length - 1]) {
    const prefix = [0];
    for (const each of blocks) prefix.push(prefix[prefix.length - 1]! + (each.textContent?.length ?? 0));
    lengths = { first: blocks[0], last: blocks[blocks.length - 1], count: blocks.length, prefix };
    chapterLengths.set(chapter, lengths);
  }
  const index = Array.prototype.indexOf.call(blocks, block) as number;
  const total = lengths.prefix[lengths.prefix.length - 1]!;
  const above = lengths.prefix[index]!;
  const within = Math.min(Math.max(offset, 0), lengths.prefix[index + 1]! - above);
  return total > 0 ? (above + within) / total : 0;
}

/** The closing heading is wholly above the footer, so no chapter time remains to be read. */
function atBookEnd(): boolean {
  const heading = document.querySelector("#book-end-title");
  if (!heading) return false;
  const footerTop = document.querySelector(".reading-footer")?.getBoundingClientRect().top ?? window.innerHeight;
  return heading.getBoundingClientRect().bottom <= footerTop;
}

const same = (a: Position, b: Position) =>
  a.chapterId === b.chapterId && a.percent === b.percent && a.minutesLeft === b.minutesLeft && a.completed === b.completed;

/**
 * Runs `run` once `delay` ms have passed since the last `poke`. Scroll events come every frame, so instead of clearing
 * and setting a timer for each, one timer waits and, when it fires early, waits again for the time still missing.
 */
function whenStill(delay: number, run: () => void): { poke: () => void; cancel: () => void } {
  let timer: number | undefined;
  let last = 0;
  const fire = () => {
    const missing = last + delay - performance.now();
    if (missing > 0) {
      timer = window.setTimeout(fire, missing);
      return;
    }
    timer = undefined;
    run();
  };
  return {
    poke: () => {
      last = performance.now();
      timer ??= window.setTimeout(fire, delay);
    },
    cancel: () => {
      window.clearTimeout(timer);
      timer = undefined;
    },
  };
}

export type Place = Required<Pick<ReadingProgress, "chapterId" | "blockId" | "offset">>;

/** The block at the eye line and how far into it the line there starts. */
function placeOf(spot: Spot | null, offset?: number): Place | null {
  const blockId = spot?.block?.dataset.block;
  const chapterId = spot?.chapter.dataset.chapter;
  if (!spot?.block || !blockId || !chapterId) return null;
  return { chapterId, blockId, offset: offset ?? offsetAtLine(spot.block, eyeLine()) };
}

const placeAtEyeLine = (): Place | null => placeOf(spotAtEyeLine());

/**
 * The end of the book's text: the place kept once the closing heading is in view, where the top bar says 100%, so that
 * the shelf, which counts the place, says 100% too. Null while the last block is not on the page.
 */
function endOfText(): Place | null {
  const chapters = document.querySelectorAll<HTMLElement>("[data-chapter]");
  const chapter = chapters[chapters.length - 1];
  const chapterId = chapter?.dataset.chapter;
  const last = chapter?.dataset.lastBlock ? blockElement(chapter.dataset.lastBlock) : null;
  return chapterId && last?.dataset.block ? { chapterId, blockId: last.dataset.block, offset: blockText(last).length } : null;
}

/** The place the reader is at: the line at the eye line, or the end of the text once the book's end is in view. */
const placeHere = (): Place | null => (atBookEnd() ? endOfText() : null) ?? placeAtEyeLine();

/**
 * The place kept with a page of the browser's history (its `history.state`), so that Back and Forward return to it.
 * The state may have been written by anything, so it is checked, not trusted.
 */
export function placeIn(state: unknown): Place | null {
  const place: unknown = typeof state === "object" && state !== null ? (state as { place?: unknown }).place : null;
  if (typeof place !== "object" || place === null) return null;
  const { chapterId, blockId, offset } = place as Record<string, unknown>;
  return typeof chapterId === "string" && chapterId.length > 0 && typeof blockId === "string" && blockId.length > 0 && typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0
    ? { chapterId, blockId, offset }
    : null;
}

/** A line, and the gap over a paragraph, are nearer the eye line than this: a larger measure was not taken where the reader stood. */
const MAX_ABOVE = 400;

function standIn(value: unknown): Stand | null {
  if (!value || typeof value !== "object" || !("above" in value) || !("width" in value) || !("size" in value)) return null;
  const { above, width, size } = value;
  const sound = typeof above === "number" && Math.abs(above) < MAX_ABOVE && typeof width === "number" && Number.isFinite(width) && typeof size === "string";
  return sound ? { above, width, size } : null;
}

/** A deliberate source visit can restore only the validated return position belonging to this book. */
export function detourIn(state: unknown, bookId: string): ReadingDetour | null {
  if (!state || typeof state !== "object" || !("readingDetour" in state)) return null;
  const detour = state.readingDetour;
  if (!detour || typeof detour !== "object" || !("bookId" in detour) || detour.bookId !== bookId || !("returnTo" in detour)) return null;
  const returnTo = placeIn({ place: detour.returnTo });
  if (!returnTo) return null;
  const returning = "returning" in detour && detour.returning === true;
  const from = returning && "from" in detour ? placeIn({ place: detour.from }) : null;
  const stand = standIn("stand" in detour ? detour.stand : null);
  return { bookId, returnTo, ...(stand ? { stand } : {}), ...(returning ? { returning: true } : {}), ...(from ? { from } : {}) };
}

/** Whether this page of history still stands where a visit landed: the reader has not moved on from the passage. */
const landedIn = (state: unknown): boolean => typeof state === "object" && state !== null && (state as { landed?: unknown }).landed === true;

/**
 * How far under the reader's line a visited passage lands, so the words that lead up to it are on screen as well: a
 * fifth of the room there is above the search bar, which on a phone held sideways is only a few lines.
 * A page starts with whole lines, so in Pages the passage is the first.
 */
const visitLead = (): number => (inPages() ? 0 : Math.max(0, Math.round((footTop() - EYE_LINE) / 5)));

/** The size the text of a paragraph is set in, as the page draws it now. */
const textSizeOf = (element: HTMLElement): string => getComputedStyle(element).fontSize;

/**
 * How the line of `place` stands now, for a visit that leaves it: null when its top is on the eye line or the place is
 * not on the page, and in Pages, where a page begins on a whole line. A paragraph's first line stands under the eye
 * line while the gap over it is at the reader's eyes.
 */
function standOf(place: Place): Stand | null {
  const element = inPages() || place.blockId === BOOK_START ? null : blockElement(place.blockId);
  const above = element ? eyeLine() - lineTop(element, place.offset) : 0;
  return element && above !== 0 && Math.abs(above) < MAX_ABOVE ? { above, width: window.innerWidth, size: textSizeOf(element) } : null;
}

/**
 * Resolves the logical text anchor against the current viewport, in either reading layout. `seen`: its own words are to be read there.
 * `stand`: the page goes back exactly as it stood, while the window and the text are the size they were then; after a
 * change of either the lines are other lines, and the place's own line goes to the eye line.
 */
function restorePlace(place: Place, lead = 0, seen = false, stand?: Stand): HTMLElement | null {
  if (place.blockId === BOOK_START) {
    const section = document.querySelector<HTMLElement>(`[data-chapter="${CSS.escape(place.chapterId)}"]`);
    section?.scrollIntoView({ block: "start", behavior: "instant" });
    return section;
  }
  ensureMounted(place.chapterId, place.blockId);
  const element = blockElement(place.blockId);
  if (!element || element.closest<HTMLElement>("[data-chapter]")?.dataset.chapter !== place.chapterId) return null;
  if (seen) uncover(element);
  const above = stand && !inPages() && window.innerWidth === stand.width && textSizeOf(element) === stand.size ? stand.above : 0;
  window.scrollBy({ top: lineTop(element, place.offset) - eyeLine() - lead + above, behavior: "instant" });
  return element;
}

/**
 * What the top bar shows while a chapter opens: the chapter (in the URL, or with none there the one the book continues
 * at) and where it starts in the book, or, when it reopens at the place saved in it (`resuming`: nothing saved from
 * this page since), that place's percentage, as the shelf showed it.
 */
function openingPosition(book: BookDetail, chapterId: string | null, resuming: boolean): Position {
  const id = chapterId ?? book.progress?.chapterId ?? null;
  if (!id) return { chapterId: null, percent: 0, minutesLeft: null, completed: false };
  const percent = resuming && book.progress?.chapterId === id ? book.progress.percent : bookPercent(book.chapters, id, 0);
  return { chapterId: id, percent, minutesLeft: null, completed: false };
}

/** Safari refuses more than 100 history changes in 30 s; a refused one only costs what it would have kept. */
function changingHistory(change: () => void): void {
  try {
    change();
  } catch {
    // The place saved to the server still holds.
  }
}

/**
 * Follows the reader through the book: the chapter and whole-book percentage at the top of the window, reading
 * progress saved to the server, and the URL kept on the current chapter so a reload reopens it.
 * Each time the book (re)starts at `start`, it also sets the opening scroll position.
 */
export function useReadingPosition(
  bookId: string,
  chapterId: string | null,
  book: BookDetail | null,
  start: Chapter | undefined,
): ReadingPosition {
  const [, navigate] = useLocation();
  const historyState = useHistoryState();
  const textVersion = book?.textVersion;
  const detour = detourIn(historyState, bookId);
  const detourKey = JSON.stringify(detour);
  const [detourError, setDetourError] = useState<string | null>(null);
  const [position, setPosition] = useState<Position>({ chapterId: null, percent: 0, minutesLeft: null, completed: false });
  // The newest progress saved from this page; the copy in `book` is only as fresh as the page load.
  const saved = useRef<Place | null>(null);
  const opened = useRef<Chapter | null>(null);
  const inUrl = useRef(chapterId);
  // Where the reader last stood still outside a visit, and the visit under way: a new page of history knows neither.
  const stood = useRef<Place | null>(null);
  const visit = useRef(detour);
  // A new page of history renders before anyone can give it its state: the visit under way is not over because of that.
  if (historyState !== null) visit.current = detour;
  // A visit added a page of history over one of this chapter: Back to that one has a place to return to.
  const visited = useRef(false);
  // The chapter the last visit was shown in.
  const visitedIn = useRef<Chapter | null>(null);
  const restored = useRef<{ place: Place; scrollY: number; stand?: Stand } | null>(null);
  // The book is opening at a place whose text is not on the page yet: nothing is saved until it is (or the reader moves).
  const awaiting = useRef(false);
  const retryWait = useRef<number | undefined>(undefined);
  const acted = useRef(false);
  // Leaving the book, the effect below can save only what it last measured: its cleanup runs once the text is gone. A
  // layout effect's cleanup runs while the text is still on the page, so that is where the reader is read one last time.
  const unmounting = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => unmounting.current?.(), []);
  useEffect(() => followTab(eyeLine), []);
  useEffect(
    () => () => {
      awaiting.current = false;
      window.clearTimeout(retryWait.current);
    },
    [],
  );

  const finishReturn = useCallback((target: Place, stand?: Stand): boolean => {
    const element = restorePlace(target, 0, false, stand);
    if (!element) return false;
    // A reader with no saved place returns to the top of the book: where that is counts as read only once they move.
    const place = target.blockId === BOOK_START ? (placeAtEyeLine() ?? target) : target;
    saved.current = place;
    restored.current = { place, scrollY: window.scrollY, ...(stand ? { stand } : {}) };
    const { readingDetour: _detour, landed: _landed, ...state } = history.state ?? {};
    changingHistory(() => history.replaceState({ ...state, placeText: textVersion ?? "", place }, ""));
    element.focus({ preventScroll: true });
    setDetourError(null);
    return true;
  }, [textVersion]);

  const placeNow = useCallback((): Place | null => detourIn(history.state, bookId)?.returnTo ?? placeHere(), [bookId]);

  const visitPlace = useCallback((target: Place, { replace = false, focus = true, from }: VisitHow = {}): boolean => {
    const place = placeIn({ place: target });
    const already = detourIn(history.state, bookId);
    const returnTo = already?.returnTo ?? from ?? placeAtEyeLine();
    // Only a place taken at the eye line just now has a stand to measure: a visit from a visit keeps the first one's.
    const stand = already ? already.stand : from || !returnTo ? null : standOf(returnTo);
    if (!place || !book?.chapters.some((chapter) => chapter.id === place.chapterId) || !returnTo) {
      setDetourError("The passage is not available yet. Keep reading and try it again.");
      return false;
    }
    setDetourError(null);
    restored.current = null;
    // A page further on: the one before it is this book, not the page this one was opened from (passageLink.ts, cameFrom).
    const { linkHold: _held, cameFrom: origin, ...before } = history.state ?? {};
    const state = { ...before, ...(replace && origin ? { cameFrom: origin } : {}), place, landed: true, readingDetour: { bookId, returnTo, ...(stand ? { stand } : {}) } };
    if (!replace) visited.current = true;
    navigate(`/book/${bookId}/${place.chapterId}`, { state, replace });
    const element = restorePlace(place, visitLead(), true);
    if (element) {
      restored.current = { place, scrollY: window.scrollY };
      if (focus) element.focus({ preventScroll: true });
    }
    return true;
  }, [bookId, book, navigate]);

  /**
   * A passage address arrived over the open book, on a page of history that knows nothing yet: it is made part of the
   * visit at once, before the page moves to the passage, so where the reader was is neither lost nor saved over.
   * `linkHold` tells the opening below to leave the page where it is: the reader has not asked to be moved.
   */
  const holdForLink = useCallback(() => {
    const visiting = visit.current !== null;
    const here = placeAtEyeLine();
    const returnTo = visit.current?.returnTo ?? stood.current ?? here;
    if (!returnTo) return null;
    const held = (place: Place, detoured: boolean) => ({ place, linkHold: true, ...(detoured ? { readingDetour: { bookId, returnTo } } : {}) });
    history.replaceState(held(here ?? returnTo, true), "", location.pathname + location.search);
    visited.current = true;
    /** No passage to show: the reader stays where they are, on their visit if they were on one. */
    const giveUp = () => navigate(location.pathname, { replace: true, state: held(here ?? returnTo, visiting) });
    return { giveUp };
  }, [bookId, navigate]);

  // Back from a passage to a page of this same chapter: nothing reopens it, so the place is restored here, before the
  // passage still on screen can be taken for the reader's page and saved over it.
  const backFromVisit = useCallback(() => {
    const place = placeIn(history.state);
    if (!visited.current || !place || detourIn(history.state, bookId)) return;
    finishReturn(place);
  }, [bookId, finishReturn]);

  const returnToPlace = useCallback(() => {
    const active = detourIn(history.state, bookId);
    if (!active) return;
    setDetourError(null);
    const from = active.from ?? placeAtEyeLine() ?? placeIn(history.state);
    const state = { ...history.state, place: active.returnTo, readingDetour: { ...active, returning: true, ...(from ? { from } : {}) } };
    changingHistory(() => navigate(`/book/${bookId}/${active.returnTo.chapterId}`, { replace: true, state }));
    // Mounting the text draws the page, which then puts the place back by itself (the effect below) and may go on to the
    // very line the reader left from (sourceVisits.ts): doing it here as well would undo that.
    ensureMounted(active.returnTo.chapterId, active.returnTo.blockId);
    if (!detourIn(history.state, bookId)) return;
    if (finishReturn(active.returnTo, active.stand)) return;
    if (start?.id === active.returnTo.chapterId || !book?.chapters.some((chapter) => chapter.id === active.returnTo.chapterId)) {
      setDetourError("Your saved place could not be found. Try going back again, or keep reading here.");
    }
  }, [bookId, book, start, navigate, finishReturn]);

  const cancelReturn = useCallback(() => {
    const active = detourIn(history.state, bookId);
    if (!active?.returning || !active.from) return;
    setDetourError(null);
    const { landed: _landed, ...before } = history.state ?? {};
    const state = { ...before, place: active.from, readingDetour: { bookId, returnTo: active.returnTo, ...(active.stand ? { stand: active.stand } : {}) } };
    changingHistory(() => navigate(`/book/${bookId}/${active.from!.chapterId}`, { replace: true, state }));
  }, [bookId, navigate]);

  const stayHere = useCallback(() => {
    if (!detourIn(history.state, bookId)) return;
    const spot = spotAtEyeLine();
    const chapterId = spot?.chapter.dataset.chapter;
    let place = placeOf(spot);
    if (!place && spot && chapterId) {
      const lastId = spot.chapter.dataset.lastBlock;
      const last = (lastId ? ensureMounted(chapterId, lastId) : null) ?? spot.blocks[spot.blocks.length - 1];
      if (last?.dataset.block) place = { chapterId, blockId: last.dataset.block, offset: last.textContent?.length ?? 0 };
    }
    if (!place) {
      setDetourError("This chapter has not loaded yet. Try again in a moment, or go back.");
      return;
    }
    const { readingDetour: _detour, landed: _landed, ...state } = history.state ?? {};
    changingHistory(() => history.replaceState({ ...state, placeText: textVersion ?? "", place }, ""));
    restored.current = null;
    saved.current = place;
    setDetourError(null);
    savePlace(bookId, place, false, textVersion);
  }, [bookId, textVersion]);

  // A layout effect: a measurement already waiting on a timer must see a chapter the reader just jumped to.
  useLayoutEffect(() => {
    inUrl.current = chapterId;
  }, [chapterId]);

  // The opening position below is the reader's place. Left to itself, the browser would scroll whatever chapter is
  // still on the page to the old offset on Back, before the chapter for that page of history has opened.
  useEffect(() => {
    history.scrollRestoration = "manual";
    return () => {
      history.scrollRestoration = "auto";
    };
  }, []);

  // Open where the reader left off if that is in the chapter the book starts at; otherwise at the top. Back or
  // Forward to a page of history returns to the place kept with it, not to where the reader went after it.
  // Once per start: chapters added above and below leave `start` as it is.
  useEffect(() => {
    if (detour?.returning) {
      if (finishReturn(detour.returnTo, detour.stand)) { opened.current = start ?? null; return; }
      if (start?.id === detour.returnTo.chapterId || (book && !book.chapters.some((chapter) => chapter.id === detour.returnTo.chapterId))) {
        setDetourError("Your saved place could not be found. Try going back again, or keep reading here.");
      }
      return;
    }
    if (!book || !start || (opened.current === start && (!detour || history.state?.linkHold))) return;
    const reopening = opened.current === start;
    opened.current = start;
    // A place still waited for in the last chapter is no longer where the reader is going.
    awaiting.current = false;
    window.clearTimeout(retryWait.current);
    // Another chapter: the place put back in the last one no longer says where the reader is.
    if (restored.current && restored.current.place.chapterId !== start.id) restored.current = null;
    // A page of history from before the book's text was read again: its place is in the old text.
    const kept = [undefined, textVersion ?? ""].includes(history.state?.placeText) ? placeIn(history.state) : null;
    // A visit to another chapter that is on the page already: nothing opens, and `start` is still the chapter opened
    // before. Its own place would take the reader away from the passage again.
    if (reopening && kept && kept.chapterId !== start.id) {
      restorePlace(kept, landedIn(history.state) ? visitLead() : 0, true);
      return;
    }
    // The place kept on this device when the server never got it (the network failed as the reader left) is newer than
    // the server's: the book opens there, and the server is sent it again.
    const resume = resumeAt(bookId, book.progress ?? null, book.textVersion);
    if (resume?.fromDevice && resume.unsynced) retryPlace(bookId);
    // Someone else's place in it, sent because another tab signed them in, replaces nothing kept for this reader.
    else if (resume && !ofAnotherReader(book)) forgetPlace(bookId);
    const progress = (kept?.chapterId === start.id ? kept : null) ?? saved.current ?? resume?.place ?? null;
    const place = progress?.chapterId === start.id ? progress : null;
    const landing = landedIn(history.state);
    // Puts the reader on `place`: false while its text is not on the page yet.
    const goTo = (): boolean => {
      if (!place) {
        window.scrollTo({ top: 0 });
        return true;
      }
      ensureMounted(start.id, place.blockId);
      const element = blockElement(place.blockId);
      if (!element) return false;
      // A reader who stayed at the chapter's heading is saved at the very start of its text: that reopens at the heading.
      const atStart = !place.offset && (element.dataset.charsBefore !== undefined
        ? element.dataset.charsBefore === "0"
        : element.closest("[data-chapter]")?.querySelector("[data-block]") === element);
      if (atStart) {
        window.scrollTo({ top: 0 });
        return true;
      }
      element.scrollIntoView({ block: "start" });
      // Then on to the reader's line. The place was read at the eye line, so that is where it goes back: in pages the
      // page's first line, where the paragraph's first line lands; while scrolling the eye line itself, which is not
      // where scroll-padding-top leaves the paragraph (on a phone a line lower), and reading it there would save the
      // line above, one more each time the book is opened. Progress saved before lines were kept opens at the paragraph.
      window.scrollBy(0, lineTop(element, place.offset ?? 0) - (inPages() ? lineTop(element, 0) : eyeLine() + (landing ? visitLead() : 0)));
      // The passage is not at the reader's line, so what is there must not be kept in its stead.
      if (landing) restored.current = { place, scrollY: window.scrollY };
      return true;
    };
    // Details kept on this device may hold an older place than the server does (the reader read on elsewhere), so opening
    // the book there is not a place to save: only one the reader then moves to is.
    const unread = isStoredCopy(book) && !saved.current;
    const settled = () => {
      if (!unread) return;
      saved.current = place ?? placeHere();
      if (saved.current) restored.current = { place: saved.current, scrollY: window.scrollY };
    };
    if (goTo()) return settled();
    // The text is not on the page yet: the chapter's rows say how to mount a block a moment after the page opens, and a
    // block far into a long chapter is only there once its chunk is. Ask again for a second or so. Until it is found
    // nothing is saved: the reader is at the top, not where they left, and saving that would replace the place with the
    // start of the book (it did, and the server's place with it).
    awaiting.current = true;
    acted.current = false;
    window.scrollTo({ top: 0 });
    let tries = 0;
    const again = () => {
      retryWait.current = undefined;
      if (!awaiting.current) return;
      if (goTo() || ++tries >= WAIT_TRIES) {
        awaiting.current = false;
        settled();
        return;
      }
      retryWait.current = window.setTimeout(again, WAIT_MS);
    };
    retryWait.current = window.setTimeout(again, WAIT_MS);
  }, [book, start, detourKey, finishReturn]);

  useEffect(() => {
    if (!book || !start) {
      const opening = book ? openingPosition(book, inUrl.current, !saved.current) : { chapterId: null, percent: 0, minutesLeft: null, completed: false };
      setPosition((prev) => (same(prev, opening) ? prev : opening));
      return;
    }
    let measuring: number | undefined;
    // The place at the last measurement: once the page is leaving, its text is gone and the eye line cannot be read.
    let latest: Place | null = null;
    // Scroll events so far, and the count at which `latest` was last measured exactly: a tick that runs after that, with
    // no scrolling since, must not replace the exact place with an estimate.
    let scrolled = 0;
    let exactAt = -1;
    // A cleanup from the source visit must remain quiet even when Return/Stay Here has just cleared its marker.
    const visiting = detourIn(history.state, bookId) !== null;
    // Back from a visit to a page in another chapter: until that chapter opens, the passage is still what is on screen,
    // and must neither be saved as the reader's page nor kept over the one they are going back to.
    const lingering = !visiting && visitedIn.current === start && inUrl.current !== null && !document.querySelector(`[data-chapter="${CSS.escape(inUrl.current)}"]`);
    if (!lingering) visitedIn.current = visiting ? start : null;
    const protectedPlace = () => restored.current?.scrollY === window.scrollY ? restored.current.place : null;

    // While the page moves, the offset is estimated from the share of the paragraph above the eye line: the percentage is
    // a whole number and cannot show the difference, and the search this replaces measures a range of characters per
    // step, a forced layout each. The exact line is found once the reader stops (`settling`), at the first measure, on a
    // resize, and in pages, where a turn is a stop.
    const measure = (exact = false) => {
      const spot = spotAtEyeLine();
      const id = spot?.chapter.dataset.chapter;
      if (!spot || !id) return;
      const precise = exact || inPages();
      const offset = !spot.block ? 0 : precise ? offsetAtLine(spot.block, eyeLine()) : offsetNearLine(spot.block, eyeLine());
      const fraction = fractionRead(spot, offset);
      if (precise) exactAt = scrolled;
      const completed = atBookEnd();
      if (precise || exactAt !== scrolled) latest = (completed ? endOfText() : null) ?? placeOf(spot, offset);
      const next: Position = {
        chapterId: id,
        percent: completed ? 100 : bookPercent(book.chapters, id, fraction),
        minutesLeft: completed ? 0 : chapterMinutesLeft(book.chapters, id, fraction),
        completed,
      };
      // Unchanged rounded values keep the same state object, so scrolling does not re-render the book.
      setPosition((prev) => (same(prev, next) ? prev : next));
      // A URL chapter that is not on the page is still being opened: leave the URL to it.
      const current = inUrl.current;
      if (current && id !== current && document.querySelector(`[data-chapter="${CSS.escape(current)}"]`)) {
        changingHistory(() => navigate(`/book/${bookId}/${id}`, { replace: true, state: history.state }));
      }
    };

    // Soon after the reader stops, well before they could open the chapter list and jump elsewhere.
    const keep = () => {
      if (awaiting.current || lingering || detourIn(history.state, bookId)?.returning) return;
      const unmoved = protectedPlace();
      const place = unmoved ?? placeHere();
      if (place && !detourIn(history.state, bookId)) stood.current = place;
      if (!place) return;
      const { landed, ...state } = history.state ?? {};
      changingHistory(() => history.replaceState({ ...state, placeText: textVersion ?? "", place, ...(landed && unmoved ? { landed } : {}) }, ""));
    };

    const save = (leaving = false, urgent = leaving) => {
      if (awaiting.current || visiting || lingering || detourIn(history.state, bookId)) return;
      // A page that is going away is read from the last measurement; one that is only hidden still has its text.
      const place = protectedPlace() ?? (leaving ? latest : (placeHere() ?? latest));
      // The same place as the last one: sent already, or the server had it (a return from a source visit).
      if (!place || (saved.current?.blockId === place.blockId && saved.current.offset === place.offset)) return;
      saved.current = place;
      // Kept on this device first, then sent, and sent again until the server has it (placeStore.ts): a save that
      // fails is not dropped (it used to be, and the same place was then never sent again), or the book opens at an
      // older place. Reading is never interrupted by it.
      savePlace(bookId, place, urgent, textVersion);
    };

    const keeping = whenStill(300, keep);
    const saving = whenStill(1200, () => save());
    // The exact line, once the page has stood as still as a tick waits.
    const settling = whenStill(tierParams().measureDebounceMs, () => measure(true));

    const onScroll = () => {
      // The reader moved before the place they left was found: they are not waited for, and where they are now counts.
      if (awaiting.current && acted.current) {
        awaiting.current = false;
        window.clearTimeout(retryWait.current);
      }
      if (restored.current && restored.current.scrollY !== window.scrollY) restored.current = null;
      scrolled += 1;
      measuring ??= window.setTimeout(() => {
        measuring = undefined;
        measure();
      }, tierParams().measureDebounceMs);
      keeping.poke();
      saving.poke();
      settling.poke();
    };

    measure(true);
    // Opening a chapter is being there, even for a reader who leaves without scrolling.
    keeping.poke();
    saving.poke();
    // A reader who scrolls and leaves within the delay above must still be found where they stopped. Switching
    // away on a phone is how a tab ends, and it gives no other warning.
    // Coming back to the page, or the network coming back, is when a place the server never got is sent again.
    const hidden = () => (document.visibilityState === "hidden" ? save(false, true) : retryPlace(bookId));
    const online = () => retryPlace(bookId);
    const leave = () => save(false, true);
    let width = window.innerWidth;
    const resized = () => {
      // One column or two for the new width (tongue/sideBySide.ts), drawn before the place is looked for in it.
      drawWidth();
      const wider = window.innerWidth !== width;
      width = window.innerWidth;
      // A book in two columns breaks every line anew as the window's width changes, and goes to one column and back:
      // more than the browser holds still by itself. The place last read stands for the reader until they move.
      if (!restored.current && wider && sideAsked() && latest) restored.current = { place: latest, scrollY: window.scrollY };
      const anchor = restored.current;
      if (anchor && restorePlace(anchor.place, landedIn(history.state) ? visitLead() : 0, false, anchor.stand)) anchor.scrollY = window.scrollY;
      measure(true);
    };
    // Back or Forward to a chapter that is still on the page: nothing opens it again (useChapterFlow), so the page would
    // stay where it is, with that chapter in the address and another in the top bar, until the next scroll. The reader
    // goes to the place kept with that page of history instead. A visit and a passage's link see to themselves.
    const wentBack = () => {
      const state = history.state;
      const [, , bookInUrl, id] = location.pathname.split("/").map(decodeURIComponent);
      if (bookInUrl !== bookId || !id || location.hash || state?.linkHold || detourIn(state, bookId)) return;
      if (!document.querySelector(`[data-chapter="${CSS.escape(id)}"]`)) return;
      const kept = [undefined, textVersion ?? ""].includes(state?.placeText) ? placeIn(state) : null;
      const place = kept?.chapterId === id ? kept : null;
      if (!place && spotAtEyeLine()?.chapter.dataset.chapter === id) return;
      inUrl.current = id;
      if (restorePlace(place ?? { chapterId: id, blockId: BOOK_START, offset: 0 }) && place) restored.current = { place, scrollY: window.scrollY };
      measure(true);
    };
    // Capturing: a key that opens a passage is counted before that opening starts, not as moving away from it.
    const act = () => {
      acted.current = true;
    };
    for (const input of READER_INPUT) window.addEventListener(input, act, { passive: true, capture: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", resized);
    window.addEventListener("popstate", wentBack);
    window.addEventListener("pagehide", leave);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", hidden);
    // Scrolled since the last exact line (within a tick of moving): the reader is read once more, exactly, as they leave.
    unmounting.current = () => {
      const unmoved = protectedPlace();
      if (unmoved) latest = unmoved;
      else if (exactAt !== scrolled) latest = placeHere() ?? latest;
    };
    return () => {
      unmounting.current = null;
      for (const input of READER_INPUT) window.removeEventListener(input, act, { capture: true });
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", resized);
      window.removeEventListener("popstate", wentBack);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", hidden);
      save(true);
      window.clearTimeout(measuring);
      keeping.cancel();
      saving.cancel();
      settling.cancel();
    };
  }, [book, start, bookId, navigate, detourKey]);

  // The first render with the book comes before any effect has measured or named the chapter: it shows the opening too.
  const shown = position.chapterId === null && book ? openingPosition(book, chapterId, true) : position;
  return { ...shown, detour, returning: detour?.returning === true && detourError === null, detourError, visitPlace, placeNow, holdForLink, backFromVisit, returnToPlace, cancelReturn, stayHere };
}
