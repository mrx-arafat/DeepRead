import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PDF_READING } from "../../server/parser/pdf-reading.ts";
import type { BookDetail, BookSummary } from "../../shared/types.ts";
import { ApiFailure } from "../api.ts";
import { closeFixes, fixBook, fixTags, notNow, offeredFixes, readFixes, startFixes, stopFixes } from "./fixText.ts";
import { readShelf, rememberBooks, setReader } from "./shelfCache.ts";

const SHARED = "Someone you share this book with has a place or notes in it, so its text stays as it is.";

const pdf = (id: string, more: Partial<BookSummary> = {}): BookSummary => ({
  id, title: id.toUpperCase(), author: null, pageCount: 9, chapterCount: 1, wordCount: 900, addedAt: "2026-01-01T00:00:00.000Z",
  progress: null, readingStatus: "reading", hasCover: false, oldReading: true, ...more,
});

/** A server with these books: `answers` says what comes of reading one again, which is that it is fixed when nothing is said. */
function server(books: BookSummary[], answers: Record<string, (tries: number) => void> = {}) {
  const read: string[] = [];
  let shelf = books;
  const fix = (id: string) => {
    shelf = shelf.map((book) => (book.id === id ? pdf(id, { oldReading: undefined, chapterCount: 7 }) : book));
  };
  return {
    read,
    fix,
    ways: {
      waitMs: 0,
      list: async () => shelf,
      read: async (id: string) => {
        read.push(id);
        answers[id]?.(read.filter((each) => each === id).length);
        fix(id);
        return shelf.find((book) => book.id === id) as BookDetail;
      },
    },
  };
}

let reader = "";
let count = 0;
const run = () => readFixes().runs.get(reader)!;
const start = (books: BookSummary[], ways: ReturnType<typeof server>["ways"]) => {
  rememberBooks(reader, books);
  return startFixes(reader, books, ways);
};
const fail = (code: string, status: number, message = "No.") => () => {
  throw new ApiFailure(code, message, status);
};

