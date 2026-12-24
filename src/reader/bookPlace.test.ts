import { expect, it } from "vitest";
import { bookMap, partOfChapter, placeInBook } from "../../shared/bookPlace.ts";

it("places a line in the whole book from its place in its chapter", () => {
  // The licence at the end is no part of the book's text, but has its place after it.
  const map = bookMap([{ id: "c1", wordCount: 100 }, { id: "c2", wordCount: 300 }, { id: "c3", kind: "back", wordCount: 900 }]);
  const blocks = [{ id: "b1", text: "1234567890" }, { id: "b2", text: "1234567890" }];
  expect(partOfChapter(blocks, "b2", 5)).toBe(0.75);
  expect(placeInBook(map, "c2", 0.75)).toBe(0.8125);
  expect(placeInBook(map, "c1", 0.75)).toBe(0.1875);
  expect(placeInBook(map, "c3", 0.5)).toBe(1);
  expect(placeInBook(map, "gone", 0.5)).toBeNull();
  // Past the block's end is its end, and a book with no words does not divide by nothing.
  expect(partOfChapter(blocks, "b1", 99)).toBe(0.5);
  expect(placeInBook(bookMap([{ id: "c1", wordCount: 0 }]), "c1", 1)).toBe(0);
});
