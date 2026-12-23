// "Find in this book" when the server cannot be reached: the same matching as the server's (shared/search.ts), over the
// chapters this device can still give.
import { matcher, searchChapter, type SearchQuery, type SearchResult } from "../../shared/search.ts";
import type { BookDetail, Chapter } from "../../shared/types.ts";

const LIMIT = 100;

export type OfflineSearch = {
  results: SearchResult[];
  stopped: "limit" | null;
  /** Chapters whose text was at hand, of how many the book has. */
  chapters: { searched: number; total: number };
};

export async function searchOffline(
  book: Pick<BookDetail, "id" | "title" | "chapters">,
  query: SearchQuery,
  kept: (chapterId: string) => Chapter | undefined,
  load: (chapterId: string) => Promise<Chapter>,
): Promise<OfflineSearch> {
  const match = matcher(query);
  const results: SearchResult[] = [];
  let stopped: OfflineSearch["stopped"] = null;
  let searched = 0;
  // Taken before any is asked for: a chapter that arrives may push a kept one out of the page's cache.
  const atHand = new Map(book.chapters.map(({ id }) => [id, kept(id)]));
  for (const { id } of book.chapters) {
    // Not kept in memory: a copy stored on the device may still answer the request for it.
    const chapter = atHand.get(id) ?? (await load(id).catch(() => null));
    if (!chapter) continue;
    searched += 1;
    if (searchChapter(book, chapter, match, LIMIT, results)) {
      stopped = "limit";
      break;
    }
  }
  return { results, stopped, chapters: { searched, total: book.chapters.length } };
}
