import { useCallback, useEffect, useState } from "react";
import { parseQuery, type BookHits } from "../../../shared/search.ts";
import { api } from "../../api.ts";

type Found = { query: string; books: BookHits[]; searched: number; unread: number; done: boolean };

export type ShelfSearch = Found & { searching: boolean; error: string | null; retry: () => void };

const NOTHING: Found = { query: "", books: [], searched: 0, unread: 0, done: true };

/**
 * Looks through every book on the reader's shelf, part by part, so the books found so far are shown while the rest are
 * read. Within a part the book with the most places comes first; parts are only ever added below, so no row moves away
 * from under the reader's finger.
 */
export function useShelfSearch(query: string, on: boolean): ShelfSearch {
  const [found, setFound] = useState<Found>(NOTHING);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const wanted = on && parseQuery(query) !== null;

  useEffect(() => {
    setError(null);
    if (!wanted) return setFound(NOTHING);
    const controller = new AbortController();
    const look = async () => {
      let after: string | null = null;
      let sofar: Found = { ...NOTHING, query, done: false };
      do {
        const part = await api.searchShelf(query, after, controller.signal);
        if (controller.signal.aborted) return;
        after = part.next;
        sofar = {
          query,
          books: [...sofar.books, ...part.books.sort((a, b) => b.count - a.count)],
          searched: sofar.searched + part.searched,
          unread: sofar.unread + part.unread,
          done: after === null,
        };
        setFound(sofar);
      } while (after !== null);
    };
    look().catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "The search could not finish.");
    });
    return () => controller.abort();
  }, [wanted, query, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  return { ...found, searching: wanted && !error && (found.query !== query || !found.done), error, retry };
}
