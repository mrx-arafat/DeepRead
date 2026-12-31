import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { excerptAround, matcher, parseQuery, wordsIn } from "../shared/search.ts";
import type { ParsedBook, PublicProfile } from "../shared/types.ts";
import { createLibrary } from "./library.ts";
import type { Library } from "./library.ts";
import { linkBookId, ownBookId } from "../src/reader/passageLink.ts";
import { searchBook, searchShelf } from "./routes-search.ts";
import { createShares, readerShelf, sharedBookId } from "./shares.ts";
import { createLocalStore, scopedStore } from "./storage.ts";

describe("search queries", () => {
  it("should read words, a quoted phrase and left-out words", () => {
    expect(parseQuery('soul “the good” -death -"in vain"')).toEqual({ include: ["soul", "the good"], exclude: ["death", "in vain"] });
    expect(parseQuery("-death")).toBeNull();
    expect(parseQuery("a")).toBeNull();
  });

  it("should require every term in a paragraph and leave out by the start of a word", () => {
    const match = matcher(parseQuery('soul "man’s heart" -art')!);
    expect(match("The soul moves a man's  heart.")).toEqual([{ offset: 4, length: 25 }]);
    expect(match("The soul of a man's heart is an artist's.")).toEqual([]);
    expect(match("The soul alone.")).toEqual([]);
    expect(matcher(parseQuery("soul")!)("Soul to soul")).toHaveLength(2);
  });

  it("should place several words on the phrase where they stand as typed, and else where the most of them stand closest", () => {
    const text = "The woods were still. I went to the woods because I wished to live deliberately.";
    const placed = (typed: string, inText = text): string | undefined => {
      const [at] = matcher(parseQuery(typed)!)(inText);
      return at && inText.slice(at.offset, at.offset + at.length);
    };
    // As typed, in any case and with any space between: the whole phrase, and the paragraph still once.
    expect(matcher(parseQuery("to the woods")!)(text)).toEqual([{ offset: 29, length: 12 }]);
    expect(placed("WENT TO  the Woods")).toBe("went to the woods");
    const bangla = "আত্মা সম্পর্কে প্রথম বাক্য। মানুষের আত্মা অমর। শেষ বাক্য।";
    expect(placed("আত্মা অমর", bangla)).toBe("আত্মা অমর");
    // Not as typed: the shortest stretch that holds them all, not the first "woods".
    expect(placed("woods went")).toBe("went to the woods");
    expect(placed("deliberately woods live")).toBe("woods because I wished to live deliberately");
    // One of them far off, however long and rare a word: where the others stand together.
    expect(placed("went woods muskrats", `${text} ${"And so on. ".repeat(20)}The muskrats swam.`)).toBe("went to the woods");
    // No two of them within reach of each other: the rare, long one, not the first "is".
    const economy = "The mass of men lead lives of quiet desperation. What is called resignation is confirmed desperation. From the desperate city you go into the desperate country, and have to console yourself with the bravery of minks and muskrats.";
    expect(placed("is muskrats", economy)).toBe("muskrats");
  });

  it("should mark every found word of a paragraph that holds them all, and none of one that does not", () => {
    const words = wordsIn(parseQuery("soul heart")!);
    expect(words("Heart and soul, soul and mind")).toEqual([{ offset: 0, length: 5 }, { offset: 10, length: 4 }, { offset: 16, length: 4 }]);
    expect(words("Soul alone")).toEqual([]);
  });

  it("should cut an excerpt between words and point at the match in it", () => {
    const text = `${"before ".repeat(40)}treasure${" after".repeat(40)}`;
    const { excerpt, matchStart } = excerptAround(text, text.indexOf("treasure"), 8);
    expect(excerpt.slice(matchStart, matchStart + 8)).toBe("treasure");
    expect(excerpt).toMatch(/^…before .* after…$/);
    expect(excerptAround("A treasure.", 2, 8)).toEqual({ excerpt: "A treasure.", matchStart: 2 });
  });
});

