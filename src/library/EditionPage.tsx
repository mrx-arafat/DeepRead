import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "wouter";
import type { BookDetail } from "../../shared/types.ts";
import { api } from "../api.ts";
import { APP_NAME, useDocumentTitle } from "../pageTitle.ts";
import "./classics.css";

/** Who made this edition of a book, where it came from and on what terms, as its EPUB says. */
export function EditionPage({ bookId }: { bookId: string }) {
  const [book, setBook] = useState<BookDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useDocumentTitle(`Edition and sources - ${APP_NAME}`);

  useEffect(() => {
    let current = true;
    api.getBook(bookId).then(
      (found) => current && setBook(found),
      (failure: Error) => current && setError(failure.message),
    );
    return () => {
      current = false;
    };
  }, [bookId]);

  const edition = book?.edition;
  return (
    <main className="admin edition">
      <header className="admin-head">
        <div className="admin-title">
          <Link href="/" className="admin-home" aria-label="Back to your books" title="Back to your books">
            <ArrowLeft size={20} aria-hidden />
          </Link>
          <h1>Edition and sources</h1>
        </div>
      </header>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {book && (
        <>
          <p>{book.title}{book.author && ` by ${book.author}`}</p>
          {edition ? (
            <dl>
              <dt>Translator</dt>
              <dd>{edition.translators.join(", ") || "The file names none."}</dd>
              <dt>Source</dt>
              {edition.sources.length === 0 && <dd>The file names none.</dd>}
              {edition.sources.map((source, at) => (
                <dd key={at}>{/^https?:\/\//.test(source) ? <a href={source} target="_blank" rel="noreferrer">{source}</a> : source}</dd>
              ))}
              <dt>Licence</dt>
              <dd>{edition.rights ?? "The file names none."}</dd>
            </dl>
          ) : (
            <p>DeepRead has no translator, source or licence for this book. Either its file names none, or it was added before DeepRead kept them.</p>
          )}
        </>
      )}
    </main>
  );
}
