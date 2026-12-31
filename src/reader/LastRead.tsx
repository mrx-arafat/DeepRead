import { X } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { ReactElement } from "react";
import { MIN_REMINDER_WORDS, REMINDER_AWAY_DAYS, type BookDetail, type Chapter, type LeftPlace } from "../../shared/types.ts";
import { shortTitle } from "../library/bookText.ts";
import { daysAway, wasReminded } from "../library/lastTime.ts";
import { ResumeContext } from "../library/ResumeContext.tsx";
import { isStoredCopy } from "../offline/bookStore.ts";
import type { Passage } from "./notebookSource.ts";
import { onLeftPlace, resumeAt, settleLeft, worthTelling } from "./placeStore.ts";
import { countWords } from "./speed/pace.ts";
import "./lastRead.css";

interface Props {
  book: BookDetail;
  /** The chapter the book opened at. */
  start: Chapter;
  /** The reader came to see a passage, not to read on. */
  visiting: boolean;
  /** Something else has the foot of the window, or the reader is busy with the text. */
  quiet: boolean;
  /** The place a save of this book replaced without the reader knowing of it (useLeftPlace). */
  left: LeftPlace | null;
  /** The chapter being read. */
  here: string | null;
  /** The reader is done with `left`. */
  onSettle: () => void;
  onOpen: (passage: Passage) => void;
}

/**
 * For how many days the reader was away, or 0 when there is nothing to remind them of: they were here lately, little
 * comes before their place, they have finished the book, the shelf has just reminded them, or the book opens somewhere
 * other than the place these days are about.
 */
export function daysToSay(book: BookDetail, start: Chapter): number {
  const { progress } = book;
  if (!progress || progress.chapterId !== start.id || book.readingStatus === "finished" || isStoredCopy(book) || wasReminded({ ...book, progress })) return 0;
  const days = daysAway(progress.updatedAt);
  if (days < REMINDER_AWAY_DAYS || resumeAt(book.id, progress, book.textVersion)?.fromDevice) return 0;
  const at = start.blocks.findIndex((block) => block.id === progress.blockId);
  if (at === -1) return 0;
  const read = [...start.blocks.slice(0, at).map((block) => block.text), start.blocks[at]!.text.slice(0, progress.offset ?? 0)];
  const before = book.chapters.slice(0, book.chapters.findIndex((one) => one.id === start.id)).findLast((one) => (one.kind ?? "body") === "body");
  return countWords(read.join("\n")) + (before?.wordCount ?? 0) >= MIN_REMINDER_WORDS ? days : 0;
}

const ACTS = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** How far a reader goes on before "Last read" goes, in windows: they have found their place. */
const LAST_READ_WINDOWS = 0.5;
/** And before the line of a replaced place goes for good. It is the only way back there, so not at the first look around. */
const LEFT_PLACE_WINDOWS = 2;

/** Calls `onMoved` once the reader has gone on that many windows from where they were when they first did something. The page moves by itself as it opens. */
function useReadsOn(on: boolean, windows: number, onMoved: () => void): void {
  const moved = useEffectEvent(onMoved);
  useEffect(() => {
    if (!on) return;
    let from: number | null = null;
    let last = window.scrollY;
    const act = () => {
      from ??= window.scrollY;
    };
    const scroll = () => {
      const by = window.scrollY - last;
      last = window.scrollY;
      if (from === null) return;
      // All of it in one go is a chapter added above, or a jump: nobody read that.
      if (windows > 1 && Math.abs(by) > windows * window.innerHeight) from += by;
      if (Math.abs(window.scrollY - from) > windows * window.innerHeight) moved();
    };
    for (const name of ACTS) window.addEventListener(name, act, { capture: true, passive: true });
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      for (const name of ACTS) window.removeEventListener(name, act, { capture: true });
      window.removeEventListener("scroll", scroll);
    };
  }, [on, windows]);
}

/**
 * The place that a save of this book replaced and the reader has not been told of: the book came with it, or a save was
 * answered with it. They are done with it once they have been there and gone back or stayed, too; not before, as a page
 * closed in the middle of the visit has saved nothing of it.
 */
export function useLeftPlace(bookId: string, opened: LeftPlace | undefined, visiting: boolean, mark: { chapterId: string; blockId: string } | null): { left: LeftPlace | null; settle: () => void } {
  const [left, setLeft] = useState<LeftPlace | null>(null);
  const hear = useCallback((place: LeftPlace | null) => setLeft(place && worthTelling(bookId, place) ? place : null), [bookId]);
  useEffect(() => hear(opened ?? null), [hear, opened]);
  useEffect(() => onLeftPlace((of, place) => of === bookId && hear(place)), [hear, bookId]);
  const done = useCallback((place: LeftPlace) => {
    settleLeft(bookId, place);
    setLeft(null);
  }, [bookId]);
  const went = useRef<LeftPlace | null>(null);
  useEffect(() => {
    if (visiting && left && mark?.chapterId === left.chapterId && mark.blockId === left.blockId) went.current = left;
    if (visiting || !went.current) return;
    done(went.current);
    went.current = null;
  }, [visiting, left, mark, done]);
  return { left, settle: () => left && done(left) };
}

/**
 * One line at the foot of a book opened again after some days: how long it was, and "Remind me", which opens the shelf's
 * reminder over the page. It covers no control, moves no text, and goes when it is closed or the reader reads on.
 * The same line, before that one, for a place the reader read to that a save from this page replaced, and a way there.
 */
export function LastRead({ book, start, visiting, quiet, left, here, onSettle, onOpen }: Props): ReactElement | null {
  // Told once, as the book opens: a moment later its place is saved again, and the days are gone.
  const [days, setDays] = useState(() => (visiting ? 0 : daysToSay(book, start)));
  const [open, setOpen] = useState(false);
  useReadsOn(days > 0, LAST_READ_WINDOWS, () => setDays(0));
  const telling = left !== null && !visiting && !quiet && !open;
  // From when the line was first on the page: reading on under a card or a player that hides it is not an answer to it.
  const [told, setTold] = useState<string | null>(null);
  useEffect(() => {
    if (!telling) return;
    setTold(left.at);
    setDays(0);
  }, [telling, left]);
  useReadsOn(left !== null && told === left.at && !visiting, LEFT_PLACE_WINDOWS, onSettle);
  if (telling) {
    const { chapterId, blockId, offset, quote, chapterTitle } = left;
    return (
      <section className="toast last-read left-place" aria-label="Where you were">
        <span role="status">You were last {chapterId === here ? "elsewhere in this chapter" : `at ${shortTitle(chapterTitle)}`}</span>
        <button type="button" className="toast-undo" onClick={() => onOpen({ chapterId, blockId, offset, quote })}>Go there</button>
        <button type="button" className="icon-button" aria-label="Close" title="Close" onClick={onSettle}>
          <X size={18} aria-hidden />
        </button>
      </section>
    );
  }
  if (open && book.progress) return <ResumeContext book={{ ...book, progress: book.progress }} onClose={() => setOpen(false)} onOpen={onOpen} />;
  if (days === 0 || quiet || book.progress?.chapterId !== start.id) return null;
  return (
    <section className="toast last-read" aria-label="Since you last read">
      <span>Last read {`${days}\u00a0days\u00a0ago`}</span>
      <button type="button" className="toast-undo" onClick={() => { setDays(0); setOpen(true); }}>Remind me</button>
      <button type="button" className="icon-button" aria-label="Close" title="Close" onClick={() => setDays(0)}>
        <X size={18} aria-hidden />
      </button>
    </section>
  );
}
