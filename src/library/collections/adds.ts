// Books on their way from a Collections source to the reader's shelf. The server reads one book at a time, so they go one
// after another. Kept outside the window: closing it stops nothing, and the library says how it went.
import { api, ApiFailure } from "../../api.ts";
import type { BookDetail } from "../../../shared/types.ts";
import { shortTitle } from "../bookText.ts";
import { addBook, currentReader } from "../shelfCache.ts";
import { catalogIdOf, GUTENBERG } from "./books.ts";
import type { ShelfBook } from "./books.ts";

export interface Add {
  book: ShelfBook;
  reader: string;
  state: "waiting" | "adding" | "added" | "failed";
  /** Why it could not be added. */
  message: string;
  /** The book on the shelf, once it is there. */
  bookId: string | null;
}

/** Someone else's upload can fill the server's one place for a while; it asks for a minute. */
const BUSY_TRIES = 6;
const BUSY_WAIT_MS = 15_000;

/** A line for each reason: a book alone in it is named, several are counted. */
export function failedLines(failed: readonly Add[]): string[] {
  return [...new Set(failed.map((add) => add.message))].map((reason) => {
    const books = failed.filter((add) => add.message === reason);
    return `${books.length > 1 ? `${books.length} books` : `"${shortTitle(books[0]!.book.title)}"`} could not be added. ${reason}`;
  });
}

let adds: ReadonlyMap<string, Add> = new Map();
let working = false;
const watchers = new Set<() => void>();

export const readAdds = (): ReadonlyMap<string, Add> => adds;
export function watchAdds(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

function file(key: string, add: Add | null): void {
  const next = new Map(adds);
  if (add) next.set(key, add);
  else next.delete(key);
  adds = next;
  for (const watcher of watchers) watcher();
}

const get = ({ book, reader }: Add): Promise<{ book: BookDetail }> =>
  book.source === GUTENBERG ? api.addClassic(book.id, reader) : api.addFromSource(book.source, book.id, reader);

async function getWhenFree(add: Add): Promise<{ book: BookDetail }> {
  for (let tries = 1; ; tries++) {
    try {
      return await get(add);
    } catch (error) {
      if (!(error instanceof ApiFailure && error.code === "busy") || tries === BUSY_TRIES) throw error;
      await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS));
    }
  }
}

async function work(): Promise<void> {
  if (working) return;
  working = true;
  for (;;) {
    const next = [...adds].find(([, add]) => add.state === "waiting");
    if (!next) break;
    const [key, add] = next;
    // The server adds to the shelf of whoever is signed in: not a book the reader before them chose.
    if (currentReader() !== null && currentReader() !== add.reader) {
      file(key, null);
      continue;
    }
    file(key, { ...add, state: "adding" });
    try {
      const { book } = await getWhenFree(add);
      // Said on both: the window finds it by its catalogue number, which only the answer of a newer server carries.
      addBook(add.reader, { ...book, catalogId: book.catalogId ?? catalogIdOf(add.book) });
      file(key, { ...add, state: "added", bookId: book.id });
    } catch (error) {
      const message = error instanceof Error ? error.message : "It could not be added. Try again.";
      file(key, { ...add, state: "failed", message });
      // Another tab signed someone else in, which this one may not have heard of: the rest of this reader's books would be
      // refused the same way, so they are not sent, and each says why.
      if (error instanceof ApiFailure && error.code === "reader_changed") {
        for (const [later, one] of adds) if (one.state === "waiting" && one.reader === add.reader) file(later, { ...one, state: "failed", message });
      }
    }
  }
  working = false;
}

/** Puts a book on the shelf of `reader`, after those already on their way. Asked twice, it is added once. */
export function addToShelf(book: ShelfBook, reader: string): void {
  const had = adds.get(book.key);
  if (had?.reader === reader && (had.state === "waiting" || had.state === "adding")) return;
  file(book.key, { book, reader, state: "waiting", message: "", bookId: null });
  void work();
}

function drop(said: (add: Add) => boolean): void {
  if (![...adds.values()].some(said)) return;
  adds = new Map([...adds].filter(([, add]) => !said(add)));
  for (const watcher of watchers) watcher();
}

/** The window closes on books it has shown arriving: the library need not say so again. */
export const forgetAdded = (): void => drop((add) => add.state === "added");
/** The reader has read how it went. */
export const dismissAdds = (): void => drop((add) => add.state === "added" || add.state === "failed");
