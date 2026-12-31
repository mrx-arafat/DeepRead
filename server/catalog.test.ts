import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiError, BookDetail, Note, ParsedBook } from "../shared/types.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import { allowedAddress, fetchBook } from "./catalog-fetch.ts";
import type { AppDeps } from "./deps.ts";
import { createLibrary } from "./library.ts";

const WILLOWS: ParsedBook = {
  title: "The Willows",
  author: "Algernon Blackwood",
  pageCount: 1,
  chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [{ id: "c1-b1", type: "paragraph", text: "River.", page: 1 }] }],
  warnings: [],
};
const WILLOWS_FILE = Buffer.from(`PK\u0003\u0004\n${JSON.stringify(WILLOWS)}`);

describe("free classics", () => {
  let dataDir = "";
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(dataDir, { recursive: true, force: true });
  });

  /** One library without profiles, and a source that hands over The Willows whatever it is asked for. */
  async function openShelf() {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-classics-"));
    const fetched = vi.fn(async () => new Uint8Array(WILLOWS_FILE));
    const library = createLibrary(dataDir);
    const app = createApp({
      library,
      parsePdf: async () => { throw new Error("not a PDF"); },
      parseEpub: async (path) => ({ ...(JSON.parse((await readFile(path, "utf8")).split("\n")[1]!) as ParsedBook), epubCover: null }),
      renderCover: async () => null,
      fetchBook: fetched,
    } as Partial<AppDeps> as AppDeps);
    return { app, library, fetched };
  }

  it("should go only to the allowed hosts over https", () => {
    expect(allowedAddress(new URL("https://www.gutenberg.org/ebooks/375.epub3.images"))).toBe(true);
    for (const address of [
      "http://www.gutenberg.org/a",
      "https://www.gutenberg.org.evil.test/a",
      "https://evilgutenberg.org/a",
      "https://www.gutenberg.org@evil.test/a",
      "https://www.gutenberg.org:8443/a",
      "https://127.0.0.1/a",
    ]) {
      expect(allowedAddress(new URL(address)), address).toBe(false);
    }
  });

  it("should not follow a redirect that leads elsewhere", async () => {
    const request = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.test/book.epub" } }));
    await expect(fetchBook("https://www.gutenberg.org/ebooks/375.epub3.images", request)).rejects.toThrow("refused address");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("should put a classic on the shelf as an upload would, once", async () => {
    const { app, fetched } = await openShelf();
    const add = () => app.request("/api/books/catalog/11438", { method: "POST" });

    const first = await add();
    expect(first.status).toBe(201);
    const added = (await first.json()) as BookDetail;
    expect(added.title).toBe("The Willows");
    // The free classics window marks the books already on the shelf by this number.
    expect(added.catalogId).toBe("11438");
    expect((await add()).status).toBe(200);
    expect(fetched).toHaveBeenCalledExactlyOnceWith("https://www.gutenberg.org/ebooks/11438.epub3.images");
    expect((await app.request("/api/books/catalog/not-a-number", { method: "POST" })).status).toBe(404);
    const other = await app.request("/api/books", { method: "POST", headers: { "x-deepread-reader": "someone-else" } });
    expect(other.status).toBe(409);
  });

  it("should keep a book from a source that is no longer offered, with its notes and its download", async () => {
    const { app, library } = await openShelf();
    const uploadPath = join(dataDir, "willows.epub");
    await writeFile(uploadPath, WILLOWS_FILE);
    const { id } = await library.add({ uploadPath, sha256: "ab".repeat(32), parsed: WILLOWS, sourceFormat: "epub", cover: null, catalogId: "zlib:12345:abcdef" });
    const note: Note = { id: "n1", chapterId: "c1", blockId: "c1-b1", quote: "River.", mode: "word", lang: "bn" };
    const kept = await app.request(`/api/books/${id}/notes/n1`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ note, before: null }) });
    expect(kept.status).toBe(204);

    const read = async (path: string) => (await app.request(path)).json();
    expect(await read("/api/books")).toMatchObject([{ id, catalogId: "zlib:12345:abcdef" }]);
    expect(await read(`/api/books/${id}`)).toMatchObject({ id, title: "The Willows" });
    expect(await read(`/api/books/${id}/chapters/c1`)).toMatchObject({ blocks: [{ text: "River." }] });
    expect(await read(`/api/books/${id}/notes`)).toMatchObject([note]);
    const download = await app.request(`/api/books/${id}/export.epub`);
    expect([download.status, Buffer.from(await download.arrayBuffer()).subarray(0, 2).toString()]).toEqual([200, "PK"]);

    // The source itself is gone: a window opened before that is told so, and nothing is fetched.
    const again = await app.request("/api/books/from/zlib/12345%3Aabcdef", { method: "POST" });
    expect([again.status, ((await again.json()) as ApiError).error]).toEqual([404, "unknown_source"]);
  });

  it("should fetch and add nothing from the Collections once someone else is signed in", async () => {
    const { app, library, fetched } = await openShelf();
    const looked = vi.spyOn(library, "findByCatalogId");
    const network = vi.fn(async () => { throw new Error("no network in tests"); });
    vi.stubGlobal("fetch", network);
    const add = async (path: string, reader: string) => {
      const answer = await app.request(path, { method: "POST", headers: { "x-deepread-reader": reader } });
      return [answer.status, ((await answer.json()) as Partial<ApiError>).error];
    };

    const roads = ["/api/books/catalog/11438", "/api/books/from/archive/willows"];
    expect(await Promise.all(roads.map((road) => add(road, "someone-else")))).toEqual([[409, "reader_changed"], [409, "reader_changed"]]);
    for (const asked of [looked, fetched, network]) expect(asked).not.toHaveBeenCalled();
    expect(await library.list()).toEqual([]);
    // Without profiles the one reader goes by this name.
    expect(await add(roads[0]!, "single")).toEqual([201, undefined]);
  });

  it("should tell a library that refuses its sign-in from one that does not answer, and the admin which setting it is", async () => {
    vi.stubEnv("DEEPREAD_OPDS_SOURCES", JSON.stringify([{ name: "city", displayName: "City Library", url: "https://books.example/opds/", searchPath: "?q={query}" }]));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // The sources are read from the settings once, when the routes are first made.
    vi.resetModules();
    const { collectionsRoutes } = await import("./routes-books.ts");
    const said = async (status: number, admin: boolean) => {
      vi.stubGlobal("fetch", async () => new Response("", { status }));
      const app = new Hono<AppEnv>();
      app.use(async (c, next) => {
        c.set("session", { actor: { admin } } as AppEnv["Variables"]["session"]);
        await next();
      });
      app.route("/", collectionsRoutes());
      return ((await (await app.request("/collections/city/search?q=emma")).json()) as ApiError).message;
    };
    expect(await said(401, false)).toBe("City Library needs its sign-in checked by whoever runs DeepRead.");
    expect(await said(403, true)).toBe('City Library refused its sign-in. Check the username and password of "city" in DEEPREAD_OPDS_SOURCES.');
    expect(await said(500, true)).toBe("City Library did not answer. Try again in a moment.");
  });
});
