import { useEffect, useRef, useState } from "react";
import type { AskSource } from "../../../shared/types.ts";
import { unreachable } from "../../api.ts";
import { loadChapter } from "../chapterCache.ts";
import { blockElement, subscribeMounts } from "../mountRegistry.ts";
import { notebookSource, PASSAGE_GONE, type NotebookSource, type Passage } from "../notebookSource.ts";
import { clearBottom, inPages, showOnPage } from "../paging.ts";
import { topbarBottom } from "../readerViewport.ts";
import { rangeInBlock } from "../textRanges.ts";
import { detourIn, eyeLine, placeIn, type Place, type ReadingPosition } from "../useReadingPosition.ts";
import { showChapterAsk } from "./ChapterAsk.tsx";

/**
 * A card's slip (the line of the book it shows) or a line of a chapter's summary, as the reader pressed it: how it is
 * found again on the page, and where it stood in the window.
 */
type Slip = { find: string; top: number };

/** How long a card that was taken off the page may take to come back before its slip is given up. */
const CARD_WAIT_MS = 1_500;

/**
 * How far the page scrolls to bring a card's slip from `now` back to `was` (tops in the window). Only for a card that is
 * part of the text: one beside the text moves with the page, which is back where it was, and stands its thread itself.
 */
export function shiftBack(was: number, now: number, inText: boolean): number {
  return inText ? now - was : 0;
}

/** The slip a press in a card, or the line a press in a summary, was in. Only its button opens a line of the book; a mark or a tab only picks one. */
function slipPressed(target: Element): Slip | null {
  const line = target.closest<HTMLElement>("[data-recap-line]");
  const chapterId = line?.closest<HTMLElement>("[data-chapter]")?.dataset.chapter;
  if (line && chapterId) return { find: `[data-chapter="${CSS.escape(chapterId)}"] [data-recap-line="${line.dataset.recapLine}"]`, top: line.getBoundingClientRect().top };
  const slip = target.closest(".ask-slip");
  const noteId = slip?.closest<HTMLElement>("[data-note]")?.dataset.note;
  return slip && noteId ? { find: `[data-note="${CSS.escape(noteId)}"] .ask-slip`, top: slip.getBoundingClientRect().top } : null;
}