const parsed = (title: string): ParsedBook => ({
  title,
  author: null,
  pageCount: 1,
  warnings: [],
  chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [{ id: "c1-b0", type: "paragraph", text: `${title} on the soul.`, page: 1 }] }],
});
const profile = (id: string): PublicProfile => ({ id, name: id, avatar: { preset: "cat-rose", photo: null }, admin: false, badge: null });

describe("search across a shelf", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "deepread-search-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function add(library: Library, title: string): Promise<string> {
    const uploadPath = await library.newUploadPath(title);
    await writeFile(uploadPath, `%PDF-${title}`);
    const sha256 = createHash("sha256").update(title).digest("hex");
    return (await library.add({ uploadPath, sha256, parsed: parsed(title), cover: null })).id;
  }

  it("should search a reader's own and shared books, and no others", async () => {
    const store = createLocalStore(dir);
    const shares = createShares(store);
    const of = (id: string) => createLibrary(dir, { store: scopedStore(store, `profiles/${id}/`), tempDir: join(dir, "tmp", id) });
    const libraries = new Map([["alice", of("alice")], ["bob", of("bob")]]);
    const shelf = readerShelf(libraries.get("bob")!, "bob", { store, shares, libraryOf: (id) => libraries.get(id) ?? null, profileOf: profile });
    await add(libraries.get("bob")!, "Bobs own");
    const lent = await add(libraries.get("alice")!, "Lent");
    const kept = await add(libraries.get("alice")!, "Private");
    await shares.add("alice", lent, "bob");

    const soul = parseQuery("soul")!;
    const found = await searchShelf(shelf, soul, null);
    expect(found.books.map((book) => book.title).sort()).toEqual(["Bobs own", "Lent"]);
    expect(found.books.find((book) => book.title === "Lent")?.id).toBe(sharedBookId("alice", lent));
    expect((await searchBook(shelf, sharedBookId("alice", lent), soul))?.total).toBe(1);
    expect(await searchBook(shelf, sharedBookId("alice", kept), soul)).toBeNull();
    // A bare id of someone else's book is not a book of this reader's.
    expect(await searchBook(shelf, kept, soul)).toBeNull();

    await shares.remove("alice", lent, "bob");
    expect((await searchShelf(shelf, soul, null)).books.map((book) => book.title)).toEqual(["Bobs own"]);
    expect(await searchBook(shelf, sharedBookId("alice", lent), soul)).toBeNull();
  });

  it("should reach every book, part by part, however little time a part has", async () => {
    const library = createLibrary(dir);
    const titles = Array.from({ length: 14 }, (_, index) => `Book ${index}`);
    for (const title of titles) await add(library, title);
    const seen: string[] = [];
    let after: string | null = null;
    let parts = 0;
    do {
      const part = await searchShelf(library, parseQuery("soul")!, after, undefined, 0);
      seen.push(...part.books.map((book) => book.title));
      after = part.next;
      parts += 1;
    } while (after !== null);
    expect(seen.sort()).toEqual(titles.sort());
    expect(parts).toBe(3);
  });

  it("should say where in the book each place is, and count past the ones it lists", async () => {
    const library = createLibrary(dir);
    const uploadPath = await library.newUploadPath("Long");
    await writeFile(uploadPath, "%PDF-Long");
    const block = (id: string, text: string) => ({ id, type: "paragraph" as const, text, page: 1 });
    const chapter = (id: string, blocks: ReturnType<typeof block>[]) => ({ id, title: id, startPage: 1, endPage: 1, blocks });
    const chapters = [chapter("c1", [block("c1-b0", "x".repeat(50)), block("c1-b1", `soul ${"y".repeat(45)}`)]), chapter("c2", [block("c2-b0", "soul ".repeat(1_200))])];
    const { id } = await library.add({ uploadPath, sha256: createHash("sha256").update("Long").digest("hex"), parsed: { ...parsed("Long"), chapters }, cover: null });
    const found = (await searchBook(library, id, parseQuery("soul")!))!;
    expect(found.places[0]).toMatchObject({ chapterId: "c1", blockId: "c1-b1", offset: 0, length: 4, within: 0.5 });
    expect(found.places).toHaveLength(1_000);
    expect(found.total).toBe(1_201);
    const [book] = (await searchShelf(library, parseQuery("soul")!, null)).books;
    expect(book).toMatchObject({ id, count: 1_201 });
    // The first match is 50 of 6,100 characters in: the second of 240 parts. The next is where the second chapter starts.
    expect(book!.marks.slice(0, 2)).toEqual([1, 3]);
  });

  it("should give the first lines of each book when they are asked for, and none otherwise", async () => {
    const library = createLibrary(dir);
    const uploadPath = await library.newUploadPath("Lines");
    await writeFile(uploadPath, "%PDF-Lines");
    const block = (id: string, text: string) => ({ id, type: "paragraph" as const, text, page: 1 });
    const chapters = [
      { id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [block("c1-b0", "No such word here."), block("c1-b1", "The soul first.")] },
      { id: "c2", title: "Two", startPage: 1, endPage: 1, blocks: [block("c2-b0", "A soul, and a soul again."), block("c2-b1", "One more soul.")] },
    ];
    const { id } = await library.add({ uploadPath, sha256: createHash("sha256").update("Lines").digest("hex"), parsed: { ...parsed("Lines"), chapters }, cover: null });
    const soul = parseQuery("soul")!;

    // The Find bar asks for none, and its answer is the one it always had.
    expect((await searchShelf(library, soul, null)).books).toEqual([{ id, title: "Lines", author: null, hasCover: false, count: 4, marks: expect.any(Array) }]);

    const [book] = (await searchShelf(library, soul, null, undefined, undefined, 3)).books;
    expect(book!.count).toBe(4);
    expect(book!.first).toHaveLength(3);
    expect(book!.first![0]).toEqual({ chapterId: "c1", blockId: "c1-b1", offset: 4, length: 4, within: 0.6667, excerpt: "The soul first.", matchStart: 4 });
    // The same places, in the same order, as the book's own search lists: "Show more" goes on from them.
    expect(book!.first).toEqual((await searchBook(library, id, soul))!.places.slice(0, 3));
    // Several words: a line is at the phrase, not at the first "soul" of its paragraph, on the shelf as in the book.
    const again = parseQuery("soul again")!;
    const [line] = (await searchShelf(library, again, null, undefined, undefined, 3)).books[0]!.first!;
    expect(line).toMatchObject({ blockId: "c2-b0", offset: 14, length: 10, excerpt: "A soul, and a soul again.", matchStart: 14 });
    expect((await searchBook(library, id, again))!.places).toEqual([line]);
    // Only counted, as the Find bar asks: the same one place.
    expect((await searchShelf(library, again, null)).books).toMatchObject([{ id, count: 1 }]);
  });
});

