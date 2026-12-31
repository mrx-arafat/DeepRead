// The books kept on this device for reading with no network. They belong to one reader at a time: each reader's are in a
// cache named after them, a marker says whose they are, and a sign-in, sign-out or switch of profile deletes them all.
// What is stored comes only from answers DeepRead stamped with that same reader (server/sessions.ts), so an answer to
// another cookie (a second tab signed in as someone else) is never filed as this reader's. public/sw.js reads the same
// names for figures and covers.
import type { BookDetail, BookSummary, ReadingProgress, SessionInfo } from "../../shared/types.ts";
import { readerKey } from "../library/shelfCache.ts";

/** Every cache this module makes starts with this; the app shell's (public/sw.js) do not. */
const PREFIX = "deepread-books";
const MARKER_CACHE = PREFIX;
const MARKER = "/offline/session";

/** The response header naming the profile whose library answered ("single" without profiles). */
export const READER_HEADER = "X-DeepRead-Reader";

/** On a kept cover: the `coverAt` of the book it was fetched for, so a replaced one is known without asking. public/sw.js reads it too. */
export const COVER_AT_HEADER = "X-DeepRead-Cover-At";
/** The covers kept for the shelf: 600 pixels wide, some 50 KB each. An opened book keeps its own beside them. */
export const SHELF_COVERS = 200;
export const coverPath = (bookId: string): string => `/api/books/${bookId}/cover`;

/** What is written down, beside the copies, of a book its reader keeps whole on this device (keepBooks.ts). */
export type KeptNote = {
  /** "on": it is being brought, or will be when DeepRead is reached again. "stopped": only the reader has it go on. */
  state: "on" | "stopped" | "whole";
  /** Which text of the book the copies are of. */
  text: string;
  /** The chapters of that text that are here, with their pictures. */
  done: string[];
  /** The book was here whole before, in another text. */
  renews?: true;
};
const NOTES = "/offline/kept/";
const notePath = (bookId: string): string => NOTES + encodeURIComponent(bookId);

/** What became of something meant to be kept: `refused` when the books here are not, or no longer, that reader's. */
export type Put = "kept" | "full" | "refused";

export const readerCacheName = (reader: string): string => `${PREFIX}:${reader}`;

const json = (value: unknown): Response => new Response(JSON.stringify(value), { headers: { "content-type": "application/json" } });

// Answers that came from this device, not from DeepRead: the place in them may be older than the server's.
const stored = new WeakSet<object>();
export const markStoredCopy = (value: object): void => void stored.add(value);
export const isStoredCopy = (value: object): boolean => stored.has(value);

