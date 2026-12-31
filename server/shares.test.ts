// Who may read, change or pass on a shared book. Real libraries and shares on disk in a temp dir, nothing faked: a
// reader's shelf is the owner's library seen through shares.json, so every refusal here is the shelf's own.
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedBook, PublicProfile } from "../shared/types.ts";
import { createLibrary } from "./library.ts";
import type { Library } from "./library.ts";
import { createShares, isReadableBookId, parseSharedBookId, readerShelf, sharedBookId } from "./shares.ts";
import type { Shares } from "./shares.ts";
import { createLocalStore, scopedStore } from "./storage.ts";
import type { ObjectStore } from "./storage.ts";

const parsed = (title: string): ParsedBook => ({
  title,
  author: null,
  pageCount: 1,
  warnings: [],
  chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [{ id: "c1-b0", type: "paragraph", text: `${title} text.`, page: 1 }] }],
});

const profile = (id: string): PublicProfile => ({ id, name: id, avatar: { preset: "cat-rose", photo: null }, admin: false, badge: null });
const CACHE_KEY = "a".repeat(64);

describe("shared book ids", () => {
  const tampered = [
    "",
    "alice--",
    "--book",
    "alice--book--more",
    "alice----book",
    "alice---book",
    "Alice--book",
    "alice--Book",
    "alice--book/../other",
    "../alice--book",
    "alice/x--book",
    "alice--../book",
    "alice--book%2f..",
    "alice--book ",
    `alice--${"b".repeat(97)}`,
    `${"a".repeat(97)}--book`,
  ];

  it("should split a shared id into its owner and book, and only one way", () => {
    expect(parseSharedBookId("alice--dune-1a2b3c4d")).toEqual({ ownerId: "alice", bookId: "dune-1a2b3c4d" });
    expect(parseSharedBookId(sharedBookId("alice-0a1b2c", "dune-1a2b3c4d"))).toEqual({ ownerId: "alice-0a1b2c", bookId: "dune-1a2b3c4d" });
    expect(parseSharedBookId(`${"a".repeat(96)}--${"b".repeat(96)}`)).not.toBeNull();
    // A plain book id has no owner in it.
    expect(parseSharedBookId("alice-book")).toBeNull();
  });

  it("should reject an id that was tampered with, whatever it is made of", () => {
    for (const id of tampered) {
      expect([id, parseSharedBookId(id)]).toEqual([id, null]);
      expect([id, isReadableBookId(id)]).toEqual([id, false]);
    }
  });

  it("should call a reader's own book id and a well-formed shared id readable, and nothing else", () => {
    expect(isReadableBookId("dune-1a2b3c4d")).toBe(true);
    expect(isReadableBookId("alice--dune-1a2b3c4d")).toBe(true);
    expect(isReadableBookId("alice--dune--1a2b3c4d")).toBe(false);
  });
});

