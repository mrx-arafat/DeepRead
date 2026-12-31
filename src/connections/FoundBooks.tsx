// The other side of a connection, found by its words: the lines of the reader's own books that hold what they typed, with
// the search "All books" has. A press takes the sentence around the found words. Nothing is saved in that book for it.
import { useCallback, useEffect, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { samePassage } from "../../shared/connections.ts";
import { MAX_SHELF_LINES, parseQuery } from "../../shared/search.ts";
import type { BookHits, FoundPlace } from "../../shared/search.ts";
import type { ConnectedPassage, Connection } from "../../shared/types.ts";
import { api, ApiFailure } from "../api.ts";
import { clothFor } from "../library/bookText.ts";
import { isChapterTitle, passageAt } from "./foundLine.ts";
import { linksOf } from "./spots.ts";

/** As long as the Find bar waits after the last key, before it asks. */
const REST_MS = 220;
/** How many more of a book's lines one press shows. */
const MORE = 20;

/** The rest of one book's lines: asked for, there (and how many are shown), or not to be had. */
type Rest = "asking" | "failed" | { places: FoundPlace[]; shown: number };

export type FoundBooks = {
  /** The words these books were searched for; empty while there are too few to look for. */
  query: string;
  books: BookHits[];
  unread: number;
  searching: boolean;
  /** Why the shelf was not searched, when it was not. */
  failed: "offline" | "error" | null;
  more: Record<string, Rest>;
  retry: () => void;
  showMore: (bookId: string) => void;
};

/** No answer at all is no connection to DeepRead, whether the device is offline or the server is away. */
const whyFailed = (cause: unknown): "offline" | "error" => (cause instanceof ApiFailure && cause.code === "unreachable" ? "offline" : "error");

/**
 * Looks through the reader's shelf for `typed`, part by part, once they have stopped typing: each book that holds the words
 * with its first lines. Books are only ever added below, so no row moves away from under a finger.
 */
export function useFoundBooks(typed: string): FoundBooks {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; books: BookHits[]; unread: number; done: boolean }>({ query: "", books: [], unread: 0, done: true });
  const [failed, setFailed] = useState<FoundBooks["failed"]>(null);
  const [more, setMore] = useState<Record<string, Rest>>({});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const asked = parseQuery(typed) ? typed.trim() : "";
    const timer = setTimeout(() => setQuery(asked), asked ? REST_MS : 0);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    setFailed(null);
    setMore({});
    setFound({ query, books: [], unread: 0, done: query === "" });
    if (!query) return;
    const controller = new AbortController();
    const look = async (): Promise<void> => {
      let after: string | null = null;
      do {
        const part = await api.searchShelf(query, after, controller.signal, MAX_SHELF_LINES);
        if (controller.signal.aborted) return;
        after = part.next;
        const done = after === null;
        setFound((sofar) => ({ query, books: [...sofar.books, ...part.books.sort((a, b) => b.count - a.count)], unread: sofar.unread + part.unread, done }));
      } while (after !== null);
    };
    look().catch((cause: unknown) => {
      if (!controller.signal.aborted) setFailed(whyFailed(cause));
    });
    return () => controller.abort();
  }, [query, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  const showMore = useCallback(
    (bookId: string) => {
      const known = more[bookId];
      if (known === "asking") return;
      if (typeof known === "object") return setMore({ ...more, [bookId]: { ...known, shown: known.shown + MORE } });
      setMore((all) => ({ ...all, [bookId]: "asking" }));
      const asked = query;
      api.searchBook(bookId, asked).then(
        ({ places }) => setMore((all) => (all[bookId] === "asking" ? { ...all, [bookId]: { places, shown: MORE } } : all)),
        () => setMore((all) => (all[bookId] === "asking" ? { ...all, [bookId]: "failed" } : all)),
      );
    },
    [more, query],
  );
  return { query: found.query, books: found.books, unread: found.unread, searching: query !== "" && !failed && (found.query !== query || !found.done), failed, more, retry, showMore };
}

/** Whether `typed` has enough letters for the books to be searched: fewer only narrow the saved passages. */
export const searchable = (typed: string): boolean => parseQuery(typed) !== null;

const keyOf = (bookId: string, place: FoundPlace): string => `${bookId}:${place.chapterId}:${place.blockId}:${place.offset}`;

type Props = {
  found: FoundBooks;
  /** What is in the field now: the books are asked a moment after the last key. */
  typed: string;
  line: ConnectedPassage;
  connections: readonly Connection[];
  /** The one book the list is narrowed to, if any. */
  bookId: string | null;
  onPick: (passage: ConnectedPassage) => void;
  /** What to do when no book has the words, said under that. */
  children?: ReactNode;
};

