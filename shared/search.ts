// Finding passages by their words, the same for "This book" and "All books". A query holds words that must all be in one
// paragraph, "exact phrases", and -words (or -"phrases") that leave a paragraph out.
import type { Chapter } from "./types.ts";

export const MAX_SEARCH_QUERY_LENGTH = 120;

export type SearchQuery = { include: string[]; exclude: string[] };

export type SearchResult = {
  bookId: string;
  bookTitle: string;
  chapterId: string;
  chapterTitle: string;
  blockId: string;
  /** UTF-16 character offset in the block's text, not the excerpt. */
  offset: number;
  excerpt: string;
  matchStart: number;
  matchLength: number;
};

export type SearchResponse = {
  results: SearchResult[];
  /** Why matches are missing: more than are shown, or the time ran out. Null when these are all of them. */
  stopped: "limit" | "time" | null;
  /** Books looked through, of how many the search covers. */
  searched: number;
  books: number;
};

/** Null when there is nothing to look for: no word or phrase of two characters or more (-words alone find nothing). */
export function parseQuery(input: string): SearchQuery | null {
  const include: string[] = [];
  const exclude: string[] = [];
  // A phone's keyboard curls quotation marks.
  const text = input.slice(0, MAX_SEARCH_QUERY_LENGTH).replace(/[“”„]/g, '"');
  for (const [, minus, phrase, word] of text.matchAll(/(-?)(?:"([^"]*)"?|([^\s"]+))/g)) {
    const term = (phrase ?? word ?? "").trim();
    if (term && term !== "-") (minus ? exclude : include).push(term);
  }
  return include.join("").length >= 2 ? { include, exclude } : null;
}

/** The term as written, any case: a space matches any run of space, and an apostrophe either kind. */
const source = (term: string): string =>
  term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+").replace(/['‘’]/g, "['‘’]");

export type Matcher = (text: string) => { offset: number; length: number }[];

/**
 * Where a paragraph matches: nothing unless it holds every term and no excluded one. A search for one term lists each
 * place it occurs; one for several lists the paragraph once, at the earliest of them.
 */
export function matcher({ include, exclude }: SearchQuery): Matcher {
  const wanted = include.map((term) => new RegExp(source(term), "giu"));
  // Left out by the start of a word, so -art leaves "artist" out but not "heart".
  const unwanted = exclude.map((term) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${source(term)}`, "iu"));
  return (text) => {
    const found: { offset: number; length: number }[] = [];
    for (const pattern of wanted) {
      let any = false;
      for (const match of text.matchAll(pattern)) {
        any = true;
        found.push({ offset: match.index, length: match[0].length });
        if (wanted.length > 1) break;
      }
      if (!any) return [];
    }
    if (unwanted.some((pattern) => pattern.test(text))) return [];
    return wanted.length > 1 ? [found.reduce((first, next) => (next.offset < first.offset ? next : first))] : found;
  };
}

function excerptAround(text: string, offset: number, length: number): Pick<SearchResult, "excerpt" | "matchStart" | "matchLength"> {
  const context = Math.max(0, Math.floor((180 - length) / 2));
  const start = Math.max(0, offset - context);
  const end = Math.min(text.length, offset + length + context);
  const prefix = start ? "..." : "";
  return {
    excerpt: `${prefix}${text.slice(start, end)}${end < text.length ? "..." : ""}`,
    matchStart: prefix.length + offset - start,
    matchLength: length,
  };
}

/** Adds the chapter's matches to `into` until it holds `limit`. True when there were more than fit. */
export function searchChapter(book: { id: string; title: string }, chapter: Chapter, match: Matcher, limit: number, into: SearchResult[]): boolean {
  for (const block of chapter.blocks) {
    if (block.hidden || block.type === "image") continue;
    for (const { offset, length } of match(block.text)) {
      if (into.length >= limit) return true;
      into.push({ bookId: book.id, bookTitle: book.title, chapterId: chapter.id, chapterTitle: chapter.title, blockId: block.id, offset, ...excerptAround(block.text, offset, length) });
    }
  }
  return false;
}
