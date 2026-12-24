import { Search, TextSearch, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { findIn } from "../reader/find/findState.ts";
import { overlayOpen } from "../overlayOpen.ts";
import { InsideBooks } from "./InsideBooks.tsx";

/** Search stays above changing results so typing never moves the field away. */
export function LibrarySearch({ query, onQuery, count }: { query: string; onQuery: (query: string) => void; count: number }) {
  const input = useRef<HTMLInputElement>(null);
  // What to search the books for, while that window is open: again after Back from a book opened out of it.
  const [inside, setInside] = useState(() => (typeof history === "undefined" ? null : (findIn(history.state)?.q ?? null)));
  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || overlayOpen()) return;
      const editing = event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]");
      if ((event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) || (event.key === "/" && !editing && !event.metaKey && !event.ctrlKey)) {
        event.preventDefault();
        input.current?.focus();
      }
    }
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);
  return (
    <section className="library-search" aria-label="Search your library">
      <label className="visually-hidden" htmlFor="library-search">Find a book</label>
      <div className="library-search-field">
        <Search size={22} strokeWidth={1.7} aria-hidden />
        <input ref={input} id="library-search" type="search" autoComplete="off" placeholder="Search books and authors" value={query}
          aria-describedby="library-search-help" aria-keyshortcuts="Control+k Meta+k /"
          onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); onQuery(""); } }} />
        {query ? <button type="button" className="icon-button" aria-label="Clear book search" title="Clear book search" onClick={() => { onQuery(""); input.current?.focus(); }}><X size={18} aria-hidden /></button> : <kbd aria-hidden>/</kbd>}
        <button
          type="button"
          className="library-search-inside"
          aria-label="Inside books: search the text of every book"
          title="Inside books: search the text of every book"
          onClick={() => setInside(query)}
        >
          <TextSearch size={18} aria-hidden />
          <span className="library-search-inside-label">Inside books</span>
        </button>
      </div>
      {/* For screen readers: the field says what it searches, and how many books answer. */}
      <div className="visually-hidden">
        <p id="library-search-help">Search by title or author</p>
        <p className="library-search-count" role="status">{query.trim() ? `${count} ${count === 1 ? "book" : "books"} found` : `${count} ${count === 1 ? "book" : "books"}`}</p>
      </div>
      {inside !== null && <InsideBooks initialQuery={inside} onClose={() => setInside(null)} />}
    </section>
  );
}
