import { pageName } from "../../shared/unread-pages.ts";
import { OriginalPage } from "./OriginalPage.tsx";
import "./unread-page.css";

/**
 * Stands where the words of a page belong that could not be read. It is DeepRead speaking, not the book, so it is no
 * [data-block]: never looked up, read aloud, translated, searched or counted.
 */
export function UnreadPage({ id, page, bookId, pageCount, pageLabels }: { id: string; page: number; bookId: string; pageCount: number; pageLabels?: Record<string, string> }) {
  return (
    <div id={id} className="unread-page" lang="en" dir="ltr">
      <span>Page {pageName(page, pageLabels)} could not be read.</span>
      <OriginalPage bookId={bookId} startPage={page} pageCount={pageCount} pageLabels={pageLabels} label="Open the original page" />
    </div>
  );
}
