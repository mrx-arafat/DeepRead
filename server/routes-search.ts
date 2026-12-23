import { setImmediate as yieldNow } from "node:timers/promises";
import { Hono } from "hono";
import { matcher, parseQuery, searchChapter } from "../shared/search.ts";
import type { SearchResponse, SearchResult } from "../shared/search.ts";
import type { AppEnv } from "./app-env.ts";
import { apiError, bookNotFound, invalidId } from "./http.ts";
import { LibraryClosedError } from "./library.ts";
import type { Library } from "./library.ts";
import { reviewPending } from "../shared/pdf-review.ts";
import { isReadableBookId } from "./shares.ts";

export const MAX_RESULTS = 100;
/** Across every book, so one long book does not crowd out the rest. */
export const MAX_RESULTS_PER_BOOK = 20;
const TIME_LIMIT_MS = 3_000;
// Books read at once: a store over the network waits less, and no more than this many are held for the scan.
const BATCH = 6;

/**
 * A plain scan of the stored text of the books on this reader's shelf, their own and those shared with them: the shelf
 * itself says which those are, so a search sees exactly what the reader can open. No index.
 */
export async function searchShelf(library: Library, query: string, bookId: string | null, signal?: AbortSignal, timeLimit = TIME_LIMIT_MS): Promise<SearchResponse | null> {
  const parsed = parseQuery(query);
  const books = bookId === null ? await library.list() : [await library.detail(bookId)].filter((book) => book !== null);
  if (bookId !== null && books.length === 0) return null;
  const results: SearchResult[] = [];
  if (!parsed) return { results, stopped: null, searched: 0, books: books.length };
  const match = matcher(parsed);
  const perBook = bookId === null ? MAX_RESULTS_PER_BOOK : MAX_RESULTS;
  const deadline = performance.now() + timeLimit;
  let stopped: SearchResponse["stopped"] = null;
  let searched = 0;
  // Out of time, or nobody is waiting for the answer any more. The first book is searched whatever the clock says.
  const over = () => signal?.aborted || (searched > 0 && performance.now() >= deadline);
  for (let at = 0; at < books.length && stopped !== "time"; at += BATCH) {
    if (results.length >= MAX_RESULTS) {
      stopped = "limit";
      break;
    }
    if (over()) {
      stopped = "time";
      break;
    }
    const batch = books.slice(at, at + BATCH);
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
      const summary = batch[index]!;
      // A book still being checked after its upload is not open to reading yet.
      if (!book || reviewPending(summary.review)) continue;
      if (over()) {
        stopped = "time";
        break;
      }
      searched += 1;
      const found: SearchResult[] = [];
      const limit = Math.min(perBook, MAX_RESULTS - results.length);
      for (const chapter of book.chapters) {
        if (searchChapter(summary, chapter, match, limit, found)) {
          stopped = "limit";
          break;
        }
      }
      results.push(...found);
      // Other readers' requests are answered between books.
      await yieldNow();
    }
  }
  return { results, stopped, searched, books: books.length };
}

export function searchRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.get("/", async (c) => {
    const query = c.req.query("q") ?? "";
    const bookId = c.req.query("book") ?? null;
    if (bookId !== null && !isReadableBookId(bookId)) return invalidId(c);
    if (!parseQuery(query)) return apiError(c, 400, "invalid_query", "Type at least two characters to look for.");
    const found = await searchShelf(c.var.library, query, bookId, c.req.raw.signal);
    c.header("Cache-Control", "private, no-store");
    return found ? c.json(found) : bookNotFound(c);
  });
  return routes;
}
