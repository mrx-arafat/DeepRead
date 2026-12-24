// Finding in the book being read when the server cannot be reached: the same matching as the server's (shared/search.ts),
// over the chapters this device can still give.
import { matcher, placesIn, type BookPlaces, type SearchQuery } from "../../shared/search.ts";
import type { BookDetail, Chapter } from "../../shared/types.ts";

/** Places found on this device, in the chapters whose text was at hand, of how many the book has. */
export type OfflinePlaces = BookPlaces & { chapters: { searched: number; total: number } };

export async function searchOffline(
  book: Pick<BookDetail, "id" | "chapters">,
  query: SearchQuery,
  kept: (chapterId: string) => Chapter | undefined,
  load: (chapterId: string) => Promise<Chapter>,
): Promise<OfflinePlaces> {
  const match = matcher(query);
  const found: OfflinePlaces = { places: [], total: 0, chapters: { searched: 0, total: book.chapters.length } };
  // Taken before any is asked for: a chapter that arrives may push a kept one out of the page's cache.
  const atHand = new Map(book.chapters.map(({ id }) => [id, kept(id)]));
  for (const { id } of book.chapters) {
    // Not kept in memory: a copy stored on the device may still answer the request for it.
    const chapter = atHand.get(id) ?? (await load(id).catch(() => null));
    if (!chapter) continue;
    found.chapters.searched += 1;
    placesIn(chapter, match, found);
  }
  return found;
}
