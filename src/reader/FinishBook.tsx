import { Check } from "lucide-react";
import { useState } from "react";
import type { ReadingStatus } from "../../shared/types.ts";
import { api } from "../api.ts";
import { currentReader, patchBook } from "../library/shelfCache.ts";

type Props = {
  bookId: string;
  /** Where the book stands on the shelf when the reader gets to its end. */
  status: ReadingStatus;
};

/**
 * At the end of a book: say it is finished, so the shelf counts it, with a way back if it was a slip. The shelf has had
 * this choice all along (each book's status); the end of the book is where the reader decides it.
 */
export function FinishBook({ bookId, status }: Props) {
  const [current, setCurrent] = useState<ReadingStatus>(status);
  // What the book was before it was marked, so Undo puts it back as it was rather than guessing.
  const [before, setBefore] = useState<ReadingStatus>(status === "finished" ? "reading" : status);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function change(next: ReadingStatus) {
    if (saving || next === current) return;
    const previous = current;
    setSaving(true);
    setFailed(false);
    // Shown at once; put back if the server does not take it.
    setCurrent(next);
    try {
      const saved = await api.setReadingStatus(bookId, next);
      setCurrent(saved);
      const reader = currentReader();
      if (reader) patchBook(reader, bookId, { readingStatus: saved });
      if (next === "finished") setBefore(previous === "finished" ? "reading" : previous);
    } catch {
      setCurrent(previous);
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {current === "finished" ? (
        <>
          <span className="book-end-finished" role="status">
            <Check size={18} aria-hidden /> Marked as finished
          </span>
          <button type="button" className="quiet-button" disabled={saving} onClick={() => void change(before)}>
            Undo
          </button>
        </>
      ) : (
        <button type="button" className="button" disabled={saving} onClick={() => void change("finished")}>
          <Check size={18} aria-hidden /> Mark as finished
        </button>
      )}
      {failed && (
        <span className="inline-error" role="alert">
          Could not save that. Try again.
        </span>
      )}
    </>
  );
}