/** Whether the books were searched for what is typed, and none has it. */
export function noneFound(found: FoundBooks, typed: string, bookId: string | null): boolean {
  return searchable(typed) && !found.searching && !found.failed && found.query === typed.trim() && !found.books.some((book) => bookId === null || book.id === bookId);
}

/** The rows of the found lines, for the list the saved passages are in: a heading, then each book with its lines. */
export function FoundRows({ found, typed, line, connections, bookId, onPick, children }: Props): ReactElement {
  const [taking, setTaking] = useState<string | null>(null);
  const [said, setSaid] = useState<{ key: string; text: string } | null>(null);
  const books = found.books.filter((book) => bookId === null || book.id === bookId);
  const waiting = searchable(typed) && (found.searching || found.query !== typed.trim());

  async function take(book: BookHits, place: FoundPlace): Promise<void> {
    const key = keyOf(book.id, place);
    if (taking) return;
    setTaking(key);
    setSaid(null);
    // From DeepRead, as the place is: a chapter kept in this tab can be of the text from before a Fix.
    const chapter = await api.getChapter(book.id, place.chapterId).catch(() => null);
    setTaking(null);
    if (chapter && isChapterTitle(chapter, place)) return setSaid({ key, text: "That is the chapter's title. Choose a line under it." });
    const passage = chapter && passageAt(book, chapter, place);
    const end = (passage?.offset ?? 0) + (passage?.quote.length ?? 0);
    const own = passage && passage.bookId === line.bookId && passage.blockId === line.blockId && (line.offset ?? 0) < end && (line.offset ?? 0) + line.quote.length > (passage.offset ?? 0);
    if (!passage) setSaid({ key, text: "That line could not be opened." });
    else if (own) setSaid({ key, text: "That is the line you started from." });
    else if (linksOf(connections, line).some((link) => samePassage(link.other, passage))) setSaid({ key, text: "Connected already" });
    else onPick(passage);
  }

  const status = !searchable(typed)
    ? "Type a few words of the other line to find it in your books."
    : found.failed
      ? null
      : waiting
        ? "Looking through your books..."
        : books.length === 0
          ? `${bookId === null ? "None of your books has" : "This book does not have"} these words.`
          : null;
  const missed = found.unread === 0 || waiting || found.failed ? "" : `${found.unread === 1 ? "1 book" : `${found.unread} books`} could not be searched yet.`;

  return (
    <>
      <li className="connect-found-head">
        <h3>In your books</h3>
        {found.failed ? (
          <p className="inline-error" role="alert">
            {found.failed === "offline" ? "Your books cannot be searched without a connection." : "Your books could not be searched."}{" "}
            <button type="button" className="link-button" onClick={found.retry}>
              Try again
            </button>
          </p>
        ) : (
          <p role="status">{[status, missed].filter(Boolean).join(" ")}</p>
        )}
      </li>
      {books.map((book) => {
        const rest = found.more[book.id];
        const places = typeof rest === "object" ? rest.places.slice(0, rest.shown) : (book.first ?? []);
        // The book's own search lists no more than its first thousand.
        const further = typeof rest === "object" ? rest.places.length > rest.shown : book.count > places.length;
        return (
          <li key={book.id} className="connect-found-book">
            <h4>
              <span className="passage-cloth" data-cloth={clothFor(book.title)} aria-hidden />
              <span dir="auto">{book.title}</span>
              <small>{book.count === 1 ? "1 line" : `${book.count} lines`}</small>
            </h4>
            <ul role="list">
              {places.map((place) => {
                const key = keyOf(book.id, place);
                const end = place.matchStart + place.length;
                return (
                  <li key={key}>
                    <button type="button" aria-busy={taking === key || undefined} onClick={() => void take(book, place)}>
                      <span className="connect-quote" dir="auto">
                        {place.excerpt.slice(0, place.matchStart)}
                        <mark>{place.excerpt.slice(place.matchStart, end)}</mark>
                        {place.excerpt.slice(end)}
                      </span>
                      {said?.key === key && (
                        <span className="connect-already" role="status">
                          {said.text}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
              {further && (
                <li>
                  <button type="button" className="connect-more" disabled={rest === "asking"} onClick={() => found.showMore(book.id)}>
                    {rest === "asking" ? "Looking..." : rest === "failed" ? "The rest could not be shown. Try again" : typeof rest === "object" ? "Show more" : "Show more from this book"}
                  </button>
                </li>
              )}
            </ul>
          </li>
        );
      })}
      {children && noneFound(found, typed, bookId) && <li className="connect-none">{children}</li>}
    </>
  );
}
