// Fix broken text: the server reads a book's own PDF again. One book from its menu, or all the old ones, one after
// another, from the library's notice (FixNotice.tsx). Kept out of the library page's own state, as batchUpload.ts is, so
// opening a book meanwhile stops nothing. A run belongs to the open page: closed, the server finishes the book it is
// reading, the others keep their text, and the notice counts those the next time.
import { PDF_READING } from "../../server/parser/pdf-reading.ts";
import { reviewPending } from "../../shared/pdf-review.ts";
import type { BookDetail, BookSummary } from "../../shared/types.ts";
import { unreadSentence } from "../../shared/unread-pages.ts";
import { api, ApiFailure, ofAnotherReader, unreachable } from "../api.ts";
import { shortTitle } from "./bookText.ts";
import { currentReader, patchBook } from "./shelfCache.ts";

type Named = Pick<BookSummary, "id" | "title">;

export interface FixRun {
  /** The books it reads, in this order. */
  books: readonly Named[];
  /** Which of them is being read; null once the run has ended. */
  at: number | null;
  /** The reader wants no other book read after this one. */
  stopping: boolean;
  /** By id. */
  fixed: readonly string[];
  /** The books that keep the text they had, each with the reason. */
  left: readonly (Named & { why: string })[];
  /** A sentence for each fixed book with pages that could not be read, naming it and them. */
  unread: readonly string[];
  /** The books it did not come to, when it ended before the last. */
  rest: { ids: readonly string[]; why: string } | null;
}

interface Fixes {
  /** The books being read again now, by `bookKey`. */
  reading: ReadonlySet<string>;
  /** Each reader's run; null once they closed what it said, so that this visit does not offer another. */
  runs: ReadonlyMap<string, FixRun | null>;
}

let state: Fixes = { reading: new Set(), runs: new Map() };
const watchers = new Set<() => void>();

