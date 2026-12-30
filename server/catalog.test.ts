import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiError, BookDetail, ParsedBook } from "../shared/types.ts";
import { createApp } from "./app.ts";
import { allowedAddress, fetchBook } from "./catalog-fetch.ts";
import type { AppDeps } from "./deps.ts";
import { createLibrary } from "./library.ts";

describe("free classics", () => {
  let dataDir = "";
  afterEach(async () => {
    vi.unstubAllGlobals();
    await rm(dataDir, { recursive: true, force: true });
  });

  /** One library without profiles, and a source that hands over The Willows whatever it is asked for. */
  async function openShelf() {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-classics-"));
    const parsed: ParsedBook = {
      title: "The Willows",
      author: "Algernon Blackwood",
      pageCount: 1,
      chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [{ id: "c1-b1", type: "paragraph", text: "River.", page: 1 }] }],
      warnings: [],
    };
    const fetched = vi.fn(async () => new Uint8Array(Buffer.from(`PK\u0003\u0004\n${JSON.stringify(parsed)}`)));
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
});
