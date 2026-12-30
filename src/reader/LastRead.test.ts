import { expect, it, vi } from "vitest";
import type { BookDetail, Chapter } from "../../shared/types.ts";
import { daysToSay } from "./LastRead.tsx";

vi.mock("../prefs.ts", () => ({ usePrefs: () => ({}), useReadingLayout: () => "scroll" }));

const words = (count: number): string => "word ".repeat(count).trim();
const chapter = { id: "c2", title: "Two", startPage: 2, endPage: 3, blocks: [{ id: "b1", type: "paragraph", text: words(60), page: 2 }, { id: "b2", type: "paragraph", text: words(60), page: 2 }] } as Chapter;
const book = (days: number, before: number, more: Partial<BookDetail> = {}): BookDetail => ({
  id: "book", title: "Book", readingStatus: "reading",
  chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, wordCount: before }, { id: "c2", title: "Two", startPage: 2, endPage: 3, wordCount: 120 }],
  progress: { chapterId: "c2", chapterTitle: "Two", blockId: "b2", offset: 0, updatedAt: new Date(Date.now() - days * 86_400_000).toISOString(), percent: 40 },
  ...more,
} as BookDetail);

it("offers a reminder after two days away, when enough was read, at the place itself and in a book not finished", () => {
  expect(daysToSay(book(12, 440), chapter)).toBe(12);
  expect(daysToSay(book(1, 440), chapter)).toBe(0);
  expect(daysToSay(book(12, 439), chapter)).toBe(0);
  expect(daysToSay(book(12, 440, { readingStatus: "finished" }), chapter)).toBe(0);
  expect(daysToSay(book(12, 440), { ...chapter, id: "c1" })).toBe(0);
  expect(daysToSay(book(12, 440, { progress: null }), chapter)).toBe(0);
});
