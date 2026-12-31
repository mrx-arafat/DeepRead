// A book as the Collections window shows it, whichever source it comes from.
import { CATEGORIES, classicSource, findClassic, UNNAMED } from "../../../shared/catalog.ts";
import type { Classic } from "../../../shared/catalog.ts";
import type { SourceEntry } from "../../../shared/collections.ts";
import { splitTitle } from "../bookText.ts";

export interface ShelfBook {
  /** The source and the book's id in it, "archive:janeeyre00bron": two sources may use one id for different books. */
  key: string;
  source: string;
  id: string;
  title: string;
  author: string | null;
  /** What tells this edition from another of the same book. */
  edition: string | null;
  summary: string | null;
  summaryBy: string | null;
  /** What a volume kept whole holds, unless the summary names all of it. */
  inside: string | null;
  tags: string[];
  /** 0 while unknown. */
  words: number;
  sourceUrl: string | null;
}

export const GUTENBERG = "gutenberg";

export const keyOf = (source: string, id: string): string => `${source}:${id}`;

/** The name the reader's shelf knows a book by (BookSummary.catalogId): Gutenberg's are the bare number. */
export const catalogIdOf = (book: Pick<ShelfBook, "key" | "source" | "id">): string => (book.source === GUTENBERG ? book.id : book.key);

function fromClassic(book: Classic): ShelfBook {
  const named = book.includes?.split("; ").every((title) => book.summary.includes(title));
  return {
    key: keyOf(GUTENBERG, book.id),
    source: GUTENBERG,
    id: book.id,
    title: book.title,
    author: book.author,
    edition: book.translator && (book.translator === UNNAMED ? "Translator not named" : `Translated by ${book.translator}`),
    summary: book.summary,
    summaryBy: null,
    inside: book.includes && !named ? book.includes : null,
    tags: [],
    words: book.words,
    sourceUrl: classicSource(book.id),
  };
}

/** A source's answer as a book for the window. A featured classic keeps the words written for it here. */
export function fromEntry(entry: SourceEntry, source: string): ShelfBook {
  const featured = source === GUTENBERG ? findClassic(entry.id) : undefined;
  if (featured) return { ...fromClassic(featured), tags: entry.tags ?? [] };
  return {
    key: keyOf(source, entry.id),
    source,
    id: entry.id,
    title: entry.title,
    author: entry.author,
    edition: entry.edition ?? null,
    summary: entry.summary,
    summaryBy: entry.summaryBy ?? null,
    inside: null,
    tags: entry.tags ?? [],
    words: entry.words,
    sourceUrl: entry.sourceUrl,
  };
}

/** The books picked for a reader to start with, under the headings they are kept under. */
export const PICKED = CATEGORIES.map((category) => ({ name: category.name, books: category.books.map(fromClassic) }));

/** A title in two sizes: "Frankenstein; or, The Modern Prometheus" is Frankenstein, then the rest. */
export function headline(title: string): { main: string; sub: string | null } {
  return splitTitle(title.replace(/;\s+(?=or\b)/i, ": "));
}

/** The script of a title whose lines must stand further apart: Bangla letters reach higher and deeper than Latin ones. */
export const scriptOf = (title: string): "bangla" | undefined => (/[\u0980-\u09ff]/.test(title) ? "bangla" : undefined);
