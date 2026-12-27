import { useEffect, useMemo, useState } from "react";
import type { SavedBook } from "../../shared/connections.ts";
import { api } from "../api.ts";

export type SavedShelf = {
  books: SavedBook[];
  /** More of the shelf is still being looked through. */
  loading: boolean;
  /** The rest of the shelf could not be read; what is listed is true all the same. */
  failed: boolean;
  retry: () => void;
};

/**
 * What the reader saved in all their books, book after book as DeepRead looks through them. The open book's own (`here`)
 * is there at once, as this page knows it: something highlighted a moment ago may not be stored yet.
 */
export function useSavedPassages(here: SavedBook): SavedShelf {
  const [found, setFound] = useState<SavedBook[]>([]);
  const [state, setState] = useState<"loading" | "done" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const stop = new AbortController();
    async function look(): Promise<void> {
      const books: SavedBook[] = [];
      let after: string | null = null;
      do {
        const part = await api.savedPassages(after, stop.signal);
        if (stop.signal.aborted) return;
        books.push(...part.books);
        after = part.next;
        setFound([...books]);
      } while (after !== null);
      setState("done");
    }
    look().catch(() => {
      if (!stop.signal.aborted) setState("failed");
    });
    return () => stop.abort();
  }, [attempt]);
  return {
    books: useMemo(() => [...(here.passages.length > 0 ? [here] : []), ...found.filter((book) => book.bookId !== here.bookId)], [here, found]),
    loading: state === "loading",
    failed: state === "failed",
    retry: () => {
      setState("loading");
      setAttempt((now) => now + 1);
    },
  };
}