export function createBookStore(storage: () => CacheStorage | undefined = () => globalThis.caches, now: () => number = Date.now) {
  /** Storage may be missing (an http page), blocked or full: the app then works as it did, online only. */
  async function attempt<T>(fallback: T, use: (caches: CacheStorage) => Promise<T>): Promise<T> {
    const caches = storage();
    if (!caches) return fallback;
    try {
      return await use(caches);
    } catch {
      return fallback;
    }
  }

  async function marked(caches: CacheStorage): Promise<SessionInfo | null> {
    // `match` through the storage, not `open`: looking must not create a cache.
    const kept = await caches.match(MARKER, { cacheName: MARKER_CACHE });
    return kept ? ((await kept.json()) as SessionInfo) : null;
  }

  /** The marker goes first, so nothing is readable or storable while the books are being deleted. */
  async function drop(caches: CacheStorage): Promise<void> {
    await caches.delete(MARKER_CACHE);
    for (const name of await caches.keys()) if (name.startsWith(PREFIX)) await caches.delete(name);
  }

  /** Whose books are here. A sign-in that has run out deletes them, the first time anything looks. */
  async function ownerOf(caches: CacheStorage): Promise<string | null> {
    const info = await marked(caches);
    if (info?.mode === "profiles" && !(Date.parse(info.session?.expiresAt ?? "") > now())) {
      await drop(caches);
      return null;
    }
    return info ? readerKey(info) : null;
  }

  /** `reader`'s cache, when the books here are theirs; null for anyone else. */
  async function cacheOf(caches: CacheStorage, reader: string): Promise<Cache | null> {
    return (await ownerOf(caches)) === reader ? caches.open(readerCacheName(reader)) : null;
  }

  async function write(caches: CacheStorage, reader: string, path: string, response: Response): Promise<boolean> {
    const cache = await cacheOf(caches, reader);
    if (!cache) return false;
    await cache.put(path, response);
    // Signed out while it was being written: the write made the cache again, so it goes again.
    if ((await ownerOf(caches)) === reader) return true;
    await caches.delete(readerCacheName(reader));
    return false;
  }

  /** Changes a stored JSON answer in place, when there is one. */
  async function patch<T>(caches: CacheStorage, reader: string, path: string, change: (value: T) => T): Promise<void> {
    const kept = await (await cacheOf(caches, reader))?.match(path);
    if (kept) await write(caches, reader, path, json(change((await kept.json()) as T)));
  }

  async function removeWhere(caches: CacheStorage, reader: string, gone: (path: string) => boolean): Promise<void> {
    const cache = await cacheOf(caches, reader);
    if (!cache) return;
    for (const request of await cache.keys()) if (gone(new URL(request.url).pathname)) await cache.delete(request);
  }

  /** The book's details name another text than the ones kept: the chapters kept beside those are of the old text. */
  async function dropOldText(caches: CacheStorage, reader: string, path: string, details: Response): Promise<void> {
    const kept = /^\/api\/books\/[^/]+$/.test(path) ? await (await cacheOf(caches, reader))?.match(path) : undefined;
    if (!kept) return;
    const [had, has] = (await Promise.all([kept.json(), details.json()])) as [BookDetail, BookDetail];
    if (had.textVersion !== has.textVersion) await removeWhere(caches, reader, (other) => other.startsWith(`${path}/`));
  }

  const bookOf = (path: string): string | undefined => /^\/api\/books\/([^/]+)/.exec(path)?.[1];
  /** The book an entry is of, also when it is the note about it: that one outlives a change of text, but not the book. */
  const bookOrNoteOf = (path: string): string | undefined => bookOf(path) ?? (path.startsWith(NOTES) ? path.slice(NOTES.length) : undefined);

  return {
    /** Deletes every reader's books from this device. */
    wipe: (): Promise<void> => attempt(undefined, drop),

    /**
     * What DeepRead just said about who is signed in. Someone else, or nobody, deletes the books kept here; not when it
     * was said so `late` that the page has gone on with them, and has to ask again.
     */
    remember: (info: SessionInfo, late = false): Promise<void> =>
      attempt(undefined, async (caches) => {
        const signedOut = info.mode === "profiles" && !info.session;
        if (signedOut || ((await ownerOf(caches)) ?? readerKey(info)) !== readerKey(info)) {
          if (late) return;
          await drop(caches);
        }
        if (!signedOut) await (await caches.open(MARKER_CACHE)).put(MARKER, json(info));
      }),

    /** Who was signed in when DeepRead was last reached, for starting with no network; null once their sign-in has run out. */
    session: (): Promise<SessionInfo | null> =>
      attempt(null, async (caches) => ((await ownerOf(caches)) === null ? null : marked(caches))),

    owner: (): Promise<string | null> => attempt(null, ownerOf),

    /**
     * Keeps an answer DeepRead gave at `path`. It is filed under the reader the server says answered, and only when the
     * books here are theirs. `authoritative` answers (the JSON ones, which the browser always checks with the server) that
     * name someone else mean this device now reads as them, so everything kept goes. Resolves with whether it was kept.
     */
    keep: (path: string, response: Response, authoritative: boolean): Promise<boolean> =>
      attempt(false, async (caches) => {
        const reader = response.headers.get(READER_HEADER);
        if (!reader || response.status !== 200) return false;
        const owner = await ownerOf(caches);
        if (owner === reader) {
          await dropOldText(caches, reader, path, response.clone());
          return write(caches, reader, path, response);
        }
        if (owner !== null && authoritative) await drop(caches);
        return false;
      }),

    /**
     * As `keep`, for a book that is brought whole: it says whether there was no room. The answer has to be here in full
     * already (not still on its way), so that a write that fails is this device's doing and not the network's.
     */
    put: async (path: string, response: Response): Promise<Put> => {
      const caches = storage();
      const reader = response.headers.get(READER_HEADER);
      if (!caches || !reader) return "refused";
      try {
        if ((await ownerOf(caches)) !== reader) return "refused";
        await dropOldText(caches, reader, path, response.clone());
        return (await write(caches, reader, path, response)) ? "kept" : "refused";
      } catch {
        return "full";
      }
    },

    /** The stored answer at `path`, only when it is `reader`'s. */
    read: (reader: string, path: string): Promise<Response | undefined> =>
      attempt(undefined, async (caches) => (await cacheOf(caches, reader))?.match(path)),

    forget: (reader: string, path: string): Promise<void> =>
      attempt(undefined, async (caches) => void (await (await cacheOf(caches, reader))?.delete(path))),

    forgetBook: (reader: string, bookId: string): Promise<void> =>
      attempt(undefined, (caches) => removeWhere(caches, reader, (path) => bookOrNoteOf(path) === bookId)),

    /** The reader wants a book off this device. It stays on their shelf, and so its cover stays with the shelf's others. */
    letGo: (reader: string, bookId: string): Promise<void> =>
      attempt(undefined, (caches) => removeWhere(caches, reader, (path) => bookOrNoteOf(path) === bookId && path !== coverPath(bookId))),

    note: (reader: string, bookId: string): Promise<KeptNote | null> =>
      attempt(null, async (caches) => {
        const kept = await (await cacheOf(caches, reader))?.match(notePath(bookId));
        return kept ? ((await kept.json()) as KeptNote) : null;
      }),

    /** Resolves with whether it was written: not when the books here are someone else's by now, or there is no room. */
    writeNote: (reader: string, bookId: string, note: KeptNote): Promise<boolean> =>
      attempt(false, (caches) => write(caches, reader, notePath(bookId), json(note))),

    /**
     * What is here of each book: the note about it, and the chapters that can be read with no network (none without the
     * book's details, which name them). Null when nothing can be kept for `reader` on this device.
     */
    onDevice: (reader: string): Promise<Map<string, { note: KeptNote | null; chapters: string[] }> | null> =>
      attempt(null, async (caches) => {
        const cache = await cacheOf(caches, reader);
        if (!cache) return null;
        const paths = (await cache.keys()).map((request) => new URL(request.url).pathname);
        const detailed = new Set(paths.flatMap((path) => /^\/api\/books\/([^/]+)$/.exec(path)?.[1] ?? []));
        const here = new Map<string, { note: KeptNote | null; chapters: string[] }>();
        const of = (id: string) => {
          const key = decodeURIComponent(id);
          const book = here.get(key) ?? { note: null, chapters: [] };
          here.set(key, book);
          return book;
        };
        for (const path of paths) {
          const [, id, chapter] = /^\/api\/books\/([^/]+)\/chapters\/([^/]+)$/.exec(path) ?? [];
          if (id && chapter && detailed.has(id)) of(id).chapters.push(decodeURIComponent(chapter));
          else if (path.startsWith(NOTES)) of(path.slice(NOTES.length)).note = ((await (await cache.match(path))?.json()) as KeptNote | undefined) ?? null;
        }
        return here;
      }),

    /** The shelf as the server now lists it: books no longer on it (removed, or no longer shared) go. */
    keepOnly: (reader: string, bookIds: string[]): Promise<void> =>
      attempt(undefined, (caches) => removeWhere(caches, reader, (path) => {
        const id = bookOrNoteOf(path);
        return id !== undefined && !bookIds.includes(decodeURIComponent(id));
      })),

    /**
     * The books on the shelf whose covers should be fetched to be kept: those not here yet, first on the shelf first and
     * as many as there is room for, and those replaced since.
     */
    missingCovers: (reader: string, books: BookSummary[]): Promise<BookSummary[]> =>
      attempt([], async (caches) => {
        const cache = await cacheOf(caches, reader);
        if (!cache) return [];
        const covered = books.filter((book) => book.hasCover);
        const kept = await Promise.all(covered.map(async (book) => (await cache.match(coverPath(book.id)))?.headers.get(COVER_AT_HEADER)));
        let room = SHELF_COVERS - kept.filter((at) => at !== undefined).length;
        return covered.filter((book, at) => (kept[at] === undefined ? room-- > 0 : kept[at] !== (book.coverAt ?? "")));
      }),

    /**
     * The shelf's places, copied into the books kept beside it where they are newer: the reader read on elsewhere. A book
     * whose text was read again goes, as its places are not of the chapters kept here.
     */
    freshenPlaces: (reader: string, books: BookSummary[]): Promise<void> =>
      attempt(undefined, async (caches) => {
        const cache = await cacheOf(caches, reader);
        if (!cache) return;
        for (const { id, progress, textVersion } of books) {
          const kept = await cache.match(`/api/books/${id}`);
          if (!kept) continue;
          const book = (await kept.json()) as BookDetail;
          if (book.textVersion !== textVersion) {
            await removeWhere(caches, reader, (path) => bookOf(path) === id);
            continue;
          }
          if (!progress) continue;
          if (book.progress && !(Date.parse(progress.updatedAt) > Date.parse(book.progress.updatedAt))) continue;
          await write(caches, reader, `/api/books/${id}`, json({ ...book, progress }));
        }
      }),

    /** A place the server has taken, so a book reopened offline is not sent back to the older one stored with it. */
    patchProgress: (reader: string, bookId: string, progress: ReadingProgress): Promise<void> =>
      attempt(undefined, async (caches) => {
        await patch<BookDetail>(caches, reader, `/api/books/${bookId}`, (book) => ({ ...book, progress }));
        await patch<BookSummary[]>(caches, reader, "/api/books", (books) => books.map((book) => (book.id === bookId ? { ...book, progress } : book)));
      }),
  };
}

export const bookStore = createBookStore();
