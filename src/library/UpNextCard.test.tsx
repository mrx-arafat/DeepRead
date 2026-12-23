import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import type { BookSummary } from "../../shared/types.ts";
import { UpNextCard } from "./UpNextCard.tsx";

const book: BookSummary = {
  id: "saved-1",
  title: "The Imitation of Christ",
  author: "Thomas a Kempis",
  pageCount: 180,
  chapterCount: 20,
  wordCount: 50_000,
  addedAt: "2026-10-07T00:00:00Z",
  progress: null,
  readingStatus: "saved",
  hasCover: false,
};

describe("UpNextCard", () => {
  it("links to the saved book with its label, title and author", () => {
    const html = renderToStaticMarkup(<Router ssrPath="/"><UpNextCard book={book} /></Router>);
    expect(html).toContain('href="/book/saved-1"');
    expect(html).toContain('aria-label="Open The Imitation of Christ"');
    expect(html).toContain("Up next");
    expect(html).toContain("The Imitation of Christ");
    expect(html).toContain("Thomas a Kempis");
  });
});
