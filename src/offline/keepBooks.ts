// Keeps whole books on this device, for reading with no connection: every chapter with its pictures, the cover, and the
// translations that are made already. One book, one chapter, one picture at a time, so neither the server nor the reader's
// line is held up. It runs outside the library page, as fixText.ts does, so opening a book stops nothing.
// What is wanted is written down beside the copies (bookStore.ts), after every chapter: a page that was closed, or a
// connection that was lost, costs one chapter at most, and the next page goes on from there. Copies and notes are the
// reader's own, and go with them at sign-out, which ends a run at its next step.
import { reviewPending } from "../../shared/pdf-review.ts";
import type { BookDetail, BookSummary, LangCode } from "../../shared/types.ts";
import { api, ApiFailure, unreachable } from "../api.ts";
import { bookStore } from "./bookStore.ts";
import type { Put } from "./bookStore.ts";

/** How a book stands on this device. */
export type OnDevice = {
  /**
   * "none": not asked for (chapters the reader opened can be here all the same). "queued", "running" and "waiting" (for a
   * connection) go on by themselves. "stopped": some of it is here, and it goes on when the reader says so. "whole": all is.
   */
  state: "none" | "queued" | "running" | "waiting" | "stopped" | "whole";
  /** Its chapters that can be read here now. */
  have: number;
  of: number;
  /** The chapter on its way, counted from 1. */
  at: number;
  /** It was whole before, and its text has changed since. */
  renews: boolean;
};

export type Kept = {
  reader: string;
  books: ReadonlyMap<string, OnDevice>;
  /** The book that this device had no more room for. */
  noRoom: string | null;
};

type End = "whole" | "stopped" | "full" | "gone";

const TRY_AGAIN_MS = 30_000;
/** How many times a book whose text changes under a run is begun again before it is left for another day. */
const ROUNDS = 5;

/** Which text of a book its chapters are of. A text check corrects them without a new `textVersion`. */
const textOf = ({ addedAt, textVersion, review }: BookSummary): string => JSON.stringify([addedAt, textVersion ?? null, review?.state ?? null]);

/** The chapters from the one the reader is in to the end, then the ones before it. */
function fromPlace({ chapters, progress, openingChapterId }: BookDetail): string[] {
  const ids = chapters.map(({ id }) => id);
  const at = Math.max(0, ids.indexOf(progress?.chapterId ?? openingChapterId ?? ""));
  return [...ids.slice(at), ...ids.slice(0, at)];
}

/** The network says it is back, or half a minute has passed, or nobody waits any more. */
const connection = (signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, TRY_AGAIN_MS);
    window.addEventListener("online", done);
    signal.addEventListener("abort", done);
  });

/** Of all the open tabs one works at a time, and the next finds what it brought. A browser without locks lets each work. */
const oneTab = (signal: AbortSignal, work: () => Promise<End>): Promise<End> =>
  "locks" in navigator && navigator.locks ? navigator.locks.request("deepread-keep-books", { signal }, work) : work();

