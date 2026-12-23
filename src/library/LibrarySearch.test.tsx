import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import { LibrarySearch } from "./LibrarySearch.tsx";

describe("LibrarySearch", () => {
  it("keeps the inside-books trigger after the input inside the search field with accessible metadata", () => {
    const html = renderToStaticMarkup(<Router ssrPath="/"><LibrarySearch query="" onQuery={() => {}} count={14} /></Router>);
    const inputAt = html.indexOf('id="library-search"');
    const insideAt = html.indexOf('aria-label="Inside books: search the text of every book"');
    const fieldEndAt = html.indexOf("</div>");
    expect(inputAt).toBeGreaterThan(-1);
    expect(insideAt).toBeGreaterThan(inputAt);
    expect(insideAt).toBeLessThan(fieldEndAt);
    expect(html).toContain('title="Inside books: search the text of every book"');
    // The accessible name starts with the words the button shows, so saying them works.
    expect(html).toContain(">Inside books</span>");
    expect(html).toContain('id="library-search-help"');
    expect(html).toContain('role="status">14 books<');
  });
});
