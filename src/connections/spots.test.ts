import { describe, expect, it } from "vitest";
import type { SavedBook } from "../../shared/connections.ts";
import type { ConnectedPassage, Connection } from "../../shared/types.ts";
import { choicesFor, piecesOf, spotsIn } from "./spots.ts";

const passage = (bookId: string, blockId: string, quote: string, offset?: number): ConnectedPassage => ({ bookId, bookTitle: `Book ${bookId}`, chapterId: "c1", chapterTitle: "One", blockId, quote, ...(offset !== undefined && { offset }) });
const line = passage("prophet", "p1", "You talk when you cease to be at peace with your thoughts", 4);
const other = passage("walden", "w1", "I love to be alone.", 0);
const third = passage("letters", "l1", "Go into yourself.", 0);
const tie = (id: string, ends: [ConnectedPassage, ConnectedPassage], madeAt: string): Connection => ({ id, ends, madeAt });

describe("spotsIn", () => {
  it("should mark a line once with everything it is connected with, the newest first, from either side", () => {
    const connections = [tie("a", [line, other], "2026-12-01T00:00:00.000Z"), tie("b", [third, line], "2026-12-02T00:00:00.000Z")];
    const spots = spotsIn(connections, "prophet");
    expect(spots).toHaveLength(1);
    expect(spots[0]!.links.map((link) => link.other.bookId)).toEqual(["letters", "walden"]);
    expect(spotsIn(connections, "walden").map((spot) => [spot.passage.quote, spot.links[0]!.other.bookId])).toEqual([["I love to be alone.", "prophet"]]);
  });

  it("should mark both lines when the two are in one book", () => {
    const near = passage("prophet", "p9", "Your friend is your needs answered.", 0);
    expect(spotsIn([tie("a", [line, near], "2026-12-01T00:00:00.000Z")], "prophet").map((spot) => spot.passage.blockId)).toEqual(["p1", "p9"]);
  });

  it("should take a line for the same one with or without the full stop or the quote mark at its ends", () => {
    const full = passage("prophet", "p1", "\"You talk when you cease to be at peace.\"", 10);
    const bare = passage("prophet", "p1", "You talk when you cease to be at peace", 11);
    const again = passage("prophet", "p1", "You talk when you cease to be at peace", 90);
    const spots = spotsIn([tie("a", [full, other], "2026-12-01T00:00:00.000Z"), tie("b", [bare, third], "2026-12-02T00:00:00.000Z"), tie("c", [again, third], "2026-12-03T00:00:00.000Z")], "prophet");
    expect(spots.map((spot) => spot.links.map((link) => link.connection.id))).toEqual([["b", "a"], ["c"]]);
    // Its open card stays open when the connection that named the line first is removed.
    expect(spotsIn([tie("b", [bare, third], "2026-12-02T00:00:00.000Z")], "prophet")[0]!.key).toBe(spots[0]!.key);
  });
});

describe("choicesFor", () => {
  const book = (saved: ConnectedPassage, readAt: string): SavedBook => {
    const { bookId, bookTitle, ...rest } = saved;
    return { bookId, bookTitle, readAt, passages: [rest] };
  };
  const books = [book(other, "2026-12-01T00:00:00.000Z"), book(line, "2026-12-20T00:00:00.000Z"), book(third, "2026-12-10T00:00:00.000Z"), book(passage("cafe", "k1", "The café was quiet.", 0), "2026-11-01T00:00:00.000Z")];

  it("should offer every saved line but this one, from the book read last first, those connected already after them", () => {
    expect(choicesFor(books, line, [tie("a", [line, other], "2026-12-01T00:00:00.000Z")], "", null).map((choice) => [choice.passage.bookId, choice.connected])).toEqual([
      ["letters", false],
      ["cafe", false],
      ["walden", true],
    ]);
  });

  it("should find lines by their words, whatever the case or accents, and within one book", () => {
    const found = (query: string, bookId: string | null = null) => choicesFor(books, line, [], query, bookId).map((choice) => choice.passage.bookId);
    expect(found("ALONE love")).toEqual(["walden"]);
    expect(found("cafe")).toEqual(["cafe"]);
    expect(found("alone", "letters")).toEqual([]);
    expect(found("", "letters")).toEqual(["letters"]);
  });
});

describe("piecesOf", () => {
  it("should mark the asked words as the book writes them, and start a long line near the first of them", () => {
    expect(piecesOf("The café was quiet.", "CAFE qui")).toEqual([
      { text: "The ", found: false },
      { text: "café", found: true },
      { text: " was ", found: false },
      { text: "qui", found: true },
      { text: "et.", found: false },
    ]);
    const long = `${"word ".repeat(40)}and here is solitude.`;
    const pieces = piecesOf(long, "solitude");
    expect(pieces[0]!.text).toMatch(/^… ?word .*and here is $/);
    expect(pieces[1]).toEqual({ text: "solitude", found: true });
  });
});
