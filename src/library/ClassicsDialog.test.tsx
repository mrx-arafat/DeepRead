import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import { CATEGORIES, filterCategories, findClassic, matchesClassic } from "../../shared/catalog.ts";
import { classicArt } from "./classicArt.ts";
import { ClassicsDialog, intoClassic } from "./ClassicsDialog.tsx";

const draw = (owned?: ReadonlyMap<string, string>): string =>
  renderToStaticMarkup(
    <Router ssrPath="/">
      <ClassicsDialog onAdd={() => {}} onClose={() => {}} owned={owned} />
    </Router>,
  );

describe("catalog", () => {
  it("gives every classic a short plain summary and every category a subtitle", () => {
    for (const category of CATEGORIES) {
      expect(category.subtitle.trim().length).toBeGreaterThan(10);
      for (const book of category.books) {
        expect(book.summary.trim().length).toBeGreaterThan(20);
        expect(book.summary).not.toContain("\u2014");
      }
    }
  });

  it("matches titles, authors, contained stories, and multi-word queries", () => {
    const forster = findClassic("72890")!;
    const dostoevsky = findClassic("40745")!;
    expect(matchesClassic(forster, "")).toBe(true);
    expect(matchesClassic(forster, "machine stops")).toBe(true);
    expect(matchesClassic(forster, "forster underground")).toBe(true);
    expect(matchesClassic(dostoevsky, "bobok")).toBe(true);
    expect(matchesClassic(dostoevsky, "chekhov")).toBe(false);
  });

  it("keeps every category when searching, holding only its matching books", () => {
    const found = filterCategories(CATEGORIES, "black monk");
    expect(found.map((category) => category.books.map((book) => book.id))).toEqual([["13415"], [], []]);
  });
});

describe("the Collections window", () => {
  it("names the window and its source, puts one book in the spotlight, and lists the rest by category", () => {
    const html = draw();
    expect(html).toMatch(/<h2[^>]*>Collections<\/h2>/);
    expect(html).toContain("Free classics from Project Gutenberg");
    expect(html.match(/<h3/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Add The Eternal Moment, and Other Stories to my books"');
    expect(html).toMatch(/<h4>Modern stories<\/h4>.*<h4>Faith and vision<\/h4>/);
    expect(html.match(/<li>/g)).toHaveLength(14);
  });

  it("opens on the first book the reader does not have, and marks the ones they do", () => {
    const html = draw(new Map([["72890", "book-1"]]));
    expect(html).toContain('aria-label="Add Short Stories to my books"');
    expect(html).toContain('aria-label="The Eternal Moment, and Other Stories, in library"');
  });

  it("opens a book already in the library instead of adding it again", () => {
    const html = draw(new Map(CATEGORIES.flatMap((category) => category.books.map((book) => [book.id, `mine-${book.id}`] as const))));
    expect(html).toContain('href="/book/mine-72890"');
    expect(html).not.toContain("to my books");
  });

  it("has a drawn cover for every classic", () => {
    for (const book of CATEGORIES.flatMap((category) => category.books)) expect(classicArt(book.id).picture, book.title).toBeTruthy();
  });
});

describe("results from the whole catalogue", () => {
  it("become cards with their number kept as the id, and hide what the feed does not say", () => {
    const card = intoClassic({ id: "1342", title: "Pride and Prejudice", author: "Jane Austen", year: 1813, summary: null, words: 0, format: "epub", sourceUrl: null });
    expect(classicArt("1342").picture).toMatch(/^data:image\/svg/);
    expect(classicArt("1342").paper).not.toBe(classicArt("1343").paper);
    expect(card).toEqual({
      id: "1342",
      title: "Pride and Prejudice",
      author: "Jane Austen",
      translator: null,
      summary: "",
      includes: undefined,
      words: 0,
      sourceUrl: null,
    });
  });

  it("carry their source when they come from any other source", () => {
    const card = intoClassic(
      { id: "2946567:59e91d", title: "Hungry Bengal", author: "Janam Mukherjee", year: 2015, summary: null, words: 0, format: "pdf", sourceUrl: "https://zlib.bz/book/x/y.html" },
      "zlib",
      "Mostly copyrighted.",
    );
    expect(card).toMatchObject({ id: "2946567:59e91d", source: "zlib", sourceUrl: "https://zlib.bz/book/x/y.html", licence: "Mostly copyrighted." });
  });
});
