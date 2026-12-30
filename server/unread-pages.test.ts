import { describe, expect, it } from "vitest";
import type { BookDiagnostics } from "../shared/diagnostics.ts";
import type { Chapter } from "../shared/types.ts";
import { lostPages } from "../shared/unread-pages.ts";

describe("lostPages", () => {
  it("should count a page as there when the old words ran over it, and not when it held nothing", () => {
    const chapter = (...unread: number[]): Chapter[] => [{ id: "c1", title: "One", startPage: 1, endPage: 5, blocks: [
      { id: "b1", type: "paragraph", text: "It runs from page 1 over page 2 to page 3.", page: 1 },
      ...unread.map((page) => ({ id: `u${page}`, type: "image" as const, text: "", page, unread: true as const })),
    ] }];
    const box = (page: number) => ({ page, x0: 0, y0: 0, x1: 1, y1: 1 });
    const diagnostics: BookDiagnostics = { version: 1, pages: [], blocks: { b1: { boxes: [box(1), box(2), box(3)], flags: [] } } };
    expect(lostPages(chapter(5), chapter(2, 4, 5), diagnostics)).toEqual([2]);
    // With no record of where the words stood, only a page known to have been missing may be missing again.
    expect(lostPages(chapter(5), chapter(2, 4, 5), null)).toEqual([2, 4]);
  });
});
