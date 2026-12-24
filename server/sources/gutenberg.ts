// Project Gutenberg as a Collections source. Its file side is the OPDS feed the site publishes (opds.ts): an entry's
// page names where the EPUB is and says what the book is about. Its catalogue side is the whole English list the site
// itself publishes as a csv (gutenbergCatalog.ts): instant search with true totals, and shelves to browse.
// While there is no csv yet, search asks the live OPDS feed rather than stopping.
import type { BookSource, SourceEntry, SourcePage, SourceShelf } from "../../shared/collections.ts";
import { gutenbergCatalog, keepCatalogFresh, type GutenbergCatalog } from "./gutenbergCatalog.ts";
import { keep, SourceSays } from "./kept.ts";
import { opdsSource } from "./opds.ts";
import { plainAuthor, plainTitle, shortSummary } from "./plain.ts";

/** The summary out of a book's page, where it stands between the credits and the reading level. */
export function summaryIn(text: string): string | null {
  const said = /\bSummary:\s*(.+?)\s*(?:\(This is an automatically generated summary\.?\)|Reading Level:|Author:|EBook No\.:|$)/s.exec(text)?.[1];
  return shortSummary(said ?? null);
}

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
    summaryOf: summaryIn,
  });

const DAY = 24 * 60 * 60_000;

export const gutenberg = (): BookSource => {
  const downstream = feed();
  const pages = keep<SourceEntry | null>(400, 30 * DAY);
  const plain = (entry: SourceEntry): SourceEntry => ({ ...entry, title: plainTitle(entry.title), author: plainAuthor(entry.author), year: null });
  const shelved = async (): Promise<GutenbergCatalog> => {
    const catalog = await gutenbergCatalog();
    if (!catalog) throw new SourceSays("DeepRead is still fetching Project Gutenberg's list. Try again in a minute.");
    return catalog;
  };
  return {
    name: "gutenberg",
    displayName: "Project Gutenberg",
    provider: "Project Gutenberg",
    licence: "Public domain in the USA.",
    note: () => "Free to read and keep.",
    ready: () => true,
    warm: () => void keepCatalogFresh(),
    count: async (): Promise<number | null> => (await gutenbergCatalog())?.size ?? null,

    async search(query: string, cursor: string | null): Promise<SourcePage> {
      const catalog = await gutenbergCatalog();
      if (catalog) return catalog.search(query, cursor);
      const page = await downstream.search(query, cursor);
      return { ...page, entries: page.entries.map(plain) };
    },

    browse: async (shelf: string | null, cursor: string | null): Promise<SourcePage> => (await shelved()).browse(shelf, cursor),
    shelves: async (): Promise<SourceShelf[]> => (await shelved()).shelves(),

    async entry(id: string): Promise<SourceEntry | null> {
      const card = (await gutenbergCatalog())?.card(id) ?? null;
      const page = await pages(id, () => downstream.entry(id)).catch((error: unknown) => {
        // The catalogue's own row still knows the book; without one, nobody can say whether there is such a book.
        if (!card) throw error;
        return null;
      });
      if (!page) return card;
      const { summary } = page;
      return { ...(card ?? plain(page)), summary, ...(summary ? { summaryBy: "Automatic summary by Project Gutenberg" } : {}) };
    },

    fetch: (id: string) => downstream.fetch(id),
  };
};
