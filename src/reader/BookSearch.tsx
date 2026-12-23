import { Search, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { MAX_SEARCH_QUERY_LENGTH, parseQuery, type SearchResponse, type SearchResult } from "../../shared/search.ts";
import type { BookDetail } from "../../shared/types.ts";
import { api, NOT_REACHABLE } from "../api.ts";
import { cachedChapter, loadChapter } from "./chapterCache.ts";
import { searchOffline, type OfflineSearch } from "./offlineSearch.ts";

type Props = {
  /** The book being read; absent from the library, where every book is searched. */
  book?: BookDetail;
  initialQuery?: string;
  onClose: () => void;
  onPick: (result: SearchResult) => boolean;
};

type Scope = "book" | "all";

/** Search the text of the books the reader can open, without changing their saved place. */
export function BookSearch({ book, initialQuery = "", onClose, onPick }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const [query, setQuery] = useState(initialQuery);
  const [scope, setScope] = useState<Scope>(book ? "book" : "all");
  const [found, setFound] = useState<SearchResponse | OfflineSearch | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  useEffect(() => {
    const box = dialog.current;
    box?.showModal();
    input.current?.focus();
    return () => {
      controller.current?.abort();
      if (box?.open) box.close();
    };
  }, []);

  function closeOnBackdrop(event: MouseEvent<HTMLDialogElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (event.target === event.currentTarget && outside) dialog.current?.close();
  }

  async function search(term: string, where: Scope) {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setFound(null);
    setError(null);
    setPickError(null);
    setSearching(false);
    const parsed = parseQuery(term);
    if (!parsed) return;
    setSearching(true);
    try {
      const only = where === "book" ? book : undefined;
      const response = await api.search(term, only?.id, next.signal).catch((cause: unknown) => {
        // With no server to ask, one book can still be searched here, in the chapters this device has.
        if (next.signal.aborted || !only || !(cause instanceof Error) || cause.message !== NOT_REACHABLE) throw cause;
        return searchOffline(only, parsed, (id) => cachedChapter(only.id, id), (id) => loadChapter(only.id, id, next.signal));
      });
      if (!next.signal.aborted) setFound(response);
    } catch (cause) {
      if (!next.signal.aborted) setError(cause instanceof Error ? cause.message : "Search could not finish.");
    } finally {
      if (!next.signal.aborted) setSearching(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void search(query, scope);
  }

  function changeQuery(value: string) {
    controller.current?.abort();
    setQuery(value);
    setSearching(false);
    setFound(null);
    setError(null);
    setPickError(null);
  }

  function changeScope(next: Scope) {
    setScope(next);
    // What is on screen answered the other scope: ask again, or clear it.
    if (found || searching || error) void search(query, next);
  }

  function pick(result: SearchResult) {
    setPickError(null);
    if (onPick(result)) dialog.current?.close();
    else setPickError("Could not capture your current place. Close search and try again from the book text.");
  }

  const results = found?.results ?? [];
  const count = results.length;
  const matches = `${count} ${count === 1 ? "match" : "matches"}`;
  const status = searching
    ? "Searching..."
    : error
      ? "Search stopped."
      : !found
        ? ""
        : "chapters" in found
          ? `Offline: ${found.stopped ? `showing the first ${count} matches` : matches} in ${found.chapters.searched} of ${found.chapters.total} chapters on this device.`
          : found.stopped === "limit"
            ? `Showing ${count} matches. There are more: add a word to narrow the search.`
            : found.stopped === "time"
              ? `${matches} in ${found.searched} of ${found.books} books. The search ran out of time.`
              : matches;
  return (
    <dialog ref={dialog} className="book-search" aria-labelledby="book-search-title" onClose={onClose} onClick={closeOnBackdrop}>
      <header className="book-search__head">
        <h2 id="book-search-title">{scope === "book" ? "Find in this book" : "Search all books"}</h2>
        <button type="button" className="icon-button" aria-label="Close search" onClick={() => dialog.current?.close()}><X size={20} aria-hidden /></button>
      </header>
      <form className="book-search__form" onSubmit={submit}>
        <label htmlFor="book-search-query">Search text</label>
        <div className="book-search__input-row">
          <input ref={input} id="book-search-query" type="search" value={query} maxLength={MAX_SEARCH_QUERY_LENGTH} required aria-describedby="book-search-help" onChange={(event) => changeQuery(event.target.value)} />
          <button type="submit" className="button" disabled={searching || !parseQuery(query)}><Search size={18} aria-hidden /> Search</button>
        </div>
        <p id="book-search-help" className="book-search__help">All words in one paragraph. Use "quotes" for a phrase and -word to leave one out.</p>
        {book && (
          <fieldset className="book-search__scope">
            <legend className="visually-hidden">Where to search</legend>
            <label><input type="radio" name="search-scope" checked={scope === "book"} onChange={() => changeScope("book")} /> This book</label>
            <label><input type="radio" name="search-scope" checked={scope === "all"} onChange={() => changeScope("all")} /> All books</label>
          </fieldset>
        )}
      </form>
      <div className="book-search__body">
        <p className="book-search__status" role="status">{status}</p>
        {error && <p className="inline-error" role="alert">{error} <button type="button" className="link-button" onClick={() => void search(query, scope)}>Try again</button></p>}
        {pickError && <p className="inline-error" role="alert">{pickError}</p>}
        {found && count === 0 && <p className="book-search__empty">No passages found.</p>}
        {count > 0 && (
          <ol className="book-search__results">
            {results.map((result) => (
              <li key={`${result.bookId}:${result.chapterId}:${result.blockId}:${result.offset}`}>
                <button type="button" className="book-search__result" onClick={() => pick(result)}>
                  <span className="book-search__chapter">{scope === "all" ? `${result.bookTitle} · ${result.chapterTitle}` : result.chapterTitle}</span>
                  <span className="book-search__excerpt">
                    {result.excerpt.slice(0, result.matchStart)}
                    <mark>{result.excerpt.slice(result.matchStart, result.matchStart + result.matchLength)}</mark>
                    {result.excerpt.slice(result.matchStart + result.matchLength)}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </dialog>
  );
}
