import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import type { CollectionsSource } from "../../../shared/collections.ts";
import { classicArt } from "../classicArt.ts";
import { PICKED } from "./books.ts";
import { CollectionsDialog, questionsOf, statusOf } from "./CollectionsDialog.tsx";
import { addressOf, placeFrom, START } from "./place.ts";

const draw = (owned: ReadonlyMap<string, string> = new Map()): string =>
  renderToStaticMarkup(
    <Router ssrPath="/collections">
      <CollectionsDialog reader="me" owned={owned} onClose={() => {}} />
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
    expect(say("failed")).toBe('"dickens": book 2 of 173 in gutenberg. archive did not answer');
  });

  it("should keep the reader's place in the address", () => {
    const search = (address: string) => placeFrom(address.replace(/^[^?]*/, ""));
    const shelf = { ...START, shelf: { source: "gutenberg", name: "Science fiction & fantasy" }, book: "gutenberg:36" };
    const found = { ...START, typed: "war & peace", only: "archive" };
    expect(search(addressOf(shelf))).toEqual(shelf);
    expect(search(addressOf(found))).toEqual(found);
    expect(addressOf(START)).toBe("/collections");
    expect(placeFrom("?shelf=../../x&book=nonsense&source=A%20B")).toEqual(START);
  });
});