/** Puts a card's slip back where the reader pressed it and gives its button the keyboard. False while the card or its slip is not on the page. */
function bringBack(kept: Slip): boolean {
  const slip = document.querySelector<HTMLElement>(kept.find);
  if (!slip) return false;
  const card = slip.closest<HTMLElement>("[data-note]");
  // In pages a page is turned, never moved by a part: the slip's page is the one shown.
  if (inPages()) showOnPage(slip.getBoundingClientRect());
  else {
    const shift = shiftBack(kept.top, slip.getBoundingClientRect().top, !card || card.dataset.inline !== undefined);
    if (shift !== 0) window.scrollBy({ top: shift, behavior: "instant" });
  }
  // In a summary made again its slips are closed: the mark that opens this one is there.
  (slip.querySelector<HTMLElement>("button:not([aria-expanded])") ?? slip.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  return true;
}

/**
 * The end of the text of the chapter at `line` of the window. Past a chapter's text, in its summary or its Ask box, no
 * line of the book is at the reader's eyes, and a visit has no place to come back to: it is given this one, as "Stay
 * here" takes the chapter's last block there (useReadingPosition.ts). Only for a visit the usual way refused.
 */
function endOfTextAt(line: number): Place | null {
  for (const chapter of document.querySelectorAll<HTMLElement>("[data-chapter]")) {
    const box = chapter.getBoundingClientRect();
    const { chapter: chapterId, lastBlock } = chapter.dataset;
    if (box.top <= line && box.bottom > line) return chapterId && lastBlock ? { chapterId, blockId: lastBlock, offset: blockElement(lastBlock)?.textContent?.length ?? 0 } : null;
  }
  return null;
}

/** A line of the book that is wholly on screen now, under the top bar and over the footer: the reader need not be taken to it. */
function onScreen(source: NotebookSource): boolean {
  // In pages the foot of the page is the strip over its last lines, which is not known here: the line is visited as before.
  if (inPages()) return false;
  const box = rangeInBlock(source.blockId, { start: source.offset, end: source.offset + source.matchLength })?.getBoundingClientRect();
  return box !== undefined && box.height > 0 && box.top >= topbarBottom() && box.bottom <= clearBottom();
}

type Options = {
  bookId: string;
  position: Pick<ReadingPosition, "visitPlace" | "placeNow" | "stayHere" | "detour">;
  /** The line of the book the page marks now, and how it is told to mark another, or none. */
  mark: NotebookSource | null;
  onMark: (mark: NotebookSource | null) => void;
  onNotice: (said: string) => void;
};

export type SourceVisits = {
  /** Takes the reader to a kept passage and marks it. False when it is not in the book any more. */
  openPassage: (passage: Passage) => Promise<boolean>;
  /** The same from the contents, where nothing else says why a passage did not open: `gone` is said then. */
  visitPassage: (passage: Passage, gone: string) => void;
  /** The line on a card's slip: marked where it stands when it is on screen, visited when it is not. */
  openSource: (source: AskSource) => void;
  /** "Read from here": the reader stays at the passage, so no card's slip is gone back to. */
  readHere: () => void;
  /** The marked line is marked where it stands, with no visit: the page paints it as it paints a visited one. */
  here: boolean;
};

/**
 * The visits the reader makes to a passage they kept or to the line on a card's slip, and the way back from them.
 * A line that is already on screen is only marked, until the reader presses anything or Escape. "Back" from a line
 * opened in a card returns to the slip that was pressed, not to the line of the book that happened to be at the eye
 * line: the slip is put where it stood and its button takes the keyboard.
 */
export function useSourceVisits({ bookId, position, mark, onMark, onNotice }: Options): SourceVisits {
  const [held, setHeld] = useState<NotebookSource | null>(null);
  const here = mark !== null && mark === held;
  useEffect(() => {
    if (!here) return;
    const clear = () => onMark(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") clear();
    };
    // Capturing: the press that opens another source lets this mark go first, then sets its own.
    document.addEventListener("click", clear, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("click", clear, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [here, onMark]);

  // The slip under the press being handled, measured before anything moves; and the slip the visit under way left from.
  const pressed = useRef<Slip | null>(null);
  const left = useRef<(Slip & { returnTo: Place }) | null>(null);
  useEffect(() => {
    // Capturing, so the slip is known before the card's own handler opens its line. A button does not take the focus
    // when it is pressed in Safari, so the focus cannot say which card it was.
    const press = (event: MouseEvent) => {
      pressed.current = event.target instanceof Element ? slipPressed(event.target) : null;
    };
    document.addEventListener("click", press, true);
    return () => document.removeEventListener("click", press, true);
  }, []);

  // The visit is over. Back where it began, the slip it left from is found again, also in a card that was made again.
  const visiting = position.detour !== null;
  useEffect(() => {
    const slip = left.current;
    if (visiting || !slip) return;
    left.current = null;
    // Somewhere else (the reader chose another chapter, or stayed): nothing is moved.
    const place = placeIn(history.state);
    if (place?.chapterId !== slip.returnTo.chapterId || place.blockId !== slip.returnTo.blockId || bringBack(slip)) return;
    // Its card is not on the page yet: the rows around the reader are still being put back.
    const stop = () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
    const unsubscribe = subscribeMounts(() => {
      if (bringBack(slip)) stop();
    });
    const timer = window.setTimeout(stop, CARD_WAIT_MS);
    return stop;
  }, [visiting]);

  async function open(passage: Passage, slip?: Slip | null): Promise<boolean> {
    const chapter = await loadChapter(bookId, passage.chapterId);
    const source = notebookSource(passage, chapter);
    if (!source) return false;
    // Only for a line opened in a card: the card is beside the line or near it, and the reader sees both.
    if (slip !== undefined && onScreen(source)) {
      setHeld(source);
      onMark(source);
      return true;
    }
    // A question about a chapter as a whole is in the box at the chapter's end, which opens for it. A thought about it is on the pause there.
    if (!passage.quote && passage.mode !== "reflection") showChapterAsk(bookId, passage.chapterId);
    const began = detourIn(history.state, bookId) === null;
    // Past a chapter's text, in its summary or its Ask box, no line is at the reader's eyes: the way back is the end of that text.
    if (!position.visitPlace(source) && !position.visitPlace(source, { from: endOfTextAt(eyeLine()) })) throw new Error("Could not save the current reading place.");
    // A visit made from inside a visit still leads back to where the first one began, so it keeps the first one's slip.
    const returnTo = began ? position.placeNow() : null;
    if (began) left.current = slip && returnTo ? { ...slip, returnTo } : null;
    onMark(source);
    return true;
  }

  const visit = (passage: Passage, gone: string, slip?: Slip | null) =>
    void open(passage, slip).then(
      (opened) => {
        if (!opened) onNotice(gone);
      },
      (error: unknown) => onNotice(unreachable(error) ? (error as Error).message : "That passage could not be opened. Try again."),
    );

  return {
    openPassage: (passage) => open(passage),
    visitPassage: (passage, gone) => visit(passage, gone),
    openSource: (source) => visit(source, PASSAGE_GONE, pressed.current),
    readHere: () => {
      left.current = null;
      position.stayHere();
      // Nothing on the page moves, so it is said. Where no text is loaded yet the visit goes on, and says why itself.
      if (!detourIn(history.state, bookId)) onNotice("You are reading here now.");
    },
    here,
  };
}
