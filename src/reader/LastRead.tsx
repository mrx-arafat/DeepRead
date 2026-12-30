import { X } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactElement } from "react";
import { MIN_REMINDER_WORDS, REMINDER_AWAY_DAYS, type BookDetail, type Chapter } from "../../shared/types.ts";
import { daysAway, wasReminded } from "../library/lastTime.ts";
import { ResumeContext } from "../library/ResumeContext.tsx";
import { isStoredCopy } from "../offline/bookStore.ts";
import type { Passage } from "./notebookSource.ts";
import { resumeAt } from "./placeStore.ts";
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

/** Calls `onMoved` once the reader has gone on half a window from where they were when they first did something. The page moves by itself as it opens. */
function useReadsOn(on: boolean, onMoved: () => void): void {
  const moved = useEffectEvent(onMoved);
  useEffect(() => {
    if (!on) return;
    let from: number | null = null;
    const act = () => {
      from ??= window.scrollY;
    };
    const scroll = () => {
      if (from !== null && Math.abs(window.scrollY - from) > window.innerHeight / 2) moved();
    };
    for (const name of ACTS) window.addEventListener(name, act, { capture: true, passive: true });
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      for (const name of ACTS) window.removeEventListener(name, act, { capture: true });
      window.removeEventListener("scroll", scroll);
    };
  }, [on]);
}

/**
 * One line at the foot of a book opened again after some days: how long it was, and "Remind me", which opens the shelf's
 * reminder over the page. It covers no control, moves no text, and goes when it is closed or the reader reads on.
 */
export function LastRead({ book, start, visiting, quiet, onOpen }: Props): ReactElement | null {
  // Told once, as the book opens: a moment later its place is saved again, and the days are gone.
  const [days, setDays] = useState(() => (visiting ? 0 : daysToSay(book, start)));
  const [open, setOpen] = useState(false);
  useReadsOn(days > 0, () => setDays(0));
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
