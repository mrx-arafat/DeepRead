import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { parseQuery, withinChapter, type BookHits, type FoundPlace, type SearchQuery } from "../../../shared/search.ts";
import type { BookDetail, Chapter } from "../../../shared/types.ts";
import { api, unreachable } from "../../api.ts";
import { overlayOpen } from "../../overlayOpen.ts";
import { cachedChapter, loadChapter } from "../chapterCache.ts";
import { blockElement } from "../mountRegistry.ts";
import type { NotebookSource } from "../notebookSource.ts";
import { searchOffline } from "../offlineSearch.ts";
import { detourIn, type Place, type ReadingPosition } from "../useReadingPosition.ts";
import { findIn, keepFind } from "./findState.ts";
import { firstFrom, nearestTo, spotOf, stretchesOf, type Stretch } from "./foundMap.ts";
import { useFoundWords } from "./useFoundWords.ts";
import { useOpenHit } from "./useOpenHit.ts";
import { useShelfSearch, type ShelfSearch } from "./useShelfSearch.ts";

/** How long typing rests before it is searched for. */
const REST_MS = 220;

/** Where to go once the answer is in: on, back, or to the place nearest a spot on the book's line. */
type Wanted = 1 | -1 | { at: number };

type Answer = { query: string; places: FoundPlace[]; total: number; chapters?: { searched: number; total: number } };

export type Find = {
  open: boolean;
  field: RefObject<HTMLInputElement | null>;
  query: string;
  type: (query: string) => void;
  /** The field takes the focus: a phone's keyboard is about to come up. */
  focused: () => void;
  all: boolean;
  lookIn: (all: boolean) => void;
  /** The last answer for this book. It stays, out of date, until the next one is in. */
  answer: Answer | null;
  searching: boolean;
  error: string | null;
  retry: () => void;
  /** Which of the answer's places the reader is visiting; -1 for none of them. */
  current: number;
  stretches: Stretch[];
  spots: number[];
  /** Where on the line the reader's own page is. */
  home: number | null;
  shelf: ShelfSearch;
  /** The book being opened from the shelf. */
  opening: string | null;
  show: () => void;
  close: () => void;
  escape: () => void;
  step: (way: 1 | -1) => void;
  go: (index: number) => void;
  pick: (book: BookHits, at: number | null) => void;
  readHere: () => void;
};

type Options = {
  book: BookDetail | null;
  chapters: readonly Chapter[];
  position: ReadingPosition;
  /** The passage being visited, and how to name another. */
  mark: NotebookSource | null;
  onMark: (mark: NotebookSource) => void;
  /** Focus was in the search as it closed: somewhere has to take it. */
  onClosed: () => void;
};

const touching = () => window.matchMedia("(pointer: coarse)").matches;

