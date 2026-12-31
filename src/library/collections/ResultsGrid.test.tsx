import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ShelfBook } from "./books.ts";
import { cardFrom, ResultsGrid } from "./ResultsGrid.tsx";
import type { Stretch } from "./Strip.tsx";

const book = (id: string, more: Partial<ShelfBook> = {}): ShelfBook => ({
  key: `archive:${id}`,
  source: "archive",
  id,
  title: `Book ${id}`,
  author: null,
  edition: null,
  summary: null,
  summaryBy: null,
  inside: null,
  tags: [],
  words: 0,
  sourceUrl: null,
  ...more,
});

describe("the grid of a source's answers", () => {
  it("should say of each book what it is, whose list it is in and whether the reader has it, with one stop for Tab", () => {
    const stretches: Stretch[] = [
      { key: "gutenberg?emma", name: "Project Gutenberg, 62 books", books: [book("a", { title: "Emma", author: "Jane Austen", edition: "Illustrated by Hugh Thomson" }), book("b")], tail: { kind: "more", words: "60 more", onMore: () => {} } },
      { key: "archive?emma", name: "Internet Archive, 1 book", books: [book("c", { title: "গীতাঞ্জলি" })], tail: { kind: "none" } },
    ];
    const html = renderToStaticMarkup(
      <ResultsGrid stretches={stretches} markOf={(each) => (each.id === "a" ? "have" : each.id === "c" ? "coming" : null)} top={0} back={null} onOpen={() => {}} onEnd={() => {}} onLeave={() => {}} />,
    );
    expect(html).toContain('aria-label="Emma, by Jane Austen, Illustrated by Hugh Thomson, in your library"');
    expect(html).toContain('aria-label="Book b"');
    expect(html).toContain('aria-label="গীতাঞ্জলি, being added"');
    // Only the Bangla title is marked: its letters need lines further apart on the drawn cover.
    expect(html.match(/data-script="bangla"[^>]*>[^<]*/g)?.map((title) => title.split(">")[1])).toEqual(["গীতাঞ্জলি"]);
    expect(html).toContain("<h3");
    expect(html).toContain("Project Gutenberg, 62 books");
    expect(html).toContain("Internet Archive, 1 book");
    expect(html).toContain("60 more");
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(2);
  });

  it("should move by the arrow keys across rows of different lengths", () => {
    // Three in a row, three in a row, then a new list with two.
    const spots = [0, 1, 2, 3, 4, 5, 6, 7].map((at) => ({ left: (at < 6 ? at % 3 : at - 6) * 100, top: at < 3 ? 0 : at < 6 ? 200 : 460 }));
    expect(cardFrom(spots, 1, "ArrowRight")).toBe(2);
    expect(cardFrom(spots, 7, "ArrowRight")).toBe(7);
    expect(cardFrom(spots, 0, "ArrowLeft")).toBe(0);
    expect(cardFrom(spots, 1, "ArrowDown")).toBe(4);
    expect(cardFrom(spots, 5, "ArrowDown")).toBe(7);
    expect(cardFrom(spots, 7, "ArrowDown")).toBe(7);
    expect(cardFrom(spots, 6, "ArrowUp")).toBe(3);
    expect(cardFrom(spots, 2, "ArrowUp")).toBe(2);
    expect(cardFrom(spots, 4, "Home")).toBe(0);
    expect(cardFrom(spots, 4, "End")).toBe(7);
    expect(cardFrom(spots, 4, "a")).toBeNull();
  });
});