describe("shares and the readers' shelves", () => {
  let root: string;
  let store: ObjectStore;
  let shares: Shares;
  let libraries: Record<string, Library>;
  let existing: Set<string>;
  const shelves: Record<string, Library> = {};

  const shelfOf = (readerId: string): Library =>
    readerShelf(libraries[readerId]!, readerId, {
      store,
      shares,
      libraryOf: (id) => (existing.has(id) ? (libraries[id] ?? null) : null),
      profileOf: (id) => (existing.has(id) ? profile(id) : null),
    });

  async function addBook(ownerId: string, title: string, book = parsed(title)): Promise<string> {
    const uploadPath = join(root, `${ownerId}-${title}.pdf`);
    await writeFile(uploadPath, `%PDF-1.4 ${title}`);
    const { id } = await libraries[ownerId]!.add({ uploadPath, sha256: createHash("sha256").update(title).digest("hex"), parsed: book, cover: null });
    return id;
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "deepread-shares-"));
    store = createLocalStore(root);
    shares = createShares(store);
    existing = new Set(["alice", "bob", "carol"]);
    libraries = Object.fromEntries(
      ["alice", "bob", "carol"].map((id) => [id, createLibrary(root, { store: scopedStore(store, `profiles/${id}/`), tempDir: join(root, "tmp", id) })]),
    );
    for (const id of existing) shelves[id] = shelfOf(id);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("should let the recipient read a shared book, but not take its PDF, change it or pass it on", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "bob");
    const id = sharedBookId("alice", bookId);

    expect((await shelves.bob!.detail(id))?.title).toBe("Dune");
    expect((await shelves.bob!.book(id))?.title).toBe("Dune");
    expect((await shelves.bob!.list()).map((book) => [book.id, book.title, book.sharedBy?.id])).toEqual([[id, "Dune", "alice"]]);
    // The owner's file stays the owner's; the owner has it.
    expect(await shelves.bob!.pdf(id)).toBeNull();
    expect(await shelves.alice!.pdf(bookId)).not.toBeNull();
    // Only the owner changes the book.
    expect(await shelves.bob!.update(id, { title: "Mine now" })).toBe(false);
    expect((await shelves.alice!.detail(bookId))?.title).toBe("Dune");
    // The owner's own shelf shows the book as theirs, with nobody as its sharer.
    expect((await shelves.alice!.detail(bookId))?.sharedBy).toBeUndefined();
  });

  it("should ask the owner's library for a shared book's page just as it was asked for", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "bob");
    const drawn = vi.spyOn(libraries.alice!, "sourcePage").mockResolvedValue(null);
    const { signal } = new AbortController();
    await shelves.bob!.sourcePage(sharedBookId("alice", bookId), 1, true, signal);
    expect(drawn).toHaveBeenCalledExactlyOnceWith(bookId, 1, true, signal);
  });

  it("should not say on the owner's shelf that a Fix would read a PDF better while they share it with someone", async () => {
    const bookId = await addBook("alice", "Walden");
    const [book] = await libraries.alice!.list();
    vi.spyOn(libraries.alice!, "list").mockResolvedValue([{ ...book!, oldReading: true }]);
    expect((await shelves.alice!.list())[0]?.oldReading).toBe(true);
    // A Fix is refused once that reader has a place or notes in the book, so the shelf offers none.
    await shares.add("alice", bookId, "bob");
    expect((await shelves.alice!.list())[0]?.oldReading).toBeUndefined();
    await shares.remove("alice", bookId, "bob");
    expect((await shelves.alice!.list())[0]?.oldReading).toBe(true);
  });

  it("should keep the recipient's place in the new text once the owner's book is read again", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "bob");
    const id = sharedBookId("alice", bookId);
    expect(await libraries.alice!.readAgain(bookId, async () => parsed("Dune"))).toBe("read");
    const textVersion = (await shelves.bob!.detail(id))?.textVersion;
    expect(textVersion).toBeDefined();
    expect((await shelves.bob!.list())[0]?.textVersion).toBe(textVersion);
    expect(await shelves.bob!.setProgress(id, "c1", "c1-b0", 3, null)).toBe("text_changed");
    expect(await shelves.bob!.setProgress(id, "c1", "c1-b0", 3, textVersion)).toMatchObject({ blockId: "c1-b0", offset: 3 });
  });

  it("should keep the recipient's place and notes to the recipient, and the owner's book untouched", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "bob");
    const id = sharedBookId("alice", bookId);

    expect(await shelves.bob!.setProgress(id, "c1", "c1-b0", 3)).toMatchObject({ chapterId: "c1", blockId: "c1-b0", offset: 3 });
    expect(await shelves.bob!.setProgress(id, "c1", "no-such-block", 0)).toBeNull();
    expect(await shelves.bob!.setReadingStatus(id, "finished")).toBe("finished");
    expect(await shelves.bob!.changeNotes(id, { kind: "put", note: { id: "n1", chapterId: "c1", blockId: "c1-b0", quote: "text", mode: "simple", lang: "bn" }, before: null })).toBe(true);

    expect((await shelves.bob!.detail(id))?.progress).toMatchObject({ offset: 3 });
    expect(await shelves.bob!.notes(id)).toHaveLength(1);
    expect((await shelves.alice!.detail(bookId))?.progress).toBeNull();
    expect((await shelves.alice!.detail(bookId))?.readingStatus).toBe("reading");
    expect(await shelves.alice!.notes(bookId)).toEqual([]);
    expect(await store.list(`profiles/alice/books/${bookId}/`).then((objects) => objects.map((object) => object.key).filter((key) => /progress|notes/.test(key)))).toEqual([]);
  });

  it("should refuse every tampered id and every other reader, with nothing read and nothing written", async () => {
    const bookId = await addBook("alice", "Dune");
    const other = await addBook("alice", "Emma");
    const carols = await addBook("carol", "Ulysses");
    await shares.add("alice", bookId, "bob");
    const before = (await store.list("")).map((object) => object.key).sort();

    const refused = [
      // Another owner's prefix on a book that is not shared, or the right owner with a book that is not shared.
      sharedBookId("carol", carols),
      sharedBookId("carol", bookId),
      sharedBookId("alice", other),
      sharedBookId("alice", "no-such-book"),
      // Malformed.
      `${sharedBookId("alice", bookId)}--x`,
      `alice--${bookId}/../${other}`,
      `alice--${bookId}`.toUpperCase(),
      `alice--`,
      `--${bookId}`,
      `alice--${"x".repeat(5000)}`,
    ];
    for (const id of refused) {
      const label = id.slice(0, 60);
      expect([label, await shelves.bob!.detail(id)]).toEqual([label, null]);
      expect([label, await shelves.bob!.book(id)]).toEqual([label, null]);
      expect([label, await shelves.bob!.cover(id)]).toEqual([label, null]);
      expect([label, await shelves.bob!.figure(id, "a.png")]).toEqual([label, null]);
      expect([label, await shelves.bob!.sourcePage(id, 1)]).toEqual([label, null]);
      expect([label, await shelves.bob!.notes(id)]).toEqual([label, null]);
      expect([label, await shelves.bob!.setProgress(id, "c1", "c1-b0", 0)]).toEqual([label, null]);
      expect([label, await shelves.bob!.setReadingStatus(id, "finished")]).toEqual([label, null]);
      expect([label, await shelves.bob!.changeNotes(id, { kind: "remove", id: "n1" })]).toEqual([label, false]);
      expect([label, await shelves.bob!.pdf(id)]).toEqual([label, null]);
      expect([label, await shelves.bob!.update(id, { title: "x" })]).toEqual([label, false]);
      expect([label, await shelves.bob!.remove(id)]).toEqual([label, false]);
      await shelves.bob!.writeCache(id, CACHE_KEY, { text: "x" });
    }
    // Carol, with no share, reads nothing of the book shared with Bob.
    const shared = sharedBookId("alice", bookId);
    expect(await shelves.carol!.detail(shared)).toBeNull();
    expect(await shelves.carol!.book(shared)).toBeNull();
    expect(await shelves.carol!.notes(shared)).toBeNull();
    expect(await shelves.carol!.readCache(shared, CACHE_KEY)).toBeNull();

    expect((await store.list("")).map((object) => object.key).sort()).toEqual(before);
    expect((await shares.list()).map((share) => [share.ownerId, share.bookId, share.recipientId])).toEqual([["alice", bookId, "bob"]]);
  });

  it("should refuse a cache entry that is not a hash, so no key can name a path", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "bob");
    const id = sharedBookId("alice", bookId);
    const before = (await store.list("")).map((object) => object.key).sort();

    await shelves.bob!.writeCache(id, "../../../escape", { text: "x" });
    await shelves.bob!.writeCache(id, "answer", { text: "x" });
    expect(await shelves.bob!.readCache(id, "../../notes")).toBeNull();
    expect((await store.list("")).map((object) => object.key).sort()).toEqual(before);

    await shelves.bob!.writeCache(id, CACHE_KEY, { text: "kept" });
    expect(await shelves.bob!.readCache(id, CACHE_KEY)).toEqual({ text: "kept" });
    expect(await shelves.carol!.readCache(id, CACHE_KEY)).toBeNull();
  });

  it("should keep a replaced place, and the words it is known by, to the reader whose it was", async () => {
    const book = parsed("Dune");
    const long = (id: string, word: string) => ({ id, type: "paragraph" as const, text: `${word} `.repeat(600), page: 1 });
    const bookId = await addBook("alice", "Dune", { ...book, chapters: [{ ...book.chapters[0]!, blocks: [long("b1", "sand"), long("b2", "spice")] }] });
    await shares.add("alice", bookId, "bob");
    await shares.add("alice", bookId, "carol");
    const id = sharedBookId("alice", bookId);
    // Bob reads on elsewhere, and a page of his that never saw it saves over it. So does Alice, in her own book.
    for (const [shelf, theirs] of [[shelves.bob!, id], [shelves.alice!, bookId]] as const) {
      await shelf.setProgress(theirs, "c1", "b2", 0, null, { known: null, mark: "laptop" });
      expect(await shelf.setProgress(theirs, "c1", "b1", 0, null, { known: null, mark: "phone" })).toMatchObject({ left: { blockId: "b2", quote: expect.stringMatching(/^spice spice/) } });
    }
    // Bob's words are in his own answers and his own file, and nowhere else.
    expect(await shelves.carol!.setProgress(id, "c1", "b1", 0, null, { known: null, mark: "tablet" })).not.toHaveProperty("left");
    await shelves.alice!.setProgress(bookId, "c1", "b1", 0, null, { settled: (await shelves.alice!.detail(bookId))!.progress!.left!.at });
    expect(JSON.stringify([await shelves.alice!.detail(bookId), await shelves.alice!.list(), await shelves.carol!.detail(id), await shelves.carol!.list()])).not.toContain("spice");
    const holding = [];
    for (const { key } of await store.list("profiles/")) if (key.endsWith(".json") && String(await store.read(key)).includes('"quote":"spice')) holding.push(key);
    expect(holding).toEqual([`profiles/bob/shared/${id}/progress.json`]);
    // The other way round.
    await shelves.alice!.setProgress(bookId, "c1", "b2", 0, null, { known: null, mark: "laptop" });
    await shelves.alice!.setProgress(bookId, "c1", "b1", 0, null, { known: null, mark: "phone" });
    expect(await shelves.bob!.setProgress(id, "c1", "b1", 5, null, { settled: (await shelves.bob!.detail(id))!.progress!.left!.at })).not.toHaveProperty("left");

    // Alice still has hers: Bob is done with his only, and neither he nor Carol is shown it.
    expect((await shelves.alice!.detail(bookId))?.progress?.left).toMatchObject({ blockId: "b2" });
    for (const reader of ["bob", "carol"]) {
      const shown = [await shelves[reader]!.detail(id), await shelves[reader]!.list()];
      expect(JSON.stringify(shown)).toContain('"blockId":"b1"');
      expect(JSON.stringify(shown)).not.toContain("spice");
    }
  });

  it("should take access away when the share ends, keep what the recipient kept, and give it back when shared again", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "bob");
    const id = sharedBookId("alice", bookId);
    await shelves.bob!.setProgress(id, "c1", "c1-b0", 2);

    expect(await shares.remove("alice", bookId, "bob")).toBe(true);
    expect(await shares.remove("alice", bookId, "bob")).toBe(false);
    expect(await shelves.bob!.list()).toEqual([]);
    expect(await shelves.bob!.detail(id)).toBeNull();
    expect(await shelves.bob!.book(id)).toBeNull();
    expect(await shelves.bob!.notes(id)).toBeNull();
    expect(await shelves.bob!.setProgress(id, "c1", "c1-b0", 5)).toBeNull();
    expect(await shelves.alice!.detail(bookId)).not.toBeNull();

    await shares.add("alice", bookId, "bob");
    expect((await shelves.bob!.detail(id))?.progress).toMatchObject({ offset: 2 });
  });

  it("should hide a shared book when its owner's profile is gone, even though the share is still recorded", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "bob");
    existing.delete("alice");

    expect(await shelves.bob!.list()).toEqual([]);
    expect(await shelves.bob!.detail(sharedBookId("alice", bookId))).toBeNull();
    expect(await shelves.bob!.book(sharedBookId("alice", bookId))).toBeNull();
  });

  it("should not let a share to oneself open the book through a shared id", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "alice");
    const id = sharedBookId("alice", bookId);

    expect(await shelves.alice!.detail(id)).toBeNull();
    expect(await shelves.alice!.pdf(id)).toBeNull();
    expect(await shelves.alice!.setProgress(id, "c1", "c1-b0", 1)).toBeNull();
  });

  it("should only take the book off the recipient's shelf when they remove it, and drop the shares when the owner does", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "bob");
    await shares.add("alice", bookId, "carol");
    const id = sharedBookId("alice", bookId);
    await shelves.bob!.setProgress(id, "c1", "c1-b0", 1);

    expect(await shelves.bob!.remove(id)).toBe(true);
    expect(await shelves.alice!.detail(bookId)).not.toBeNull();
    expect((await shelves.carol!.detail(id))?.title).toBe("Dune");
    expect(await shelves.bob!.remove(id)).toBe(false);

    expect(await shelves.alice!.remove(bookId)).toBe(true);
    expect(await shares.list()).toEqual([]);
    expect(await shelves.carol!.detail(id)).toBeNull();
    // What Bob kept of the book goes with it.
    expect(await store.list("profiles/bob/shared/")).toEqual([]);
  });

  it("should keep the first date when a book is shared again with the same reader, and keep shares across a restart", async () => {
    const bookId = await addBook("alice", "Dune");
    await shares.add("alice", bookId, "bob");
    const [first] = await shares.list();
    await shares.add("alice", bookId, "bob");
    expect(await shares.list()).toEqual([first]);

    const restarted = createShares(store);
    expect(await restarted.find("alice", bookId, "bob")).toEqual(first);
    expect(await restarted.find("alice", bookId, "carol")).toBeNull();
    expect(await restarted.find("bob", bookId, "alice")).toBeNull();
  });

  it("should give a share its first date and place back when it ends and begins again within minutes, and a new date after that", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-01T10:00:00.000Z") });
    try {
      const bookId = await addBook("alice", "Dune");
      await shares.add("alice", bookId, "bob");
      vi.setSystemTime(new Date("2026-03-02T10:00:00.000Z"));
      await shares.add("alice", bookId, "carol");

      // A slip of the finger on Sharing, and its Undo a few seconds later.
      vi.setSystemTime(new Date("2026-03-09T10:00:00.000Z"));
      await shares.remove("alice", bookId, "bob");
      vi.setSystemTime(new Date("2026-03-09T10:00:08.000Z"));
      await shares.add("alice", bookId, "bob");
      expect((await shares.find("alice", bookId, "bob"))?.sharedAt).toBe("2026-03-01T10:00:00.000Z");
      // The shelf goes by the same date, so the book stays where it stood on it.
      expect((await shelves.bob!.list()).map((book) => book.addedAt)).toEqual(["2026-03-01T10:00:00.000Z"]);
      // And the owner sees the two in the order the book was shared with them, as before.
      expect((await shares.list()).map((share) => share.recipientId)).toEqual(["bob", "carol"]);

      await shares.remove("alice", bookId, "bob");
      vi.setSystemTime(new Date("2026-03-09T11:00:00.000Z"));
      await shares.add("alice", bookId, "bob");
      expect((await shares.find("alice", bookId, "bob"))?.sharedAt).toBe("2026-03-09T11:00:00.000Z");
    } finally {
      vi.useRealTimers();
    }
  });

  it("should end every share from or to a removed profile, and clear what others kept of its books", async () => {
    const dune = await addBook("alice", "Dune");
    const emma = await addBook("carol", "Emma");
    await shares.add("alice", dune, "bob");
    await shares.add("alice", dune, "carol");
    await shares.add("carol", emma, "alice");
    await shelves.bob!.setProgress(sharedBookId("alice", dune), "c1", "c1-b0", 1);
    await shelves.carol!.setProgress(sharedBookId("alice", dune), "c1", "c1-b0", 1);

    await shares.forgetProfile("alice");

    expect((await shares.list()).map((share) => [share.ownerId, share.recipientId])).toEqual([]);
    expect(await store.list("profiles/bob/shared/")).toEqual([]);
    expect(await store.list("profiles/carol/shared/")).toEqual([]);
    // Books of the others are theirs still.
    expect((await libraries.carol!.detail(emma))?.title).toBe("Emma");
  });

  it("should not read shares.json as empty when it is damaged, nor write over it", async () => {
    await store.write("shares.json", "{ not json");
    const bookId = await addBook("alice", "Dune");

    await expect(shares.list()).rejects.toThrow(/damaged/);
    await expect(shares.add("alice", bookId, "bob")).rejects.toThrow(/damaged/);
    await expect(shelves.bob!.list()).rejects.toThrow(/damaged/);
    expect((await store.read("shares.json"))?.toString()).toBe("{ not json");
  });
});
