import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import type { BookSummary } from "../../shared/types.ts";
import type { StartedBook } from "./bookText.ts";
import { ContinueCard } from "./ContinueCard.tsx";

const book = (progress: Partial<StartedBook["progress"]> = {}, extra: Partial<Omit<BookSummary, "progress">> = {}): StartedBook => ({
  id: "book-7", title: "The Long Road", author: "A. Writer", pageCount: 100, chapterCount: 10, wordCount: 40_000, hasCover: false, readingStatus: "reading",
  addedAt: "2026-10-07T00:00:00Z",
  progress: { chapterId: "c4", chapterTitle: "Crossing the River", blockId: "c4-b2", offset: 5, updatedAt: "2026-10-08T00:00:00Z", percent: 35, ...progress },
  ...extra,
});
const draw = (started: StartedBook, compact = false) => renderToStaticMarkup(<Router ssrPath="/"><ContinueCard book={started} compact={compact} onContext={() => {}} /></Router>);

describe("ContinueCard", () => {
  it("should link to the book and show where the reader stopped, with the saved percentage", () => {
    const html = draw(book());
    expect(html).toContain('href="/book/book-7"');
    expect(html).toContain("Crossing the River");
    expect(html).toContain("The Long Road");
    expect(html).toContain("A. Writer");
    expect(html).toContain(">35%<");
    expect(html).toContain("width:35%");
    expect(html).toContain("left");
    expect(html).toContain("Where I left off");
  });

  it("should name the book to a screen reader on the Continue link", () => {
    expect(draw(book())).toContain("reading The Long Road");
  });

  it("should say the book is at its end rather than how much is left", () => {
    const html = draw(book({ percent: 100 }));
    expect(html).toContain(">100%<");
    expect(html).toContain("At end of book");
    expect(html).not.toContain("About");
  });

  it("should say it was just started when the saved place has no percentage yet", () => {
    const html = draw(book({ percent: 0 }));
    expect(html).toContain("Just started");
    expect(html).toContain("Crossing the River");
    expect(html).toContain("width:0%");
  });

  it("should leave out the author line when the book has none", () => {
    expect(draw(book({}, { author: null }))).not.toContain("continue-author");
  });

  it("should show only the chapter and the Continue link on a shelf of one book", () => {
    const html = draw(book(), true);
    expect(html).toContain("Crossing the River");
    expect(html).toContain('href="/book/book-7"');
    expect(html).not.toContain("35%");
    expect(html).not.toContain("A. Writer");
  });
});