/** Finding words in the book being read, and in all of the reader's books, without losing the page they are on. */
export function useFind({ book, chapters, position, mark, onMark, onClosed }: Options): Find {
  const [kept] = useState(() => findIn(history.state));
  const [open, setOpen] = useState(kept !== null);
  const [query, setQuery] = useState(kept?.q ?? "");
  // What is searched for: the query once typing rests.
  const [asked, setAsked] = useState(query);
  const [all, setAll] = useState(kept?.all ?? false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [home, setHome] = useState<number | null>(null);
  const opener = useOpenHit();
  const field = useRef<HTMLInputElement>(null);
  // Asked for before the answer was in.
  const waiting = useRef<Wanted | null>(null);
  // The reader's page as the field was focused: a phone's keyboard may move the text after that.
  const pageBeforeKeyboard = useRef<Place | null>(null);

  const bookId = book?.id;
  const { detour, visitPlace, placeNow, returnToPlace, stayHere } = position;
  const visiting = detour !== null;
  const parsed: SearchQuery | null = useMemo(() => parseQuery(asked), [asked]);

  useEffect(() => {
    const rest = window.setTimeout(() => setAsked(query), REST_MS);
    return () => window.clearTimeout(rest);
  }, [query]);

  // The place visited: named by the reader's step, or, after a reload, by what was kept until the answer is in.
  const [before, setBefore] = useState(kept?.at ?? null);
  const at = visiting ? (mark ?? before) : null;
  const atBlock = at?.blockId;
  const atOffset = at?.offset;
  useEffect(() => {
    if (!bookId) return;
    const place = atBlock === undefined || atOffset === undefined ? {} : { at: { blockId: atBlock, offset: atOffset } };
    keepFind(open ? { q: asked, all, ...place } : null);
  }, [bookId, open, asked, all, atBlock, atOffset]);

  useEffect(() => {
    setError(null);
    if (!open || !book) return;
    if (!parsed) return setAnswer(null);
    if (all) return;
    const controller = new AbortController();
    api
      .searchBook(book.id, asked, controller.signal)
      .catch((cause: unknown) => {
        // With no server to ask, the book can still be searched here, in the chapters this device has.
        if (controller.signal.aborted || !unreachable(cause)) throw cause;
        return searchOffline(book, parsed, (id) => cachedChapter(book.id, id), (id) => loadChapter(book.id, id, controller.signal));
      })
      .then(
        (found) => !controller.signal.aborted && setAnswer({ query: asked, ...found }),
        (cause: unknown) => !controller.signal.aborted && setError(cause instanceof Error ? cause.message : "The search could not finish."),
      );
    return () => controller.abort();
  }, [open, all, book, asked, parsed, attempt]);

  const shelf = useShelfSearch(asked, open && all);
  useFoundWords(open ? parsed : null, chapters);

  const stretches = useMemo(() => stretchesOf(book?.chapters ?? []), [book]);
  const spots = useMemo(() => (answer?.places ?? []).map((place) => spotOf(stretches, place.chapterId, place.within)), [answer, stretches]);
  const fresh = answer?.query === asked && asked === query;
  const current = useMemo(
    () => (visiting && mark && answer ? answer.places.findIndex((place) => place.blockId === mark.blockId && place.offset === mark.offset && place.chapterId === mark.chapterId) : -1),
    [visiting, mark, answer],
  );

  // The reader's own page on the line. It follows them as they read, and stands still during a visit.
  const returnTo = detour?.returnTo;
  const returnKey = returnTo && `${returnTo.chapterId} ${returnTo.blockId} ${returnTo.offset}`;
  useEffect(() => {
    if (!open || !bookId) return;
    const page = placeNow();
    if (!page) return;
    const controller = new AbortController();
    const put = (chapter: Chapter | null) => {
      if (!controller.signal.aborted) setHome(spotOf(stretches, page.chapterId, chapter ? withinChapter(chapter, page.blockId, page.offset) : 0));
    };
    const here = cachedChapter(bookId, page.chapterId);
    if (here) put(here);
    else loadChapter(bookId, page.chapterId, controller.signal).then(put, () => put(null));
    return () => controller.abort();
  }, [open, bookId, stretches, placeNow, returnKey, position.chapterId, position.percent]);

  const go = (index: number) => {
    const place = answer?.places[index];
    if (!place) return;
    const typing = document.activeElement === field.current;
    const target = { chapterId: place.chapterId, blockId: place.blockId, offset: place.offset };
    if (!visitPlace(target, { replace: visiting, focus: false, from: typing && touching() ? pageBeforeKeyboard.current : null })) return;
    onMark({ ...target, matchLength: place.length });
    // The keyboard would cover the passage that was asked for.
    if (typing && touching()) field.current?.blur();
  };

  const move = (wanted: Wanted) => {
    if (!fresh) {
      if (!parseQuery(query)) return;
      waiting.current = wanted;
      setAsked(query);
      return;
    }
    waiting.current = null;
    if (spots.length === 0) return;
    if (typeof wanted === "object") go(nearestTo(spots, wanted.at));
    else go(current < 0 ? firstFrom(spots, home ?? 0, wanted) : (current + wanted + spots.length) % spots.length);
  };
  const moveWaiting = useEffectEvent(() => {
    if (fresh && waiting.current) return move(waiting.current);
    if (!answer || !before) return;
    // Good for one answer: any later visit is named by the step that made it.
    setBefore(null);
    const place = visiting && !mark && answer.places.find(({ blockId, offset }) => blockId === before.blockId && offset === before.offset);
    if (place) onMark({ chapterId: place.chapterId, blockId: place.blockId, offset: place.offset, matchLength: place.length });
  });
  useEffect(() => moveWaiting(), [answer]);

  const show = () => {
    // On the page before this press is over: an iPhone brings its keyboard up only for a focus given during one.
    flushSync(() => setOpen(true));
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  };

  const close = () => {
    const focused = field.current?.closest(".find-bar")?.contains(document.activeElement);
    waiting.current = null;
    setOpen(false);
    if (focused) onClosed();
  };

  const readHere = () => {
    stayHere();
    // Without text at the reader's line there is no page to read on from yet: the visit says so, and goes on.
    if (bookId && detourIn(history.state, bookId)) return;
    setOpen(false);
    if (mark) blockElement(mark.blockId)?.focus({ preventScroll: true });
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey || !book || overlayOpen()) return;
    const held = event.metaKey || event.ctrlKey;
    const key = event.key?.toLowerCase();
    const editing = event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]");
    if ((held && !event.shiftKey && key === "f") || (key === "/" && !held && !editing)) {
      // Asked for again from the field itself, the browser's own search is what is wanted.
      if (document.activeElement === field.current) return;
      event.preventDefault();
      show();
    } else if (open && !all && (key === "f3" || (held && key === "g"))) {
      event.preventDefault();
      move(event.shiftKey ? -1 : 1);
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const pick = (hits: BookHits, at: number | null) => {
    if (hits.id === bookId) {
      if (at !== null) waiting.current = { at };
      return setAll(false);
    }
    opener.open(hits, asked, at);
  };

  return {
    open,
    field,
    query,
    type: (next) => {
      waiting.current = null;
      setQuery(next);
    },
    focused: () => {
      pageBeforeKeyboard.current = placeNow();
    },
    all,
    lookIn: setAll,
    answer,
    searching: open && !all && parsed !== null && !error && answer?.query !== asked,
    error: error ?? opener.error,
    retry: useCallback(() => setAttempt((count) => count + 1), []),
    current,
    stretches,
    spots,
    home,
    shelf,
    opening: opener.opening,
    show,
    close,
    escape: () => (visiting && !position.returning ? returnToPlace() : close()),
    step: move,
    go,
    pick,
    readHere,
  };
}
