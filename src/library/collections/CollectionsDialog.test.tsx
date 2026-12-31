import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import type { CollectionsSource } from "../../../shared/collections.ts";
import { classicArt } from "../classicArt.ts";
import { PICKED } from "./books.ts";
import { CollectionsDialog, foundOf, NoMatch, questionsOf, statusOf } from "./CollectionsDialog.tsx";
import { addressOf, offeredPlace, placeFrom, START, stepsOver } from "./place.ts";

const draw = (owned: ReadonlyMap<string, string> = new Map()): string =>
  renderToStaticMarkup(
    <Router ssrPath="/collections">
      <CollectionsDialog reader="me" owned={owned} onFiles={() => {}} onClose={() => {}} />
    </Router>,
  );
const picked = PICKED.flatMap((category) => category.books);

describe("the Collections window", () => {
  it("should open on the first picked book the reader does not have, and mark the ones they do", () => {
    expect(draw()).toContain('aria-label="Add The Eternal Moment, and Other Stories to my books"');
    const html = draw(new Map([["72890", "book-1"]]));
    expect(html).toContain('aria-label="Add Short Stories to my books"');
    expect(html).toContain('aria-label="The Eternal Moment, and Other Stories, in your library"');
    expect(html).toContain("Picked for you: book 2 of 14");
  });

  it("should offer to open a book that is already in the library", () => {
    const html = draw(new Map(picked.map((book) => [book.id, `mine-${book.id}`])));
    expect(html).toContain('href="/book/mine-72890"');
    expect(html).not.toContain("to my books");
  });

  it("should have a drawing for every picked book", () => {
    expect(picked).toHaveLength(14);
    expect(picked.filter((book) => !classicArt(book.key).picture)).toEqual([]);
  });

  it("should ask every source from two letters, the far ones from three, and only the one chosen", () => {
    const sources = ["gutenberg", "archive"].map((name) => ({ name }) as CollectionsSource);
    const asked = (typed: string, only: string | null = null) => questionsOf({ ...START, typed, only }, sources).map((question) => `${question.source}?${question.words}`);
    expect(asked("d")).toEqual([]);
    expect(asked("Di")).toEqual(["gutenberg?di"]);
    expect(asked(" Dickens ")).toEqual(["gutenberg?dickens", "archive?dickens"]);
    expect(asked("dickens", "archive")).toEqual(["archive?dickens"]);
  });

  it("should say where the reader is, and which source is slow or silent", () => {
    const books = picked.slice(0, 2);
    const gutenberg = { source: "gutenberg", state: "ready" as const, books, total: 173 };
    const say = (state: "loading" | "failed") => statusOf(1, [gutenberg, { source: "archive", state, books: [], total: null }], '"dickens"', (name) => name, 2);
    expect(say("loading")).toBe('"dickens": book 2 of 173 in gutenberg. archive is still looking');
    expect(say("failed")).toBe('"dickens": book 2 of 173 in gutenberg. archive is not available');
  });

  it("should say how many books a search found, and where, while they are looked over as a grid", () => {
    const books = picked.slice(0, 2);
    const gutenberg = { source: "gutenberg", state: "ready" as const, books, total: 120, cursor: "2" };
    const archive = { source: "archive", state: "ready" as const, books, total: 13, cursor: null };
    expect(foundOf([gutenberg, archive], '"dickens"', (name) => name)).toBe('"dickens": 133 books. 120 books in gutenberg. 13 books in archive');
    expect(foundOf([gutenberg], '"dickens"', (name) => name)).toBe('"dickens": 120 books');
    expect(foundOf([gutenberg, { ...archive, state: "loading", books: [], total: null }], '"dickens"', (name) => name)).toBe('"dickens": 120 books. 120 books in gutenberg. archive is still looking');
    // A source that gives no total and has more to give: what has come is not the whole of it.
    expect(foundOf([gutenberg, { ...archive, total: null, cursor: "2" }], '"dickens"', (name) => name)).toBe('"dickens": at least 122 books. 120 books in gutenberg. 2 books so far in archive');
  });

  it("should offer to add a file when nothing is found, and fewer words only for a long search", () => {
    const none = (words: string) => renderToStaticMarkup(<NoMatch words={words} onFiles={() => {}} onBack={() => {}} />);
    expect(none("project hail")).toMatch(/newer one is best added as a file\..*type="file".*Add a book<\/button>/s);
    expect(none("project hail")).not.toContain("fewer words");
    expect(none("project hail mary")).toContain("Or try fewer words");
  });

  it("should count the steps a book opened from a grid has added, so closing the window goes back past them", () => {
    expect(stepsOver(null)).toBe(0);
    expect(stepsOver({ collections: "opened here" })).toBe(0);
    expect(stepsOver({ collections: "opened here", over: 2 })).toBe(2);
    expect(stepsOver({ over: "2" })).toBe(0);
    expect(stepsOver({ over: -1 })).toBe(0);
  });

  it("should keep the reader's place in the address", () => {
    const search = (address: string) => placeFrom(address.replace(/^[^?]*/, ""));
    const shelf = { ...START, shelf: { source: "gutenberg", name: "Science fiction & fantasy" }, book: "gutenberg:36" };
    const found = { ...START, typed: "war & peace", only: "archive" };
    expect(search(addressOf(shelf))).toEqual(shelf);
    expect(search(addressOf(found))).toEqual(found);
    expect(addressOf(START)).toBe("/collections");
    expect(placeFrom("?shelf=../../x&book=nonsense&source=A%20B")).toEqual(START);
    // An old link to a source that is gone: its words are looked for everywhere, and its shelf is the picked books.
    const sources = [{ name: "gutenberg" }, { name: "archive" }];
    const gone = search("/collections?q=dune&source=zlib&book=zlib%3A12345%3Aabcdef");
    expect(offeredPlace(gone, sources)).toEqual({ ...START, typed: "dune" });
    expect(offeredPlace(search("/collections?shelf=zlib%3ANew"), sources)).toEqual(START);
    expect(offeredPlace(found, sources)).toBe(found);
    // Until the server has said which there are, nothing is dropped.
    expect(offeredPlace(gone, null)).toBe(gone);
  });
});
