import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { BookSummary } from "../../shared/types.ts";
import { BookRow, type Mode } from "./BookRow.tsx";

vi.mock("wouter", async () => {
  const { createElement } = await import("react");
  return { Link: ({ href, children }: { href: string; children: React.ReactNode }) => createElement("a", { href }, children) };
});

const book: BookSummary = {
  id: "book-one",
  title: "Book One",
  author: null,
  pageCount: 10,
  chapterCount: 1,
  wordCount: 1000,
  addedAt: "2026-01-01T00:00:00.000Z",
  progress: null,
  readingStatus: "saved",
  hasCover: false,
};

function render(pending: string | null, status: BookSummary["readingStatus"], review?: BookSummary["review"], mode: Mode = "view", rereading = false, tag?: string): string {
  return renderToStaticMarkup(createElement(BookRow, {
    book: { ...book, readingStatus: status, review },
    mode,
    pending,
    deleteError: null,
    rereading,
    tag,
    focusLink: false,
    focusMenu: false,
    readerId: null,
    onMode: () => {},
    onCoverChange: async () => {},
    onCoverReset: async () => {},
    onPin: () => {},
    onStatus: () => {},
    onSave: async () => {},
    onRemove: async () => {},
    onReadAgain: async () => {},
    onRetry: async () => {},
  }));
}

describe("BookRow reading status", () => {
  it("should expose the manual status alongside the existing book actions", () => {
    const html = render(null, "saved");
    expect(html).toContain("Reading status for Book One");
    expect(html).toContain('<option value="saved" selected="">Saved for later</option>');
    expect(html).toContain("More actions for Book One");
  });

  it("asks before the text is read again, saying only how long it takes and what is translated again, and shows that it is under way", () => {
    const question = render(null, "reading", undefined, "again");
    // The menu's line said what a Fix does and what stays one press before: the question does not say it twice.
    expect(question).toContain(">Read the PDF again?</p>");
    expect(question).toContain("It takes a minute or two. Changed paragraphs are translated again.");
    expect(question).not.toContain("Your place and notes stay");
    expect(question).toContain("Not now");
    const under = render(null, "reading", undefined, "view", true);
    expect(under).toContain("Fixing the text...");
    expect(under).toMatch(/aria-label="More actions for Book One"[^>]*disabled/);
  });

  it("wears the mark of the library's notice, and says in its words that the PDF is being read", () => {
    const marked = render(null, "reading", undefined, "view", false, "Added before");
    expect(marked).toContain('<span class="shelf-tag">Added before</span>');
    // "New" beside it would say the opposite.
    expect(marked).not.toContain(">New<");
    const under = render(null, "reading", undefined, "view", true, "Reading the PDF again");
    expect(under).toContain('<span class="shelf-meta-lead">Reading the PDF again</span>');
    expect(under).not.toContain("shelf-tag");
    // Fixed from its own menu while the notice only offers, or after a run left it alone.
    for (const mark of ["Added before", "Left as it was"]) {
      const alone = render(null, "reading", undefined, "view", true, mark);
      expect(alone).toContain('<span class="shelf-meta-lead">Fixing the text...</span>');
      expect(alone).not.toContain(mark);
    }
  });

  it("shows the progress of a review on the shelf", () => {
    expect(render(null, "reading", { state: "running", done: 12, total: 40 })).toContain("Checking text, 12 of 40");
  });

  it("offers to check the text again when a check did not finish", () => {
    const html = render(null, "reading", { state: "failed", done: 2, total: 5, error: "Only the admin reads this" });
    expect(html).toContain("Text check failed.");
    expect(html).toContain("Try again");
    expect(html).not.toContain("Only the admin reads this");
  });

  it("should prevent another change while a book write is pending", () => {
    const html = render("book-one", "finished");
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(html).toContain('<option value="finished" selected="">Finished</option>');
  });
});
