import { setImmediate as yieldNow } from "node:timers/promises";
import { Hono } from "hono";
import { eachPlace, foundPlace, MARK_PARTS, matcher, MAX_SHELF_LINES, parseQuery, placesIn, searchableLength } from "../shared/search.ts";
import type { BookPlaces, FoundPlace, Matcher, SearchQuery, ShelfPlaces } from "../shared/search.ts";
import { reviewPending } from "../shared/pdf-review.ts";
import type { ParsedBook } from "../shared/types.ts";
import type { AppEnv } from "./app-env.ts";
import { apiError, bookNotFound, invalidId } from "./http.ts";
import { LibraryClosedError } from "./library.ts";
import type { Library } from "./library.ts";
import { isReadableBookId } from "./shares.ts";

/** How long one part of a shelf's answer may take. The reader sees these books while the next part is looked through. */
const PART_MS = 1_000;
// Books read at once: a store over the network waits less, and no more than this many are held for the scan.
const BATCH = 6;

/** Every place in one book the reader can open; null when it is not one. */
export async function searchBook(library: Library, bookId: string, query: SearchQuery): Promise<BookPlaces | null> {
  // The book being read, so it is kept: the next letter typed finds it in memory.
  const book = await library.book(bookId);
  if (!book) return null;
  const match = matcher(query);
  const found: BookPlaces = { places: [], total: 0 };
  for (const chapter of book.chapters) placesIn(chapter, match, found);
  return found;
}

/** How often a book holds the words, and in which of its `MARK_PARTS` equal parts; with its first `lines` places when any are asked for. */
function countIn(book: ParsedBook, match: Matcher, lines: number): { count: number; marks: number[]; first?: FoundPlace[] } {
  const lengths = book.chapters.map(searchableLength);
  const whole = Math.max(1, lengths.reduce((sum, length) => sum + length, 0));
  const marks = new Set<number>();
  const first: FoundPlace[] = [];
  let count = 0;
  let above = 0;
  for (const [index, chapter] of book.chapters.entries()) {
    // Only the lines that were asked for are shown: every other place is counted and marked about where it is.
    eachPlace(chapter, (text) => match(text, first.length >= lines), (blockId, text, at, before) => {
      count += 1;
      marks.add(Math.min(MARK_PARTS - 1, Math.floor(((above + before) / whole) * MARK_PARTS)));
      if (first.length < lines) first.push(foundPlace(chapter.id, blockId, text, at, before, lengths[index]!));
    });
    above += lengths[index]!;
  }
  return { count, marks: [...marks], ...(lines > 0 ? { first } : {}) };
}

/**
 * One part of a search through the stored text of the books on this reader's shelf, their own and those shared with
 * them: the shelf itself says which those are, so a search sees exactly what the reader can open. No index.
 * It goes through the books by id, from the one after `after`, so a book added or removed between two parts neither
 * hides another nor shows it twice. `lines` adds that many of each book's first places: the Find bar asks for none.
 */
export async function searchShelf(library: Library, query: SearchQuery, after: string | null, signal?: AbortSignal, partMs = PART_MS, lines = 0): Promise<ShelfPlaces> {
  const waiting = (await library.list()).sort((a, b) => (a.id < b.id ? -1 : 1)).filter(({ id }) => after === null || id > after);
  const match = matcher(query);
  const deadline = performance.now() + partMs;
  const part: ShelfPlaces = { books: [], next: null, searched: 0, unread: 0 };
  for (let at = 0; at < waiting.length; at += BATCH) {
    // Nobody is waiting for the answer any more, or this part has taken its time: the first books always count.
    if (at > 0 && (signal?.aborted || performance.now() >= deadline)) {
      part.next = waiting[at - 1]!.id;
      break;
    }
    const batch = waiting.slice(at, at + BATCH);
    const texts = await Promise.all(
      batch.map((summary) =>
        library.book(summary.id, true).catch((error: unknown) => {
          if (error instanceof LibraryClosedError) throw error;
          // One damaged book does not stop the search of the others.
          console.warn(`search could not read ${summary.id}:`, error);
          return null;
        }),
      ),
    );
    for (const [index, book] of texts.entries()) {
      const { id, title, author, hasCover, coverAt, review } = batch[index]!;
      part.searched += 1;
      // A book still being checked after its upload is not open to reading yet.
      if (!book || reviewPending(review)) {
        part.unread += 1;
        continue;
      }
      const found = countIn(book, match, lines);
      if (found.count > 0) part.books.push({ id, title, author, hasCover, ...(coverAt === undefined ? {} : { coverAt }), ...found });
      // Other readers' requests are answered between books.
      await yieldNow();
    }
  }
  return part;
}

export function searchRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "private, no-store");
  });
  routes.get("/books", async (c) => {
    const query = parseQuery(c.req.query("q") ?? "");
    const after = c.req.query("after") ?? null;
    if (!query) return apiError(c, 400, "invalid_query", "Type at least two characters to look for.");
    if (after !== null && !isReadableBookId(after)) return invalidId(c);
    const asked = Number(c.req.query("lines") ?? 0);
    const lines = Number.isInteger(asked) && asked > 0 ? Math.min(asked, MAX_SHELF_LINES) : 0;
    return c.json(await searchShelf(c.var.library, query, after, c.req.raw.signal, PART_MS, lines));
  });
  routes.get("/books/:id", async (c) => {
    const query = parseQuery(c.req.query("q") ?? "");
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    if (!query) return apiError(c, 400, "invalid_query", "Type at least two characters to look for.");
    const found = await searchBook(c.var.library, id, query);
    return found ? c.json(found) : bookNotFound(c);
  });
  return routes;
}
