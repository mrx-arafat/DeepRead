import { describe, expect, it } from "vitest";
import type { KeptWord } from "../../shared/types.ts";
import { askable, entriesOf, lettersOf, matchesEntry } from "./entries.ts";

const word = (id: string, text: string, keptAt: string, extra: Partial<KeptWord> = {}): KeptWord => ({
  id, word: text, native: "অর্থ", lang: "bn", line: text, lineOffset: 0, bookId: "b", bookTitle: "A Book",
  chapterId: "c1", chapterTitle: "One", blockId: "p", offset: 0, keptAt, ...extra,
});

describe("My words as a dictionary", () => {
  it("should hold a word met twice as one entry with both lines, newest first, under its plain letter", () => {
    const entries = entriesOf([
      word("old", "insolent", "2026-12-01T00:00:00.000Z"),
      word("name", "Étienne", "2026-12-02T00:00:00.000Z"),
      word("new", "Insolent", "2026-12-03T00:00:00.000Z", { bookTitle: "Another" }),
    ]);
    expect(entries.map(({ word: head }) => head)).toEqual(["Étienne", "insolent"]);
    expect(entries[1]!.records.map(({ id }) => id)).toEqual(["new", "old"]);
    expect(lettersOf(entries).map(({ letter }) => letter)).toEqual(["E", "I"]);
    expect(entries.filter((entry) => matchesEntry(entry, "another")).map(({ key }) => key)).toEqual(["insolent"]);
  });

  it("should ask in practice only what has a translation, by the newest line that has one", () => {
    const entries = entriesOf([
      word("told", "insolent", "2026-12-01T00:00:00.000Z"),
      word("later", "insolent", "2026-12-03T00:00:00.000Z", { native: "" }),
      word("alone", "quiet", "2026-12-02T00:00:00.000Z", { native: "" }),
    ]);
    expect(askable(entries).map(({ id }) => id)).toEqual(["told"]);
  });
});
