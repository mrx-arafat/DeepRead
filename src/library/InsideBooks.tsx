import { X } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { keepFind } from "../reader/find/findState.ts";
import { FindField } from "../reader/find/FindField.tsx";
import { ShelfHits, shelfStatus } from "../reader/find/ShelfHits.tsx";
import { useOpenHit } from "../reader/find/useOpenHit.ts";
import { useShelfSearch } from "../reader/find/useShelfSearch.ts";
import "./insideBooks.css";

/** How long typing rests before every book is looked through. */
const REST_MS = 300;

/** Search the text of every book: one row a book, with its places on a line, each a way into the book at that place. */
export function InsideBooks({ initialQuery, onClose }: { initialQuery: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(initialQuery);
  const [asked, setAsked] = useState(initialQuery);
  const shelf = useShelfSearch(asked, true);
  const { opening, error, open } = useOpenHit();

  useEffect(() => {
    const box = dialog.current;
    box?.showModal();
    field.current?.focus();
    field.current?.select();
    return () => {
      if (box?.open) box.close();
    };
  }, []);
  useEffect(() => {
    const rest = window.setTimeout(() => setAsked(query), REST_MS);
    return () => window.clearTimeout(rest);
  }, [query]);
  // Back from a book opened here finds these results again.
  useEffect(() => keepFind({ q: asked, all: true }), [asked]);

  function close() {
    keepFind(null);
    onClose();
  }
  function closeOnBackdrop(event: MouseEvent<HTMLDialogElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (event.target === event.currentTarget && outside) close();
  }

  const failed = error ?? shelf.error;
  const status = shelfStatus(shelf, asked.trim());
  return (
    <dialog ref={dialog} className="inside-books" aria-label="Search inside your books" onCancel={(event) => { event.preventDefault(); close(); }} onClick={closeOnBackdrop}>
      <div className="inside-books-top">
        <FindField field={field} label="Search inside your books" value={query} onType={setQuery} onEnter={() => setAsked(query)} />
        <button type="button" className="icon-button" aria-label="Close" title="Close (Esc)" onClick={close}><X size={20} aria-hidden /></button>
      </div>
      <p className="inside-books-status" role={failed ? "alert" : "status"}>
        {failed ? <span className="inline-error">{failed} {!error && <button type="button" className="link-button" onClick={shelf.retry}>Try again</button>}</span> : status || "Every one of your books, looked through at once."}
      </p>
      <div className="inside-books-list">
        {shelf.books.length > 0 && <ShelfHits books={shelf.books} opening={opening} onPick={(book, at) => open(book, asked, at)} />}
      </div>
    </dialog>
  );
}
