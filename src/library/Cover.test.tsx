import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BookSummary } from "../../shared/types.ts";
import { Cover } from "./Cover.tsx";
import { FIRST_COVERS, forgetCovers, readyCovers } from "./readyCovers.ts";

const book = (id: string, extra: Partial<BookSummary> = {}): BookSummary => ({
  id, title: id, author: null, pageCount: 100, chapterCount: 10, wordCount: 40_000, hasCover: true, readingStatus: "reading", addedAt: "2026-10-07T00:00:00Z", progress: null, ...extra,
});

describe("Cover", () => {
  afterEach(() => {
    forgetCovers();
    vi.unstubAllGlobals();
  });

  it("should ask for the first screen's covers early, and draw one that is here by then with no made cover before it", () => {
    const asked: { src: string; complete: boolean; naturalWidth: number }[] = [];
    vi.stubGlobal("Image", class {
      src = "";
      complete = false;
      naturalWidth = 0;
      constructor() {
        asked.push(this);
      }
    });
    const pinned = book("pinned", { pinnedAt: "2026-12-01T00:00:00Z", coverAt: "2026-12-02T00:00:00Z" });
    const saved = book("saved", { readingStatus: "saved" });
    const many = Array.from({ length: 200 }, (_, at) => book(`b${at}`));
    readyCovers([book("plain", { hasCover: false }), ...many, pinned, saved]);
    // The card's book, then the shelf's first in their order, of which one has no cover of its own.
    expect(asked.map((image) => image.src)).toEqual([
      "/api/books/saved/cover", "/api/books/pinned/cover?v=2026-12-02T00%3A00%3A00Z", ...many.slice(0, FIRST_COVERS - 2).map(({ id }) => `/api/books/${id}/cover`),
    ]);

    expect(renderToStaticMarkup(<Cover book={pinned} />)).toContain('data-picture="loading"');
    Object.assign(asked[1]!, { complete: true, naturalWidth: 600 });
    expect(renderToStaticMarkup(<Cover book={pinned} />)).toContain('data-picture="shown"');
    // Another picture on the same book is not the one that is here.
    expect(renderToStaticMarkup(<Cover book={{ ...pinned, coverAt: "2026-12-03T00:00:00Z" }} />)).toContain('data-picture="loading"');
    forgetCovers();
    expect(renderToStaticMarkup(<Cover book={pinned} />)).toContain('data-picture="loading"');
  });
});
