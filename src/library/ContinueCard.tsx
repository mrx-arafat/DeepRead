import { ChevronRight, History } from "lucide-react";
import { useId } from "react";
import type { ReactElement } from "react";
import { Link } from "wouter";
import { BookTitle } from "./BookTitle.tsx";
import { readingNote } from "./bookText.ts";
import type { StartedBook } from "./bookText.ts";
import { Cover } from "./Cover.tsx";
import { startOpening } from "./openBook.ts";

/** The book read last, as one row that opens it, with an optional reminder of the saved passage. */
export function ContinueCard({ book, onContext }: { book: StartedBook; onContext: () => void }): ReactElement {
  const headingId = useId();
  const note = readingNote(book);
  return (
    <section className="now-reading" aria-labelledby={headingId}>
      <div className="now-reading-row">
        <span className="now-reading-cover" aria-hidden>
          <Cover book={book} first />
        </span>
        <h2 className="now-reading-label" id={headingId}>Continue reading</h2>
        <h3 className="now-reading-title">
          {/* The link is stretched over the whole row by the stylesheet. */}
          <Link href={`/book/${book.id}`} aria-label={`Continue reading ${book.title}`} onClick={() => startOpening(book.id, book.progress.chapterId)}>
            <BookTitle title={book.title} />
          </Link>
        </h3>
        <p className="now-reading-where">
          <span className="visually-hidden">Stopped in </span>
          {book.progress.chapterTitle}
        </p>
        <p className="now-reading-progress">{note.detail ? `${note.lead} · ${note.detail}` : note.lead}</p>
        <ChevronRight className="now-reading-chevron" size={18} aria-hidden />
      </div>
      <button type="button" className="now-reading-context" onClick={onContext}>
        <History size={16} aria-hidden /> Where I left off
      </button>
    </section>
  );
}
