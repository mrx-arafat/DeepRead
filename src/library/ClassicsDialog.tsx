import { useId, useLayoutEffect, useRef } from "react";
import { CLASSIC_LICENCE, classicSource, COLLECTIONS, UNNAMED } from "../../shared/catalog.ts";
import type { Classic } from "../../shared/catalog.ts";
import { minutes } from "../reader/book.ts";
import { duration } from "./bookText.ts";
import "./classics.css";

/** The free classics, to add one without leaving DeepRead. Choosing a book closes the list and adds it. */
export function ClassicsDialog({ onAdd, onClose }: { onAdd: (book: Classic) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();

  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    return () => {
      if (box?.open) box.close();
    };
  }, []);

  return (
    // Closed through the element first, so the browser hands focus back to the button that opened it.
    <dialog ref={dialog} className="shelf-dialog classics-dialog" aria-labelledby={headingId} onClose={onClose}>
      <div className="classics-head">
        <h2 id={headingId}>Free classics</h2>
        <button type="button" className="quiet-button" onClick={() => dialog.current?.close()}>Close</button>
      </div>
      <p>Public-domain books, fetched from Project Gutenberg when you add one. Each list runs from easier to harder English.</p>
      {COLLECTIONS.map((collection) => (
        <section key={collection.name}>
          <h3>{collection.name}</h3>
          <ol>
            {collection.books.map((book) => (
              <li key={book.id}>
                <div>
                  <h4>{book.title}</h4>
                  <p>
                    {book.author}
                    {book.translator && (book.translator === UNNAMED ? ` · Translator ${UNNAMED}` : ` · Translated by ${book.translator}`)}
                  </p>
                  {book.includes && <p>Includes: {book.includes}</p>}
                  <p className="classics-terms">
                    {duration(minutes(book.words))} to read · {CLASSIC_LICENCE}{" "}
                    <a href={classicSource(book.id)} target="_blank" rel="noreferrer">Source<span className="visually-hidden"> of {book.title}</span></a>
                  </p>
                </div>
                <button
                  type="button"
                  className="quiet-button"
                  aria-label={`Add ${book.title}`}
                  onClick={() => {
                    dialog.current?.close();
                    onAdd(book);
                  }}
                >
                  Add
                </button>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </dialog>
  );
}
