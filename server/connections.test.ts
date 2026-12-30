import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CONNECTIONS } from "../shared/connections.ts";
import type { SavedPassages } from "../shared/connections.ts";
import type { Block, ConnectedPassage, Connection, Note, ParsedBook } from "../shared/types.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import { createLibrary } from "./library.ts";
import type { Library } from "./library.ts";
import { savedInShelf } from "./routes-connections.ts";
import { createShares, readerShelf, sharedBookId } from "./shares.ts";
import { createLocalStore, scopedStore } from "./storage.ts";

const PROPHET: ConnectedPassage = {
  bookId: "the-prophet-12345678",
  bookTitle: "The Prophet",
  chapterId: "c20",
  chapterTitle: "On Talking",
  blockId: "c20-b2",
  offset: 77,
  quote: "And when you can no longer dwell in the solitude of your heart you live in your lips",
};
const WALDEN: ConnectedPassage = {
  bookId: "mina-bbbbbb--walden-87654321",
  bookTitle: "Walden",
  chapterId: "c6",
  chapterTitle: "Solitude",
  blockId: "c6-b12",
  offset: 128,
  quote: "I never found the companion that was so companionable as solitude.",
};
const connection = (id: string, extra: Partial<Connection> = {}): Connection => ({
  id, ends: [PROPHET, WALDEN], why: "The same idea from two sides.", madeAt: "2026-12-27T10:00:00.000Z", ...extra,
});

const unused = async (): Promise<never> => {
  throw new Error("not asked for here");
};

let dataDir: string;
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "deepread-connections-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dataDir, { recursive: true, force: true });
});

