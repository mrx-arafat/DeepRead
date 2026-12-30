// "Last time you read" in the reminder "Where I left off": when it is asked for, in which language, and what came of it.
import { useEffect, useRef, useState } from "react";
import { REMINDER_AWAY_DAYS, type AskSource, type BookSummary, type ReadingProgress } from "../../shared/types.ts";
import { api, ApiFailure } from "../api.ts";
import { usePrefs, type Prefs } from "../prefs.ts";
import { useSession } from "../profiles/session.tsx";
import { readBookTongue, readingOf } from "../reader/tongue/bookTongue.ts";
import { readerKey } from "./shelfCache.ts";

/** What the reminder needs of a book: the shelf and the open book both have it. */
export type LeftBook = Pick<BookSummary, "id" | "title" | "sourceFormat"> & { progress: ReadingProgress };

const DAY_MS = 86_400_000;
/** Once they are there, the book's own words wait this long at most to know whether a recap goes over them. After that none is shown this time: it would push them down. */
const KNOWN_WAIT_MS = 1000;

/** Whole days since the place was last saved; 0 when that cannot be told. */
export function daysAway(updatedAt: string, now = Date.now()): number {
  const days = Math.floor((now - Date.parse(updatedAt)) / DAY_MS);
  return days > 0 ? days : 0;
}

/** Whether the page is read in the reader's own language, under the English or alone: the recap is then in it too. */
async function readInOwn(bookId: string, reader: string, prefs: Pick<Prefs, "lang" | "translation" | "translationView">): Promise<boolean> {
  const kept = readBookTongue(reader, bookId);
  // Only a page that would be in their language needs to know whether the admin lets it be.
  if (!readingOf(kept, prefs, true).on) return false;
  const translation = await api.translationSettings(bookId).catch(() => null);
  return readingOf(kept, prefs, translation?.enabled !== false).choice !== "book";
}

export type LastTime =
  /** Not known yet whether there will be one. */
  | { status: "unknown" }
  /** The reminder is as it is for a reader with no helper. */
  | { status: "none" }
  | { status: "writing" }
  /** `fresh`: it was written while the reader read the book's words, and waits for them to open it. */
  | { status: "done"; text: string; sources: AskSource[]; fresh?: true }
  /** `again`: asking once more can help. */
  | { status: "failed"; message: string; again: boolean };

const NONE: LastTime = { status: "none" };

/** Why there is no recap, each short enough for the one line it has on the narrowest phone. */
function failed(error: unknown): LastTime {
  const code = error instanceof ApiFailure ? error.code : "";
  if (code === "ai_limit") return { status: "failed", message: "No AI requests left for today", again: false };
  if (code === "ai_unavailable") return { status: "failed", message: "Your AI helper can't answer", again: false };
  return { status: "failed", message: "No recap this time", again: true };
}

/** The places the reader was reminded of since the app was opened: the book need not offer that again when it opens. */
const reminded = new Set<string>();
const placeKey = ({ id, progress }: LeftBook): string => `${id} ${progress.updatedAt}`;
export const wasReminded = (book: LeftBook): boolean => reminded.has(placeKey(book));

type Asking = {
  reader: string;
  prefs: Pick<Prefs, "lang" | "translation" | "translationView">;
  /** The reader pressed "Write it again" or "Try again". */
  again: boolean;
};

/**
 * Asks for the recap, and says how it goes. One that is kept for the place is shown whenever there is one: opening a book
 * saves its place anew, so the days alone would hide it. A new one is written after REMINDER_AWAY_DAYS away, and
 * announced only once the server has said that this reader can have one here.
 */
export async function askLastTime(book: LeftBook, { reader, prefs, again }: Asking, say: (next: LastTime) => void, signal: AbortSignal): Promise<void> {
  const { chapterId, blockId, offset = 0, updatedAt } = book.progress;
  const own = await readInOwn(book.id, reader, prefs);
  if (signal.aborted) return;
  const place = { bookId: book.id, chapterId, lang: prefs.lang, own, at: { blockId, start: offset } };
  if (!again) {
    const kept = await api.reminder({ ...place, keptOnly: true }, signal).catch(() => null);
    if (signal.aborted) return;
    if (kept?.text) return say({ status: "done", text: kept.text, sources: kept.sources });
    if (!kept?.writable || daysAway(updatedAt) < REMINDER_AWAY_DAYS) return say(NONE);
  }
  say({ status: "writing" });
  try {
    const { text, sources } = await api.reminder({ ...place, ...(again && { refresh: true }) }, signal);
    say(text ? { status: "done", text, sources, fresh: true } : failed(null));
  } catch (error) {
    say(failed(error));
  }
}

/**
 * The recap for the reminder that is open now: asked for because the reader opened it. `ready`: the book's own words
 * have come, and wait. The second value has it written again.
 */
export function useLastTime(book: LeftBook, ready: boolean): [LastTime, () => void] {
  const reader = readerKey(useSession().info);
  const prefs = usePrefs();
  const [last, setLast] = useState<LastTime>({ status: "unknown" });
  const [attempt, setAttempt] = useState(0);
  const giveUp = useRef(() => {});
  const { chapterId, blockId, offset } = book.progress;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    reminded.add(placeKey(book));
    const say = (next: LastTime) => {
      if (signal.aborted) return;
      giveUp.current = () => {};
      setLast(next);
    };
    giveUp.current = () => {
      say(NONE);
      controller.abort();
    };
    void askLastTime(book, { reader, prefs, again: attempt > 0 }, say, signal);
    return () => controller.abort();
    // In the language the page had when it was opened: a choice made elsewhere meanwhile must not ask again.
  }, [book.id, chapterId, blockId, offset, attempt]);

  useEffect(() => {
    if (!ready) return;
    const waited = setTimeout(() => giveUp.current(), KNOWN_WAIT_MS);
    return () => clearTimeout(waited);
  }, [ready]);

  return [last, () => setAttempt((n) => n + 1)];
}
