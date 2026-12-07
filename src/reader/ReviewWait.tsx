import { useEffect, useState } from "react";
import { Link } from "wouter";
import { reviewMessage, reviewPending } from "../../shared/pdf-review.ts";
import type { BookReview } from "../../shared/pdf-review.ts";
import type { BookDetail } from "../../shared/types.ts";
import { api } from "../api.ts";

type Props = { bookId: string; title: string; review: BookReview; shared: boolean; onReady: (book: BookDetail) => void };

export function ReviewWait({ bookId, title, review, shared, onReady }: Props) {
  const [status, setStatus] = useState(review);
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState("");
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
        if (current) setError(cause instanceof Error ? cause.message : "Could not check review progress.");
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
      setError(cause instanceof Error ? cause.message : "Could not cancel the review.");
      setCanceling(false);
    }
  }

  return (
    <main className="page-message">
      <h1>{title}</h1>
      <p role="status">{reviewMessage(status)}</p>
      {error && <p role="alert" className="inline-error">{error}</p>}
      {!shared && <button type="button" className="button" disabled={canceling} onClick={() => void readNow()}>
        {canceling ? "Opening the book..." : "Read now without waiting"}
      </button>}
      <Link href="/" className="quiet-button">Back to your books</Link>
    </main>
  );
}