describe("the passages a reader connects", () => {
  let app: Hono<AppEnv>;
  /** DeepRead starting (again) on the same data folder. */
  const start = (): void => {
    app = createApp({
      library: createLibrary(dataDir),
      parsePdf: unused,
      renderCover: unused,
      quickTranslate: unused,
      llm: { streamText: unused, model: () => "none", status: unused, ensureStatus: unused, statusFor: unused, for: unused, answerer: () => null, choose: unused, close() {} } as never,
    });
  };
  const connections = async (): Promise<Connection[]> => (await (await app.request("/api/connections")).json()) as Connection[];
  const put = (body: unknown, id = (body as Connection).id) =>
    app.request(`/api/connections/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const file = () => join(dataDir, "connections.json");
  beforeEach(start);

  it("should keep connections one at a time, across a restart, change a thought and let one go", async () => {
    expect(await connections()).toEqual([]);
    const other = connection("k2", { ends: [PROPHET, { ...WALDEN, blockId: "c6-b13", offset: 0 }] });
    delete other.why;
    expect((await put(connection("k1"))).status).toBe(204);
    expect((await put(other)).status).toBe(204);
    expect((await put(connection("k1", { why: "A better thought." }))).status).toBe(204);
    start();
    // A changed thought leaves the connection where it was in the list.
    expect(await connections()).toEqual([connection("k1", { why: "A better thought." }), other]);

    const remove = () => app.request("/api/connections/k1", { method: "DELETE" });
    expect((await remove()).status).toBe(204);
    // Removed already, on another device: that is what was asked for.
    expect((await remove()).status).toBe(204);
    start();
    expect(await connections()).toEqual([other]);
  });

  it("should hold two passages connected once, whichever of the two came first", async () => {
    await put(connection("phone"));
    await put(connection("laptop", { ends: [WALDEN, PROPHET] }));
    expect((await connections()).map(({ id }) => id)).toEqual(["laptop"]);
  });

  it("should refuse what is not a connection, and keep nothing of it", async () => {
    const refused: unknown[] = [
      { ...connection("k1"), ends: [PROPHET] },
      { ...connection("k1"), ends: [PROPHET, PROPHET] },
      { ...connection("k1"), ends: [PROPHET, { ...WALDEN, bookId: "../secrets" }] },
      { ...connection("k1"), ends: [PROPHET, { ...WALDEN, quote: "" }] },
      { ...connection("k1"), ends: [PROPHET, { ...WALDEN, offset: -1 }] },
      { ...connection("k1"), ends: [PROPHET, { ...WALDEN, more: true }] },
      { ...connection("k1"), why: "a".repeat(1_001) },
      { ...connection("k1"), madeAt: "yesterday" },
      { ...connection("k1"), more: true },
    ];
    for (const body of refused) expect((await put(body)).status).toBe(400);
    expect((await put(connection("k1"), "another-id")).status).toBe(400);
    expect(await connections()).toEqual([]);
  });

  it("should take the two longest passages a note can hold, in any script", async () => {
    const long = (passage: ConnectedPassage): ConnectedPassage => ({ ...passage, quote: "ক".repeat(5_000) });
    expect((await put(connection("k1", { ends: [long(PROPHET), long(WALDEN)], why: "ভ".repeat(1_000) }))).status).toBe(204);
  });

  it("should say the list is full rather than drop a connection", async () => {
    const full = Array.from({ length: MAX_CONNECTIONS }, (_, at) => connection(`k${at}`, { ends: [PROPHET, { ...WALDEN, offset: at }] }));
    await writeFile(file(), JSON.stringify(full));
    const response = await put(connection("one-more", { ends: [PROPHET, { ...WALDEN, offset: MAX_CONNECTIONS }] }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "connections_full" });
    expect(await connections()).toHaveLength(MAX_CONNECTIONS);
  });

  it("should give, take and remove connections only for the reader the request names", async () => {
    await put(connection("k1"));
    const asked = (reader: string, path: string, method: string) => app.request(`/api/connections${path}`, { method, headers: { "x-deepread-reader": reader } });
    for (const [path, method] of [["", "GET"], ["/k1", "DELETE"]] as const) {
      const refused = await asked("someone-else", path, method);
      expect([refused.status, await refused.json()]).toMatchObject([409, { error: "reader_changed" }]);
    }
    expect(await connections()).toEqual([connection("k1")]);
    expect((await asked("single", "/k1", "DELETE")).status).toBe(204);
  });

  it("should find a passage again when its book was read again while the connection waited", async () => {
    const uploadPath = join(dataDir, "walks.pdf");
    await writeFile(uploadPath, "%PDF-1.4 walks");
    const blocks: Block[] = [
      { id: "c1-b1", type: "paragraph", page: 1, text: "It seemed as powerful to the walkers as the hills." },
      { id: "c1-b2", type: "paragraph", page: 1, text: "They went home by the long road." },
      { id: "c1-b3", type: "paragraph", page: 1, text: "And there they slept." },
    ];
    const { id: bookId } = await createLibrary(dataDir).add({ uploadPath, sha256: "ab".repeat(32), cover: null, parsed: { title: "Walks", author: null, pageCount: 1, warnings: [], chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks }] } });
    const end = (blockId: string, offset: number, quote: string): ConnectedPassage => ({ bookId, bookTitle: "Walks", chapterId: "c1", chapterTitle: "One", blockId, offset, quote });
    // It runs on into the next paragraph, and is where it was.
    const right = end("c1-b2", 10, "home by the long road.\nAnd there");
    await put(connection("k1", { ends: [end("c1-b3", 0, "power\nful to the walkers"), right] }));
    // The other book is not on the shelf.
    await put(connection("k2", { ends: [right, WALDEN] }));
    expect((await connections()).map(({ ends }) => ends)).toEqual([[end("c1-b1", 13, "powerful to the walkers"), right], [right, WALDEN]]);
  });

  it("should never write over a list it could not read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await writeFile(file(), "[{");
    expect((await app.request("/api/connections")).status).toBe(500);
    expect((await put(connection("k1"))).status).toBe(500);
    expect(await readFile(file(), "utf8")).toBe("[{");
  });
});

describe("the saved passages a reader can connect to", () => {
  const parsed = (title: string): ParsedBook => ({
    title, author: null, pageCount: 1, warnings: [],
    chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [{ id: "c1-b0", type: "paragraph", text: `${title} text.`, page: 1 }] }],
  });
  const note = (id: string, extra: object): Note => ({ id, chapterId: "c1", blockId: "c1-b0", quote: "text", lang: "bn", ...extra }) as Note;
  const add = async (library: Library, title: string): Promise<string> => {
    const uploadPath = join(dataDir, `${title}.pdf`);
    await writeFile(uploadPath, `%PDF-1.4 ${title}`);
    return (await library.add({ uploadPath, sha256: createHash("sha256").update(title).digest("hex"), parsed: parsed(title), cover: null })).id;
  };
  const all = async (shelf: Library): Promise<SavedPassages["books"]> => {
    const books: SavedPassages["books"] = [];
    let after: string | null = null;
    do {
      // No time at all: every part still brings the reader some books further.
      const part: SavedPassages = await savedInShelf(shelf, after, undefined, 0);
      books.push(...part.books);
      after = part.next;
    } while (after !== null);
    return books;
  };

  it("should list what the reader saved in their own books and in those shared with them, until a share ends", async () => {
    const store = createLocalStore(dataDir);
    const shares = createShares(store);
    const libraryOf = (id: string): Library => createLibrary(dataDir, { store: scopedStore(store, `profiles/${id}/`), tempDir: join(dataDir, "tmp", id) });
    const [alice, bob] = [libraryOf("alice"), libraryOf("bob")];
    const dune = await add(alice, "Dune");
    const emma = await add(bob, "Emma");
    await add(bob, "Unmarked");
    await shares.add("alice", dune, "bob");
    const shelf = readerShelf(bob, "bob", {
      store,
      shares,
      libraryOf: (id) => (id === "alice" ? alice : null),
      profileOf: (id) => ({ id, name: id, avatar: { preset: "cat-rose", photo: null }, admin: false, badge: null }),
    });
    const shared = sharedBookId("alice", dune);

    const keep = (id: string, ...notes: Note[]) => Promise.all(notes.map((each) => shelf.changeNotes(id, { kind: "put", note: each, before: null })));
    // The owner's own highlight in the same book is not the reader's.
    await alice.changeNotes(dune, { kind: "put", note: note("hers", { mode: "highlight", color: "pink", offset: 0, quote: "Dune" }), before: null });
    await keep(shared, note("n1", { mode: "highlight", color: "yellow", offset: 5 }));
    await keep(emma, note("n2", { mode: "bookmark", offset: 0, quote: "Emma" }));
    // The same words highlighted and thought about are one passage.
    await keep(emma, note("n3", { mode: "highlight", color: "blue", offset: 0, quote: "Emma" }));
    // Only looked at, and a thought about the chapter as a whole: nothing to connect to.
    await keep(emma, note("n4", { mode: "simple", offset: 5 }), note("n5", { mode: "reflection", offset: 10, quote: "", text: "Slow." }));

    const found = await all(shelf);
    expect(found.map(({ bookId, bookTitle, passages }) => ({ bookId, bookTitle, passages })).sort((a, b) => a.bookTitle.localeCompare(b.bookTitle))).toEqual([
      { bookId: shared, bookTitle: "Dune", passages: [{ chapterId: "c1", chapterTitle: "One", blockId: "c1-b0", offset: 5, quote: "text" }] },
      { bookId: emma, bookTitle: "Emma", passages: [{ chapterId: "c1", chapterTitle: "One", blockId: "c1-b0", offset: 0, quote: "Emma" }] },
    ]);

    await shares.remove("alice", dune, "bob");
    expect((await all(shelf)).map(({ bookId }) => bookId)).toEqual([emma]);
  });
});
