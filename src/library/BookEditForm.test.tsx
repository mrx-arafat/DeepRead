import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BookSummary } from "../../shared/types.ts";
import { BookEditForm } from "./BookEditForm.tsx";

const book: BookSummary = {
  id: "b1", title: "Heart of Darkness", author: "Joseph Conrad", pageCount: 88, chapterCount: 3, wordCount: 37910,
  addedAt: "2026-01-01T00:00:00.000Z", progress: null, readingStatus: "reading", hasCover: true,
};
const noop = async () => {};
const render = (extra: Partial<BookSummary> = {}) =>
  renderToStaticMarkup(<BookEditForm book={{ ...book, ...extra }} saving={false} onSave={noop} onCover={{ change: noop, reset: noop }} onClose={() => {}} />);

describe("BookEditForm cover", () => {
  it("should offer to choose a picture, with the book's cover beside it, before the title and author", () => {
    const html = render();
    expect(html).toContain("Choose a picture");
    expect(html).toContain('accept="image/png,image/jpeg,image/webp"');
    expect(html).toContain('class="cover"');
    expect(html.indexOf("Choose a picture")).toBeLessThan(html.indexOf("Title"));
  });

  it("should offer the way back only for a cover the reader chose, and say the picture's address changes with it", () => {
    expect(render()).not.toContain("Use the book&#x27;s own cover");
    const html = render({ coverAt: "2026-11-30T10:00:00.000Z" });
    expect(html).toContain("Use the book&#x27;s own cover");
    expect(html).toContain("/api/books/b1/cover?v=2026-11-30T10%3A00%3A00.000Z");
  });
});