describe("fixing the text of the old PDFs", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
    // Each test is another reader's: what one did in this page does not show in the next.
    setReader((reader = `reader-${++count}`));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("should be offered from two books on, counting none that is shared with the reader or would lose its text check", () => {
    const others = [
      pdf("lent", { sharedBy: { id: "x", name: "Mina", admin: false, badge: null, avatar: { preset: "owl", photo: null } } as never }),
      pdf("mended", { review: { state: "done", done: 9, total: 9, fixed: 2 } }),
      pdf("checking", { review: { state: "running", done: 1, total: 9 } }),
      pdf("new", { oldReading: undefined }),
    ];
    expect(offeredFixes(reader, [pdf("a"), ...others])).toEqual([]);
    expect(offeredFixes(reader, [pdf("a"), ...others, pdf("b")]).map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("should read one book after another, go on after one that is refused, and name each book left alone with the reason", async () => {
    const books = [pdf("a"), pdf("b"), pdf("mended", { review: { state: "done", done: 9, total: 9, fixed: 2 } }), pdf("c"), pdf("d")];
    const { read, ways } = server(books, { b: fail("shared_place", 409, SHARED), c: fail("parse_failed", 500, "Try again later.") });
    await start(books, ways);

    expect(read).toEqual(["a", "b", "c", "d"]);
    expect(run()).toMatchObject({ at: null, fixed: ["a", "d"], rest: null });
    expect(run().left.map(({ id, why }) => [id, why])).toEqual([
      ["mended", expect.stringContaining("text check")],
      ["b", SHARED],
      ["c", "Try again later."],
    ]);
    // The shelf has the new text's own numbers, as after a single Fix.
    expect(readShelf(reader).books?.[0]).toMatchObject({ id: "a", chapterCount: 7 });
    expect(readShelf(reader).books?.[0]).not.toHaveProperty("oldReading");
    expect(Object.fromEntries(fixTags(run(), []))).toEqual({ a: "Fixed", b: "Left as it was", c: "Left as it was", mended: "Left as it was", d: "Fixed" });

    // One left alone and then fixed from its own menu, as the notice says it can be, is one of the fixed.
    await fixBook(reader, "mended", ways.read);
    expect(run().left.map(({ id }) => id)).toEqual(["b", "c"]);
    expect(fixTags(run(), []).get("mended")).toBe("Fixed");

    // Closed, it is not offered again on this visit. On the next, the book refused for a reason of its own is not counted.
    closeFixes(reader);
    expect(offeredFixes(reader, [pdf("b"), pdf("c"), pdf("e")])).toEqual([]);
    vi.resetModules();
    const next = await import("./fixText.ts");
    expect(next.offeredFixes(reader, [pdf("b"), pdf("c"), pdf("e")]).map(({ id }) => id)).toEqual(["c", "e"]);
  });

  it("should stop after the book being read, and say how many are still to do", async () => {
    const books = [pdf("a"), pdf("b"), pdf("c")];
    const { read, ways } = server(books, {
      a: () => {
        expect(Object.fromEntries(fixTags(run(), []))).toEqual({ a: "Reading the PDF again", b: "Waiting", c: "Waiting" });
        stopFixes(reader);
      },
    });
    await start(books, ways);
    expect(read).toEqual(["a"]);
    expect(run()).toMatchObject({ at: null, fixed: ["a"], left: [], rest: { ids: ["b", "c"], why: "You stopped" } });
    expect(Object.fromEntries(fixTags(run(), []))).toEqual({ a: "Fixed", b: "Added before", c: "Added before" });
  });

  it("should ask again while DeepRead is busy or gone for a moment, and take a book whose answer was lost for fixed once the shelf says so", async () => {
    const books = [pdf("a"), pdf("b"), pdf("elsewhere"), pdf("c")];
    const { read, fix, ways } = server(books, {
      a: (tries) => void (tries === 1 && fail("busy", 503)()),
      b: () => {
        // Read to its end by a server that was out of reach by then. Meanwhile another tab fixed the next one.
        fix("b");
        fix("elsewhere");
        fail("unreachable", 0)();
      },
    });
    await start(books, ways);
    expect(read).toEqual(["a", "a", "b", "c"]);
    expect(run()).toMatchObject({ fixed: ["a", "b", "c"], left: [], rest: null });
  });

  it("should end when DeepRead stays away or someone else signs in, with the rest still to do", async () => {
    const books = [pdf("a"), pdf("b"), pdf("c")];
    const away = server(books, { b: fail("unreachable", 0) });
    await start(books, away.ways);
    expect(run()).toMatchObject({ fixed: ["a"], left: [], rest: { ids: ["b", "c"], why: "DeepRead is not answering" } });

    setReader((reader = `reader-${++count}`));
    const switched = server(books, { a: () => setReader("someone-else") });
    await start(books, switched.ways);
    expect(switched.read).toEqual(["a"]);
    expect(run().rest).toEqual({ ids: ["b", "c"], why: "The sign-in changed" });
  });

  it("should keep a Not now for its reader until DeepRead learns something new", async () => {
    const books = [pdf("a"), pdf("b")];
    notNow(reader);
    expect(offeredFixes(reader, books)).toEqual([]);
    expect(offeredFixes("another-reader", books)).toHaveLength(2);
    vi.resetModules();
    expect((await import("./fixText.ts")).offeredFixes(reader, books)).toEqual([]);
    vi.resetModules();
    vi.doMock("../../server/parser/pdf-reading.ts", () => ({ PDF_READING: PDF_READING + 1 }));
    expect((await import("./fixText.ts")).offeredFixes(reader, books)).toHaveLength(2);
    vi.doUnmock("../../server/parser/pdf-reading.ts");
  });

  it("should read a book once when its menu and the run ask for it together", async () => {
    const { read, ways } = server([pdf("a")]);
    const [menu, notice] = [fixBook(reader, "a", ways.read), fixBook(reader, "a", ways.read)];
    expect(readFixes().reading.size).toBe(1);
    expect(await menu).toBe(await notice);
    expect(read).toEqual(["a"]);
    expect(readFixes().reading.size).toBe(0);
  });
});