export function createKeeper({
  // Without the service worker there is no app to read the copies in, and so nothing to offer.
  able = () => import.meta.env.PROD && "serviceWorker" in navigator,
  nextTry = connection,
} = {}) {
  let kept: Kept | null = null;
  const watchers = new Set<() => void>();
  let lang: LangCode | null = null;
  let queue: string[] = [];
  let running: { id: string; stop: AbortController; over: Promise<void> } | null = null;
  let working = false;
  let looks = 0;
  /** The books this page could not bring, for a reason of the server's own: it does not ask again at every look. */
  const givenUp = new Set<string>();

  function publish(next: Kept | null): void {
    kept = next;
    for (const watcher of watchers) watcher();
  }

  function show(reader: string, id: string, change: Partial<OnDevice>): void {
    const before = kept?.reader === reader ? kept.books.get(id) : undefined;
    if (!kept || !before) return;
    publish({ ...kept, books: new Map(kept.books).set(id, { ...before, ...change }) });
  }

  /** A chapter counts once its pictures are here too. `translated` turns false where this reader gets no translations. */
  async function bringChapter(reader: string, id: string, chapterId: string, run: { translated: boolean }, signal: AbortSignal): Promise<Put> {
    const { put, value: chapter } = await api.bringChapter(reader, id, chapterId, signal);
    if (put !== "kept") return put;
    for (const src of new Set(chapter?.blocks.flatMap(({ image }) => image?.src ?? []))) {
      const figure = await api.bringFigure(reader, id, src, signal);
      if (figure !== "kept") return figure;
    }
    if (!lang || !run.translated) return "kept";
    try {
      return await api.bringTranslation(reader, id, chapterId, lang, signal);
    } catch (error) {
      if (signal.aborted || unreachable(error)) throw error;
      // Translation is off for this reader, or the server is from before it could be asked: the book is whole without.
      run.translated = false;
      return "kept";
    }
  }

  /** Brings what is missing of a book, and says how it ended. A request that fails rejects. */
  async function bringBook(reader: string, id: string, run: { translated: boolean }, signal: AbortSignal): Promise<End> {
    for (let round = 0; round < ROUNDS; round += 1) {
      let note = await bookStore.note(reader, id);
      if (!note) return "gone";
      if (note.state === "stopped") return "stopped";
      const { put, value: book } = await api.bringBook(reader, id, signal);
      if (put !== "kept" || !book) return put === "full" ? "full" : "gone";
      // Its text is being checked, and will change: the library looks again when that is done.
      if (reviewPending(book.review)) return "stopped";

      const text = textOf(book);
      const names = book.chapters.map((chapter) => chapter.id);
      const here = new Set((await bookStore.onDevice(reader))?.get(id)?.chapters);
      const sameText = note.text === text;
      if (!sameText && note.state === "whole") note = { state: "on", text, done: [], renews: true };
      else note = { ...note, text, done: sameText ? note.done.filter((chapter) => here.has(chapter)) : [] };
      const have = () => names.filter((chapter) => here.has(chapter)).length;
      show(reader, id, { have: have(), of: names.length, renews: note.renews === true });
      // Asked for after the last chapter too: only a book that is still the one begun with is whole.
      if (names.every((chapter) => note!.done.includes(chapter))) {
        return (await bookStore.writeNote(reader, id, { state: "whole", text, done: note.done })) ? "whole" : "gone";
      }
      if (!(await bookStore.writeNote(reader, id, { ...note, state: "on" }))) return (await bookStore.note(reader, id)) ? "full" : "gone";

      for (const chapterId of fromPlace(book)) {
        if (note.done.includes(chapterId)) continue;
        show(reader, id, { state: "running", at: note.done.length + 1 });
        const brought = await bringChapter(reader, id, chapterId, run, signal);
        if (brought !== "kept") return brought === "full" ? "full" : "gone";
        here.add(chapterId);
        // Another tab may have stopped it meanwhile, or let go of the book.
        const now = await bookStore.note(reader, id);
        if (now?.state !== "on") return now ? "stopped" : "gone";
        note = { ...note, done: [...note.done, chapterId] };
        if (!(await bookStore.writeNote(reader, id, note))) return (await bookStore.note(reader, id)) ? "full" : "gone";
        show(reader, id, { have: have() });
      }
    }
    return "stopped";
  }

  /** `bringBook` through lost connections, until there is an end to tell; null when the reader ended it. */
  async function untilEnd(reader: string, id: string, signal: AbortSignal): Promise<End | null> {
    const run = { translated: true };
    let refused = 0;
    for (;;) {
      try {
        // Not held while it waits for a connection: another tab may hear of one first.
        const end = await oneTab(signal, () => bringBook(reader, id, run, signal));
        return signal.aborted ? null : end;
      } catch (error) {
        if (signal.aborted) return null;
        if (unreachable(error)) {
          show(reader, id, { state: "waiting" });
          await nextTry(signal);
          if (signal.aborted) return null;
          continue;
        }
        const code = error instanceof ApiFailure ? error.code : "";
        if (code === "book_not_found") {
          await bookStore.forgetBook(reader, id);
          return "gone";
        }
        // Read again since its chapters were listed: they have other names now.
        if (code === "chapter_not_found" && (refused += 1) < ROUNDS) continue;
        // Anything else is not this page's to put right. The note still says it is wanted, so the next page tries.
        givenUp.add(id);
        return "stopped";
      }
    }
  }

  async function haltAll(reader: string, ids: string[]): Promise<void> {
    for (const id of ids) {
      const note = await bookStore.note(reader, id);
      if (note) await bookStore.writeNote(reader, id, { ...note, state: "stopped" });
      show(reader, id, { state: "stopped" });
    }
  }

  async function finish(reader: string, id: string, end: End | null): Promise<void> {
    if (kept?.reader !== reader || !end) return;
    if (end === "gone") return show(reader, id, { state: "none", have: 0 });
    if (end !== "full") return show(reader, id, { state: end, renews: end === "stopped" && kept.books.get(id)?.renews === true });
    // No room for this one is no room for the ones behind it.
    const all = queue;
    queue = [];
    publish({ ...kept, noRoom: id });
    await haltAll(reader, all);
  }

  async function work(reader: string): Promise<void> {
    if (working) return;
    working = true;
    try {
      while (kept?.reader === reader && queue[0] !== undefined) {
        const id = queue[0];
        const stop = new AbortController();
        let over = () => {};
        running = { id, stop, over: new Promise((resolve) => (over = resolve)) };
        try {
          await finish(reader, id, await untilEnd(reader, id, stop.signal));
        } finally {
          // Unless someone else reads by now, and the queue is theirs.
          if (kept?.reader === reader) queue = queue.filter((other) => other !== id);
          running = null;
          over();
        }
      }
    } finally {
      working = false;
    }
    // Someone else reads now, and had a book to bring while this one was let go of.
    if (kept && queue.length > 0) void work(kept.reader);
  }

  /** Ends the work on a book, and resolves once nothing more of it is written. */
  async function halt(id: string): Promise<void> {
    queue = queue.filter((other) => other !== id);
    if (running?.id !== id) return;
    running.stop.abort();
    await running.over;
  }

  /** Takes the book off this device. It stays on the shelf. */
  async function remove(reader: string, id: string): Promise<void> {
    await halt(id);
    await bookStore.letGo(reader, id);
    if (kept?.reader === reader && kept.noRoom === id) publish({ ...kept, noRoom: null });
    show(reader, id, { state: "none", have: 0, renews: false });
  }

  return {
    read: (reader: string): Kept | null => (kept?.reader === reader ? kept : null),
    watch(watcher: () => void): () => void {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },

    /**
     * The library shows these books: what is here of each, and the ones that are wanted and not here whole, or of a text
     * that has changed since, are brought. `language`: the one their translations are kept in.
     */
    async look(reader: string, books: BookSummary[], language: LangCode): Promise<void> {
      lang = language;
      if (!able()) return;
      const turn = (looks += 1);
      const here = await bookStore.onDevice(reader);
      if (turn !== looks) return;
      if (kept?.reader !== reader) {
        queue = [];
        givenUp.clear();
        running?.stop.abort();
      }
      // Storage that does not work, or is not this reader's: there is nothing to say, and nothing to offer.
      if (!here) {
        if (kept) publish(null);
        return;
      }
      const before = kept?.reader === reader ? kept : null;
      const next = new Map<string, OnDevice>();
      for (const book of books) {
        const { note = null, chapters = [] } = here.get(book.id) ?? {};
        const shown = before?.books.get(book.id);
        if (shown && queue.includes(book.id)) {
          next.set(book.id, shown);
          continue;
        }
        const renews = note?.state === "whole" && note.text !== textOf(book);
        const goes = note !== null && !reviewPending(book.review) && !givenUp.has(book.id) && (note.state === "on" || renews);
        if (goes) queue.push(book.id);
        const now: OnDevice = { state: goes ? "queued" : note?.state === "on" ? "stopped" : (note?.state ?? "none"), have: chapters.length, of: book.chapterCount, at: 0, renews: renews || note?.renews === true };
        // The same object while nothing changed, so its row is not drawn again.
        next.set(book.id, shown && JSON.stringify(shown) === JSON.stringify(now) ? shown : now);
      }
      publish({ reader, books: next, noRoom: before?.noRoom ?? null });
      if (queue.length > 0) void work(reader);
    },

    /** The reader wants this book on this device, or the rest of it. */
    async keep(reader: string, book: BookSummary): Promise<void> {
      // Asked in the tap itself: some browsers put it to the reader. Refused, the copies are kept all the same.
      void navigator.storage?.persist?.().catch(() => {});
      if (kept?.reader !== reader) return;
      publish({ ...kept, noRoom: null });
      givenUp.delete(book.id);
      const note = await bookStore.note(reader, book.id);
      const written = await bookStore.writeNote(reader, book.id, note ? { ...note, state: "on" } : { state: "on", text: textOf(book), done: [] });
      if (kept?.reader !== reader) return;
      if (!written) return publish({ ...kept, noRoom: book.id });
      if (!queue.includes(book.id)) queue.push(book.id);
      show(reader, book.id, { state: "queued" });
      void work(reader);
    },

    /** What came stays, and it does not go on by itself. */
    async stop(reader: string, id: string): Promise<void> {
      await halt(id);
      if (kept?.reader === reader && kept.books.get(id)?.have === 0) return remove(reader, id);
      await haltAll(reader, [id]);
    },

    remove,

    closeNoRoom(): void {
      if (kept) publish({ ...kept, noRoom: null });
    },
  };
}

export const keeper = createKeeper();
