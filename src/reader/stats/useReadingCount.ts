// Counts how long the reader reads while a book is open (counter.ts), and keeps it (days.ts). What the reader does only
// notes the time. Everything that looks at the page waits for a look at the clock every few seconds, so scrolling is
// never held up for it.
import { useEffect, useEffectEvent, useRef } from "react";
import type { BookDetail, Chapter } from "../../../shared/types.ts";
import { readerKey } from "../../library/shelfCache.ts";
import { useSession } from "../../profiles/session.tsx";
import { readableBlocks, textFraction } from "../book.ts";
import { blockElement } from "../mountRegistry.ts";
import type { PacerStore } from "../speed/pacerStore.ts";
import { detourIn, placeIn, type Place } from "../useReadingPosition.ts";
import { createCounter } from "./counter.ts";
import type { Counter } from "./counter.ts";
import { addReading, openReading, sendReading } from "./days.ts";
import { localDay } from "./summary.ts";

const SIGNS = ["scroll", "wheel", "touchmove", "pointerdown", "keydown"] as const;
const LOOK_MS = 5_000;
/** The first look comes sooner, once the book has opened at its place: the words are counted from there. */
const FIRST_LOOK_MS = 2_000;
const KEEP_MS = 60_000;
const SEND_MS = 5 * 60_000;
/** The page is moving for this long after the reader last did something: its size is asked for another time. */
const MOVING_MS = 1_000;
/** How wide a letter is beside the size of the text, and how many letters a word takes with its space, about. */
const LETTER = 0.48;
const WORD_LETTERS = 6;

type Reading = {
  bookId: string;
  book: BookDetail | null;
  /** The chapters on the page. */
  chapters: readonly Chapter[];
  /** The voice is reading aloud. */
  listening: boolean;
  pacer: PacerStore;
};

/** Where a place is, in words from the start of the book; null while its chapter is not on the page. */
function wordAt(place: Place, book: BookDetail, chapters: readonly Chapter[]): number | null {
  const chapter = chapters.find(({ id }) => id === place.chapterId);
  const at = book.chapters.findIndex(({ id }) => id === place.chapterId);
  if (!chapter || at === -1) return null;
  const blocks = readableBlocks(chapter).filter((block) => block.type !== "image");
  const index = blocks.findIndex(({ id }) => id === place.blockId);
  if (index === -1) return null;
  const before = book.chapters.slice(0, at).reduce((sum, { wordCount }) => sum + wordCount, 0);
  return before + textFraction(blocks.map(({ text }) => text.length), index, place.offset) * book.chapters[at]!.wordCount;
}

/** About how many words fit on the screen, set like this paragraph. */
function wordsOnScreen(block: HTMLElement): number {
  const { fontSize, lineHeight } = getComputedStyle(block);
  const size = Number.parseFloat(fontSize);
  const lines = window.innerHeight / (Number.parseFloat(lineHeight) || size * 1.7);
  return (lines * (block.clientWidth / (size * LETTER))) / WORD_LETTERS;
}

export function useReadingCount({ bookId, book, chapters, listening, pacer }: Reading): void {
  const { info } = useSession();
  const reader = readerKey(info);
  const watched = info?.mode === "profiles" && Boolean(info.session?.impersonatedBy);
  const counting = chapters.length > 0 && !watched;
  const counter = useRef<Counter | null>(null);

  // The place useReadingPosition.ts wrote down when the page last stood still.
  const placeNow = useEffectEvent((): Place | null => (detourIn(history.state, bookId) ? null : placeIn(history.state)));
  const wordNow = useEffectEvent((): number | null => {
    const place = placeNow();
    return place && book ? wordAt(place, book, chapters) : null;
  });
  const paced = useEffectEvent((): boolean => pacer.get().playing);
  const voice = useEffectEvent((): boolean => listening);

  useEffect(() => {
    if (!counting) return;
    const inView = (): boolean => document.visibilityState === "visible";
    const count = createCounter(performance.now());
    counter.current = count;
    count.set(performance.now(), { seen: inView(), voice: voice() });
    let actedAt = 0;
    let keptAt = performance.now();
    let sentAt = keptAt;
    let day = localDay();

    const measure = (): void => {
      const block = blockElement(placeNow()?.blockId ?? "");
      if (block) count.room(wordsOnScreen(block));
    };
    const keep = (): void => {
      addReading(reader, count.take(), day);
      keptAt = performance.now();
      day = localDay();
    };
    const look = (): void => {
      const now = performance.now();
      // The pacer and Flash bring the words by themselves, so nothing else has to happen while they run.
      if (paced()) count.acted(now);
      else count.run(now);
      if (inView() && now - actedAt > MOVING_MS) measure();
      count.at(wordNow());
      if (now - keptAt >= KEEP_MS || localDay() !== day) keep();
      if (now - sentAt < SEND_MS) return;
      sentAt = now;
      void sendReading(reader);
    };
    const act = (): void => {
      actedAt = performance.now();
      count.acted(actedAt);
    };
    const leave = (): void => {
      count.run(performance.now());
      count.at(wordNow());
      keep();
      void sendReading(reader, true);
    };
    const turn = (): void => {
      count.set(performance.now(), { seen: inView() });
      if (!inView()) leave();
    };

    void openReading(reader);
    const first = window.setTimeout(look, FIRST_LOOK_MS);
    const looking = window.setInterval(look, LOOK_MS);
    for (const sign of SIGNS) window.addEventListener(sign, act, { passive: true, capture: true });
    document.addEventListener("visibilitychange", turn);
    window.addEventListener("pagehide", leave);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(looking);
      for (const sign of SIGNS) window.removeEventListener(sign, act, { capture: true });
      document.removeEventListener("visibilitychange", turn);
      window.removeEventListener("pagehide", leave);
      count.run(performance.now());
      keep();
      counter.current = null;
      void sendReading(reader);
    };
  }, [counting, reader, bookId]);

  useEffect(() => counter.current?.set(performance.now(), { voice: listening }), [listening]);
}
