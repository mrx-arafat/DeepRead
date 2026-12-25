import { expect, it } from "vitest";
import type { BookReview } from "../../shared/pdf-review.ts";
import { reviewNote } from "./reviewNote.ts";

const checked = (state: BookReview["state"], fixed?: number): BookReview => ({ state, done: 3, total: 3, fixed });

it("words an ended check only while the book is not started, and offers a retry to its owner alone", () => {
  const words = (review: BookReview) => reviewNote({ review, progress: null });
  expect(words(checked("done", 3))).toEqual({ kind: "checked", words: "3 pages repaired" });
  expect(words(checked("done", 1))).toEqual({ kind: "checked", words: "1 page repaired" });
  expect(words(checked("done", 0))).toEqual({ kind: "checked", words: "Text checked" });
  expect(words(checked("skipped"))).toBeNull();
  expect(words(checked("failed"))).toEqual({ kind: "failed" });
  expect(reviewNote({ review: checked("failed"), progress: null, sharedBy: { id: "p", name: "Sam" } as never })).toBeNull();
  const progress = { chapterId: "c1", chapterTitle: "One", blockId: "b1", percent: 3, updatedAt: "2026-01-01T00:00:00Z" };
  expect(reviewNote({ review: checked("done", 3), progress: progress as never })).toBeNull();
});