export const readFixes = (): Fixes => state;
export function watchFixes(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

function change(next: Partial<Fixes>): void {
  state = { ...state, ...next };
  for (const watcher of watchers) watcher();
}

const setRun = (reader: string, run: FixRun | null): void => change({ runs: new Map(state.runs).set(reader, run) });

function changeRun(reader: string, update: (run: FixRun) => Partial<FixRun>): void {
  const run = state.runs.get(reader);
  if (run) setRun(reader, { ...run, ...update(run) });
}

export const bookKey = (reader: string, id: string): string => `${reader}:${id}`;

/** A book has been read again: the shelf shows it as the next list will, and a run counts it, also one fixed from its menu. */
function shelve(reader: string, { id, progress, pageCount, chapterCount, wordCount, openingChapterId, textVersion }: BookSummary): void {
  patchBook(reader, id, { progress, pageCount, chapterCount, wordCount, openingChapterId, textVersion, review: undefined, oldReading: undefined });
  changeRun(reader, ({ books, fixed, left, rest }) => {
    if (fixed.includes(id) || ![...books, ...left].some((book) => book.id === id)) return {};
    const ids = rest?.ids.filter((other) => other !== id) ?? [];
    return { fixed: [...fixed, id], left: left.filter((book) => book.id !== id), rest: rest && ids.length > 0 ? { ...rest, ids } : null };
  });
}

const reads = new Map<string, Promise<BookDetail>>();

/** Has one book's PDF read again and puts it on the shelf. It can take minutes. Asked for twice at once, it is read once. */
export function fixBook(reader: string, id: string, read = api.readBookAgain): Promise<BookDetail> {
  const key = bookKey(reader, id);
  const under = reads.get(key);
  if (under) return under;
  const tell = () => change({ reading: new Set(reads.keys()) });
  const work = read(id)
    .then((book) => {
      shelve(reader, book);
      return book;
    })
    .catch((error: unknown) => {
      // The server's own words are for a new book, which may have to be added again.
      if (error instanceof ApiFailure && error.code === RESTARTED) throw new ApiFailure(RESTARTED, "DeepRead restarted while it was reading this book. Please try again.", error.status);
      throw error;
    })
    .finally(() => {
      reads.delete(key);
      tell();
    });
  reads.set(key, work);
  tell();
  return work;
}

/** What this reader answered the notice, for the PDF_READING of then: a newer one asks again. */
type Answer = {
  reading: number;
  /** Not now. */
  hidden: boolean;
  /** Books a run was refused for a reason of their own, by id. Asked again, the answer would be the same. */
  refused: string[];
};

const answerKey = (reader: string): string => `deepread.oldPdfs:${reader}`;
// Storage may be blocked or full: the answer then holds for as long as the page lives.
const unstored = new Map<string, Answer>();

function answerOf(reader: string): Answer {
  const none: Answer = { reading: PDF_READING, hidden: false, refused: [] };
  const held = unstored.get(reader);
  if (held) return held;
  try {
    const kept = JSON.parse(localStorage.getItem(answerKey(reader)) ?? "null") as Answer | null;
    return kept?.reading === PDF_READING && Array.isArray(kept.refused) ? kept : none;
  } catch {
    return none;
  }
}

function keepAnswer(reader: string, answer: Partial<Answer>): void {
  const next = { ...answerOf(reader), ...answer };
  try {
    localStorage.setItem(answerKey(reader), JSON.stringify(next));
    unstored.delete(reader);
  } catch {
    unstored.set(reader, next);
  }
}

/** Why a run leaves an old PDF alone from the start: a Fix ends its text check, and what that corrected is lost. */
function lostByFix({ review }: BookSummary): string | null {
  if (reviewPending(review)) return "The text check is not done yet.";
  return review?.fixed ? "A Fix would lose what the text check corrected. You can still choose it from the book's own menu." : null;
}

// A book someone shares with the reader says of itself what it says to its owner, whose book it is to fix.
const oldPdfs = (books: readonly BookSummary[]): BookSummary[] => books.filter((book) => book.oldReading && !book.sharedBy);

/** The books the notice offers to fix. None when there are fewer than two, or the reader has answered. */
export function offeredFixes(reader: string, books: readonly BookSummary[]): BookSummary[] {
  const { hidden, refused } = answerOf(reader);
  if (hidden || state.runs.has(reader)) return [];
  const offered = oldPdfs(books).filter((book) => !lostByFix(book) && !refused.includes(book.id));
  return offered.length < 2 ? [] : offered;
}

/** Hides the notice until DeepRead reads PDFs better still. */
export function notNow(reader: string): void {
  keepAnswer(reader, { hidden: true });
  change({});
}

/** What the run says has been read. */
export const closeFixes = (reader: string): void => setRun(reader, null);

export const stopFixes = (reader: string): void => changeRun(reader, () => ({ stopping: true }));

// How often a book is asked for again while someone else's long book keeps the server busy, or while it is away, as it is
// for less than a minute when a new version starts; and how long between.
const BUSY_TRIES = 20;
const AWAY_TRIES = 8;
const WAIT_MS = 15_000;
const RESTARTED = "upload_unknown";

const codeOf = (error: unknown): string => (error instanceof ApiFailure ? error.code : "");
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Ways = { list: () => Promise<BookSummary[]>; read: (id: string) => Promise<BookDetail>; waitMs: number };
const WAYS: Ways = { list: () => api.listBooks(), read: (id) => api.readBookAgain(id), waitMs: WAIT_MS };

/** The book once it was read again; null when nobody can say more of it than the shelf: it needs that no more, or the answer was lost. */
async function fixWhenFree(reader: string, id: string, { list, read, waitMs }: Ways): Promise<BookDetail | null> {
  let answerLost = false;
  for (let tries = 1; ; tries++) {
    try {
      // The shelf as it is now: the book may have been fixed from its menu or another tab, shared, or removed.
      const shelf = await list();
      if ((currentReader() ?? reader) !== reader || ofAnotherReader(shelf)) throw new ApiFailure("reader_changed", "Someone else is signed in now.", 409);
      const book = shelf.find((each) => each.id === id);
      if (!book?.oldReading) {
        if (book && answerLost) shelve(reader, book);
        return null;
      }
      return await fixBook(reader, id, read);
    } catch (error) {
      const restarted = codeOf(error) === RESTARTED;
      const away = unreachable(error);
      // A restart is sat through once: a book the server fails on would take it down each time.
      const again = codeOf(error) === "busy" || away || (restarted && !answerLost);
      if (!again || tries >= (away ? AWAY_TRIES : BUSY_TRIES)) throw error;
      answerLost ||= away || restarted;
      await pause(waitMs);
      if (state.runs.get(reader)?.stopping) throw error;
    }
  }
}

/** Why no other book can be read after this failure either; null when it is this book's own. */
function endsRun(error: unknown, stopping: boolean): string | null {
  if (["reader_changed", "sign_in_required"].includes(codeOf(error))) return "The sign-in changed";
  const busy = codeOf(error) === "busy";
  if (!busy && !unreachable(error)) return null;
  return stopping ? "You stopped" : busy ? "DeepRead is busy with other books" : "DeepRead is not answering";
}

/** Reads the offered books again, one after another. */
export async function startFixes(reader: string, shelf: readonly BookSummary[], ways = WAYS): Promise<void> {
  const books = offeredFixes(reader, shelf).map(({ id, title }) => ({ id, title }));
  if (books.length === 0) return;
  const left = oldPdfs(shelf).flatMap((book) => {
    const why = lostByFix(book);
    return why ? [{ id: book.id, title: book.title, why }] : [];
  });
  setRun(reader, { books, at: 0, stopping: false, fixed: [], left, unread: [], rest: null });
  const stopping = () => state.runs.get(reader)?.stopping === true;
  let done = 0;
  let why: string | null = null;
  for (const { id, title } of books) {
    if (stopping()) why = "You stopped";
    if (why) break;
    changeRun(reader, () => ({ at: done }));
    try {
      const book = await fixWhenFree(reader, id, ways);
      const unread = book && unreadSentence(book, shortTitle(title));
      if (unread) changeRun(reader, (run) => ({ unread: [...run.unread, unread] }));
    } catch (error) {
      why = endsRun(error, stopping());
      if (why) break;
      changeRun(reader, (run) => ({ left: [...run.left, { id, title, why: error instanceof Error ? error.message : "It could not be read again. Please try again." }] }));
      // The book itself is in the way (409, 422), not the moment.
      if (error instanceof ApiFailure && [409, 422].includes(error.status)) keepAnswer(reader, { refused: [...answerOf(reader).refused, id] });
    }
    done += 1;
  }
  changeRun(reader, () => ({ at: null, rest: why === null ? null : { ids: books.slice(done).map(({ id }) => id), why } }));
}

/** What the row of the book a run is reading says of it. */
export const READING_AGAIN = "Reading the PDF again";

/** The word each book on the shelf wears while the notice is there, by id. */
export function fixTags(run: FixRun | null, offered: readonly Named[]): ReadonlyMap<string, string> {
  const tags = new Map(offered.map(({ id }) => [id, "Added before"]));
  if (!run) return tags;
  const { books, at, fixed, left, rest } = run;
  if (at !== null) for (const [index, { id }] of books.slice(at).entries()) tags.set(id, index === 0 ? READING_AGAIN : "Waiting");
  for (const id of rest?.ids ?? []) tags.set(id, "Added before");
  for (const id of fixed) tags.set(id, "Fixed");
  for (const { id } of left) tags.set(id, "Left as it was");
  return tags;
}
