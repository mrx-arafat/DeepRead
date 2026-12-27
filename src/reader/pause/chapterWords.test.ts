import { expect, it } from "vitest";
import type { KeptWord } from "../../../shared/types.ts";
import { chapterWords } from "./chapterWords.ts";

const kept = (id: string, word: string, blockId: string, offset: number, more: Partial<KeptWord> = {}): KeptWord => ({
  id, word, native: "মানে", lang: "bn", line: word, lineOffset: 0, bookId: "book", bookTitle: "Book", chapterId: "c2", chapterTitle: "Two", blockId, offset, keptAt: "2026-12-27T00:00:00Z", ...more,
});

it("should give the chapter's own words in the order they were met, each once", () => {
  const words = [
    kept("late", "aloof", "c2-b10", 4),
    kept("again", "Scrutiny", "c2-b10", 30),
    kept("same line", "lucid", "c2-b2", 40),
    kept("first", "scrutiny", "c2-b2", 5),
    kept("other chapter", "wry", "c1-b1", 0, { chapterId: "c1" }),
    kept("other book", "terse", "c2-b1", 0, { bookId: "another" }),
  ];
  expect(chapterWords(words, "book", "c2", ["c2-b1", "c2-b2", "c2-b10"]).map((word) => word.id)).toEqual(["first", "same line", "late"]);
});
