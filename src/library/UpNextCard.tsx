import { Bookmark, ChevronRight } from "lucide-react";
import { useId } from "react";
import type { ReactElement } from "react";
import { Link } from "wouter";
import { reviewPending } from "../../shared/pdf-review.ts";
import type { BookSummary } from "../../shared/types.ts";
import { BookTitle } from "./BookTitle.tsx";
import { Cover } from "./Cover.tsx";
import { startOpening } from "./openBook.ts";

/** The first saved book not currently in Continue reading, shown compactly underneath it. */
export function UpNextCard({ book }: { book: BookSummary }): ReactElement {
  const headingId = useId();
  const open = () => startOpening(book.id, reviewPending(book.review) ? undefined : book.progress?.chapterId ?? book.openingChapterId);
  return (
    <section className="up-next" aria-labelledby={headingId}>
      <div className="up-next-row">
        <span className="up-next-cover" aria-hidden>
          <Cover book={book} first />
        </span>
        <div className="up-next-text">
          <h2 className="up-next-label" id={headingId}>
            <Bookmark size={12} aria-hidden /> Up next
          </h2>
          <h3 className="up-next-title">
            <Link href={`/book/${book.id}`} aria-label={`Open ${book.title}`} onClick={open}>
              <BookTitle title={book.title} />
            </Link>
          </h3>
          {book.author && <p className="up-next-author">{book.author}</p>}
        </div>
        <ChevronRight className="up-next-chevron" size={16} aria-hidden />
      </div>
    </section>
  );
}
