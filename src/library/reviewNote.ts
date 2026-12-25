import type { BookSummary } from "../../shared/types.ts";

/** What a book on the shelf says about a text check that has ended (docs/plans/2026-12-26-pdf-review.md). */
export type ReviewNote = { kind: "checked"; words: string } | { kind: "failed" };

/** Null says nothing. A check still waiting or running is worded by `reviewMessage` instead. */
export function reviewNote({ review, progress, sharedBy }: Pick<BookSummary, "review" | "progress" | "sharedBy">): ReviewNote | null {
  // Only until the reader starts the book: repairs are not put into a book someone has a place in.
  if (progress !== null) return null;
  if (review?.state === "done") {
    const fixed = review.fixed ?? 0;
    return { kind: "checked", words: fixed ? `${fixed} ${fixed === 1 ? "page" : "pages"} repaired` : "Text checked" };
  }
  // Only the book's owner can have it checked again.
  return review?.state === "failed" && !sharedBy ? { kind: "failed" } : null;
}
