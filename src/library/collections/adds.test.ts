import { afterEach, describe, expect, it, vi } from "vitest";
import { readShelf, rememberBooks, setReader } from "../shelfCache.ts";
import { addToShelf, readAdds } from "./adds.ts";
import type { ShelfBook } from "./books.ts";

const SOMEONE_ELSE = "Someone else is signed in now. Switch back to your profile to add it.";

const chosen = (source: string, id: string): ShelfBook => ({
  key: `${source}:${id}`, source, id, title: id, author: null, edition: null, summary: null, summaryBy: null, inside: null, tags: [], words: 0, sourceUrl: null,
});

/** The server's add roads: each POST gets the next answer. Returns the reader each one was meant for, beside its address. */
function answering(...answers: [status: number, body: object][]): [path: string, reader: string | null][] {
  const asked: [string, string | null][] = [];
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    asked.push([path, new Headers(init?.headers).get("x-deepread-reader")]);
    const [status, body] = answers[asked.length - 1] ?? [201, { id: "too-many" }];
    return new Response(JSON.stringify(body), { status });
  });
  return asked;
}

const stateOf = (book: ShelfBook) => readAdds().get(book.key)?.state;

describe("adding books from Collections", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("should say whose shelf the book is for each time it asks, a retry of a busy server included", async () => {
    vi.useFakeTimers();
    setReader("ann");
    const asked = answering([503, { error: "busy", message: "Busy." }], [201, { id: "b1" }], [201, { id: "b2" }]);
    const classic = chosen("gutenberg", "205");
    const other = chosen("archive", "walden00thor");

    addToShelf(classic, "ann");
    addToShelf(other, "ann");
    await vi.runAllTimersAsync();

    expect([stateOf(classic), stateOf(other)]).toEqual(["added", "added"]);
    expect(asked).toEqual([
      ["/api/books/catalog/205", "ann"],
      ["/api/books/catalog/205", "ann"],
      ["/api/books/from/archive/walden00thor", "ann"],
    ]);
  });

  it("should stop at the first book refused because another tab signed someone else in, and say so of each", async () => {
    // This tab has not heard of the change: it still takes ann for the reader.
    setReader("ann");
    rememberBooks("ann", []);
    const asked = answering([409, { error: "reader_changed", message: SOMEONE_ELSE }]);
    const books = [chosen("archive", "one"), chosen("archive", "two"), chosen("gutenberg", "3")];

    for (const book of books) addToShelf(book, "ann");
    await vi.waitFor(() => expect(books.map(stateOf)).not.toContain("waiting"));
    await vi.waitFor(() => expect(books.map(stateOf)).not.toContain("adding"));

    expect(asked).toHaveLength(1);
    expect(books.map((book) => readAdds().get(book.key))).toMatchObject(books.map(() => ({ state: "failed", message: SOMEONE_ELSE })));
    expect(readShelf("ann").books).toEqual([]);
  });
});