describe("a linked book", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "deepread-link-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("should open for those who can read it, and look like no book to anyone else", async () => {
    const store = createLocalStore(dir);
    const shares = createShares(store);
    const of = (id: string) => createLibrary(dir, { store: scopedStore(store, `profiles/${id}/`), tempDir: join(dir, "tmp", id) });
    const libraries = new Map(["alice", "bob", "eve"].map((id) => [id, of(id)]));
    const shelf = (id: string) => readerShelf(libraries.get(id)!, id, { store, shares, libraryOf: (owner) => libraries.get(owner) ?? null, profileOf: profile });
    const uploadPath = await libraries.get("alice")!.newUploadPath("Lent");
    await writeFile(uploadPath, "%PDF-lent");
    const { id } = await libraries.get("alice")!.add({ uploadPath, sha256: createHash("sha256").update("lent").digest("hex"), parsed: parsed("Lent"), cover: null });
    await shares.add("alice", id, "bob");

    const link = linkBookId(id, "alice");
    expect(await shelf("alice").book(ownBookId(link, "alice")!)).not.toBeNull();
    expect(await shelf("bob").book(link)).not.toBeNull();
    expect(await shelf("eve").book(link)).toBeNull();
    await shares.remove("alice", id, "bob");
    expect(await shelf("bob").book(link)).toBeNull();
  });
});
