import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { matcher, parseQuery } from "../shared/search.ts";
import type { ParsedBook, PublicProfile } from "../shared/types.ts";
import { createLibrary } from "./library.ts";
import type { Library } from "./library.ts";
import { linkBookId, ownBookId } from "../src/reader/passageLink.ts";
import { searchShelf } from "./routes-search.ts";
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
    expect(match("The soul moves a man's  heart.")).toEqual([{ offset: 4, length: 4 }]);
    expect(match("The soul of a man's heart is an artist's.")).toEqual([]);
    expect(match("The soul alone.")).toEqual([]);
    expect(matcher(parseQuery("soul")!)("Soul to soul")).toHaveLength(2);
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

    const found = await searchShelf(shelf, "soul", null);
    expect(found?.results.map((result) => result.bookTitle).sort()).toEqual(["Bobs own", "Lent"]);
    expect(found?.results.find((result) => result.bookTitle === "Lent")?.bookId).toBe(sharedBookId("alice", lent));
    expect(await searchShelf(shelf, "soul", sharedBookId("alice", kept))).toBeNull();
    // A bare id of someone else's book is not a book of this reader's.
    expect(await searchShelf(shelf, "soul", kept)).toBeNull();

    await shares.remove("alice", lent, "bob");
    expect((await searchShelf(shelf, "soul", null))?.results.map((result) => result.bookTitle)).toEqual(["Bobs own"]);
    expect(await searchShelf(shelf, "soul", sharedBookId("alice", lent))).toBeNull();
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
