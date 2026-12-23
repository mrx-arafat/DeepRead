import { describe, expect, it } from "vitest";
import type { Chapter } from "../../shared/types.ts";
import { blockInHash, linkBookId, ownBookId, passageHref, resolvePassage } from "./passageLink.ts";

const chapter: Chapter = {
  id: "c2", title: "Two", startPage: 1, endPage: 1,
  blocks: [
    { id: "c2-b0", type: "paragraph", text: "A passage.", page: 1 },
    { id: "c2-b1", type: "paragraph", text: "Running head", page: 1, hidden: true },
  ],
};

describe("passage links", () => {
  it("should resolve a link to the block the chapter still shows, and to nothing otherwise", () => {
    const href = passageHref("dune-1a2b", "c2", "c2-b0");
    expect(href).toBe("/book/dune-1a2b/c2#c2-b0");
    expect(resolvePassage(chapter, blockInHash(href.slice(href.indexOf("#")))!)).toEqual({ chapterId: "c2", blockId: "c2-b0", offset: 0, matchLength: 10 });
    expect(resolvePassage(chapter, "c2-b1")).toBeNull();
    expect(resolvePassage(chapter, "c9-b9")).toBeNull();
  });

  it("should name the owner in a copied link, and give the owner their own book back", () => {
    expect(linkBookId("dune-1a2b", "alice")).toBe("alice--dune-1a2b");
    expect(linkBookId("alice--dune-1a2b", "bob")).toBe("alice--dune-1a2b");
    expect(linkBookId("dune-1a2b", null)).toBe("dune-1a2b");
    expect(ownBookId("alice--dune-1a2b", "alice")).toBe("dune-1a2b");
    expect(ownBookId("alice--dune-1a2b", "bob")).toBeNull();
  });
});
