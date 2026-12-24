// Project Gutenberg as a Collections source. Its file side is the OPDS feed the site publishes (opds.ts): an entry's
// page names where the EPUB is. Its catalogue side is the whole English list the site itself publishes as a csv
// (gutenbergCatalog.ts): instant search with true totals and 40-odd shelves to browse, 53 thousand works strong.
// If the csv cannot be had, search falls back to the live OPDS feed rather than stopping.
import type { BookSource, SourceEntry, SourcePage, SourceShelf } from "../../shared/collections.ts";
import { gutenbergCatalog } from "./gutenbergCatalog.ts";
import { opdsSource } from "./opds.ts";

const feed = () =>
  opdsSource({
    name: "gutenberg",
    displayName: "Project Gutenberg",
    provider: "Project Gutenberg",
    licence: "Public domain in the USA.",
    base: new URL("https://www.gutenberg.org/ebooks/"),
    idOf: (entryId) => /\/ebooks\/(\d{1,6})\.opds$/.exec(entryId)?.[1] ?? null,
    idPattern: /^\d{1,6}$/,
    entryPath: (id) => `${id}.opds`,
    searchPath: (query) => `search.opds/?query=${encodeURIComponent(query)}`,
  });

export const gutenberg = (): BookSource => {
  const downstream = feed();
  // Start reading the catalogue csv as the server comes up, so the first open of the window finds it ready.
  void gutenbergCatalog();
  return {
    name: "gutenberg",
    displayName: "Project Gutenberg",
    provider: "Project Gutenberg",
    licence: "Public domain in the USA.",
    note: () => "Every English work the project holds, free to read and keep.",
    ready: () => true,
    async count(): Promise<number | null> {
      return (await gutenbergCatalog())?.size ?? null;
    },

    async search(query: string, cursor: string | null): Promise<SourcePage> {
      const catalog = await gutenbergCatalog();
      if (catalog) return catalog.search(query, cursor);
      // The csv may be out of reach: the live feed still answers.
      return await downstream.search(query, cursor);
    },

    async browse(category: string | null, cursor: string | null): Promise<SourcePage> {
      const catalog = await gutenbergCatalog();
      if (!catalog) return { entries: [], cursor: null, total: 0 };
      return catalog.browse(category, cursor);
    },

    async shelves(): Promise<SourceShelf[]> {
      const catalog = await gutenbergCatalog();
      if (!catalog) return [];
      return catalog.shelves();
    },

    async entry(id: string): Promise<SourceEntry | null> {
      try {
        const found = await downstream.entry(id);
        if (found) return found;
      } catch {
        // The feed did not answer for this one: the catalogue's own row still knows the book.
      }
      return (await gutenbergCatalog())?.card(id) ?? null;
    },

    fetch: (id: string) => downstream.fetch(id),
  };
};
