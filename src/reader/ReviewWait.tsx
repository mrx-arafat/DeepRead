import { useEffect, useId, useState } from "react";
import { Link } from "wouter";
import { reviewPending } from "../../shared/pdf-review.ts";
import type { BookReview } from "../../shared/pdf-review.ts";
import type { BookDetail, BookSummary } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Cover } from "../library/Cover.tsx";
import "./review.css";

type Props = { book: Pick<BookSummary, "id" | "title" | "author" | "hasCover" | "coverAt">; review: BookReview; shared: boolean; onReady: (book: BookDetail) => void };

export function ReviewWait({ book, review, shared, onReady }: Props) {
  const bookId = book.id;
  const [status, setStatus] = useState(review);
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState("");
  const hintId = useId();
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const detail = shared ? await api.getBook(bookId) : null;
        const review = detail ? detail.review : (await api.bookReview(bookId)).review;
        if (!current) return;
        if (review && reviewPending(review)) {
          setStatus(review);
          setError("");
        } else {
          const book = detail ?? await api.getBook(bookId);
          if (current) onReady(book);
          return;
        }
      } catch (cause) {
        if (current) setError(cause instanceof Error ? cause.message : "Could not see how far the text check is.");
      }
      if (current) timer = setTimeout(() => void poll(), 2000);
    }
    timer = setTimeout(() => void poll(), 1000);
    return () => { current = false; clearTimeout(timer); };
  }, [bookId, shared, onReady]);

  async function readNow() {
    setCanceling(true);
    setError("");
    try {
      await api.cancelBookReview(bookId);
      onReady(await api.getBook(bookId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not stop the text check.");
      setCanceling(false);
    }
  }

  // Nothing is counted until the pages are chosen. `done` pages are read, so the one being read is the next.
  const { done, total } = status;
  const count = total ? `Page ${Math.min(done + 1, total)} of ${total}` : "Getting ready";
  return (
    <main className="page-message review-wait">
      <div className="review-cover" aria-hidden="true">
        <Cover book={book} />
      </div>
      <h1>{book.title}</h1>
      <p>Some pages came out unclear, so an AI is reading them again. It goes on if you leave.</p>
      <div className="review-progress">
        <div
          className="review-bar"
          role="progressbar"
          aria-label="Text check"
          aria-valuemin={0}
          aria-valuemax={total || undefined}
          aria-valuenow={total ? done : undefined}
          aria-valuetext={count}
          data-waiting={total ? undefined : true}
        >
          <span style={total ? { transform: `translateX(${(done / total - 1) * 100}%)` } : undefined} />
        </div>
        <p role="status">{count}</p>
      </div>
      {error && <p role="alert" className="inline-error">{error}</p>}
      {/* A shared book's check is its owner's: whoever it is shared with can only wait. */}
      {!shared && (
        <div className="review-now">
          <button type="button" className="button" aria-describedby={hintId} disabled={canceling} onClick={() => void readNow()}>
            {canceling ? "Opening the book..." : "Read now"}
          </button>
          {/* Repairs are put into the book only when the check ends, so ending it early keeps none of them. */}
          <p id={hintId}>This ends the check. The book opens as it is now, with no repairs.</p>
        </div>
      )}
      <Link href="/" className="quiet-button">Back to your books</Link>
    </main>
  );
}
