import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import type { BookHits, FoundPlace } from "../../../shared/search.ts";
import { api } from "../../api.ts";
import { passageHref } from "../passageLink.ts";
import { nearestTo, spotOf, stretchesOf } from "./foundMap.ts";

/** The place in a book closest to where its line was pressed, or the first one when it was not pressed on the line. */
async function placeNear(bookId: string, query: string, at: number | null, signal: AbortSignal): Promise<FoundPlace | null> {
  const [{ places }, book] = await Promise.all([api.searchBook(bookId, query, signal), at === null ? null : api.getBook(bookId)]);
  if (at === null || !book) return places[0] ?? null;
  const line = stretchesOf(book.chapters);
  return places[nearestTo(places.map((place) => spotOf(line, place.chapterId, place.within)), at)] ?? null;
}

export type OpenHit = {
  /** The book on its way to being opened. */
  opening: string | null;
  error: string | null;
  open: (book: BookHits, query: string, at: number | null) => void;
};

/** Opens a book from the shelf's answer at a found place, as a visit, with the search open there for its next places. */
export function useOpenHit(): OpenHit {
  const [, navigate] = useLocation();
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const leaving = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    leaving.current = controller;
    return () => controller.abort();
  }, []);

  const open = useCallback(
    (book: BookHits, query: string, at: number | null) => {
      const { signal } = leaving.current;
      setOpening(book.id);
      setError(null);
      placeNear(book.id, query, at, signal).then(
        (place) => {
          if (signal.aborted) return;
          setOpening(null);
          if (!place) return setError("These words are not in that book any more.");
          navigate(passageHref(book.id, place.chapterId, place.blockId), {
            state: { passageMark: { offset: place.offset, matchLength: place.length }, find: { q: query, all: false } },
          });
        },
        (cause: unknown) => {
          if (signal.aborted) return;
          setOpening(null);
          setError(cause instanceof Error ? cause.message : "That book could not be opened.");
        },
      );
    },
    [navigate],
  );
  return { opening, error, open };
}
