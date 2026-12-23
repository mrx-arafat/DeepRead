import { describe, expect, it } from "vitest";
import { parseQuery } from "../../shared/search.ts";
import type { Chapter } from "../../shared/types.ts";
import { searchOffline } from "./offlineSearch.ts";

const chapter = (id: string, text: string): Chapter => ({ id, title: id, startPage: 1, endPage: 1, blocks: [{ id: `${id}-b1`, type: "paragraph", text, page: 1 }] });
const summary = (id: string) => ({ id, title: id, startPage: 1, endPage: 1, kind: "body" as const, wordCount: 1 });

describe("searching without the server", () => {
  it("should use the server's query syntax on the chapters at hand and count the rest", async () => {
    const book = { id: "book", title: "Book", chapters: ["c1", "c2", "c3"].map(summary) };
    const found = await searchOffline(
      book,
      parseQuery('"old house" -red')!,
      (id) => (id === "c1" ? chapter(id, "The old house stood.") : undefined),
      (id) => (id === "c2" ? Promise.resolve(chapter(id, "A red old house.")) : Promise.reject(new Error("offline"))),
    );
    expect(found.results.map((result) => result.blockId)).toEqual(["c1-b1"]);
    expect(found.chapters).toEqual({ searched: 2, total: 3 });
  });
});
