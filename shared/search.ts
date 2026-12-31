// Finding passages by their words, the same for "This book" and "All books". A query holds words that must all be in one
// paragraph, "exact phrases", and -words (or -"phrases") that leave a paragraph out.
import type { Chapter } from "./types.ts";

export const MAX_SEARCH_QUERY_LENGTH = 120;

export type SearchQuery = { include: string[]; exclude: string[] };

/** One place the words are at. The book it is in is named once, around the list. */
export type FoundPlace = {
  chapterId: string;
  blockId: string;
  /** UTF-16 character offset in the block's text, not the excerpt. */
  offset: number;
  length: number;
  /** How far into its chapter's text it is, 0 to 1. */
  within: number;
  excerpt: string;
  /** Where the found words start in `excerpt`. */
  matchStart: number;
};

/** What one book holds: every place up to `MAX_PLACES`, and how many there are in all. */
export type BookPlaces = { places: FoundPlace[]; total: number };

/** One book of the shelf that holds the words, with enough to draw where in it they are. */
export type BookHits = {
  id: string;
  title: string;
  author: string | null;
  hasCover: boolean;
  coverAt?: string;
  count: number;
  /** The parts of the book that hold a match, of the `MARK_PARTS` equal parts its text is cut into. */
  marks: number[];
  /** Its first places, up to `MAX_SHELF_LINES`, when the lines themselves were asked for (to connect one). */
  first?: FoundPlace[];
};

/** The most lines of one book a part of the shelf's answer carries. The rest are the book's own search. */
export const MAX_SHELF_LINES = 3;

/** One part of the shelf's answer. Asked again with `next` until it is null, every book has been looked through. */
export type ShelfPlaces = {
  books: BookHits[];
  next: string | null;
  /** Books looked through for this part, and those of them whose text could not be read. */
  searched: number;
  unread: number;
};

/** One book's places are listed up to here; past it the reader is told how many there are. */
export const MAX_PLACES = 1_000;
export const MARK_PARTS = 240;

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

/**
 * Where a paragraph matches. `counted` says a place is only counted and not shown: it is then not looked for where in
 * the paragraph several terms stand together.
 */
export type Matcher = (text: string, counted?: boolean) => { offset: number; length: number }[];

/**
 * Where a paragraph matches: nothing unless it holds every term and no excluded one. A search for one term lists each
 * place it occurs; one for several lists the paragraph once: at the phrase where its terms follow one another as they
 * were typed, and else where they stand closest together.
 */
export function matcher({ include, exclude }: SearchQuery): Matcher {
  const wanted = include.map((term) => new RegExp(source(term), "giu"));
  // The terms one after the other, as they were typed.
  const typed = new RegExp(source(include.join(" ")), "iu");
  // Left out by the start of a word, so -art leaves "artist" out but not "heart".
  const unwanted = exclude.map((term) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${source(term)}`, "iu"));
  return (text, counted) => {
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
    if (wanted.length === 1) return found;
    // Only counted: the earliest term will do, and it is known already.
    if (counted) return [found.reduce((first, next) => (next.offset < first.offset ? next : first))];
    const phrase = typed.exec(text);
    return [phrase ? { offset: phrase.index, length: phrase[0].length } : closest(text, wanted)];
  };
}

/**
 * Where the terms of a paragraph that holds them all stand closest together: the stretch, no longer than `NEAR`, that
 * holds the most of them. Between stretches that hold as many, the one whose terms are worth more, then the shorter,
 * then the first. A term is worth its length, less the more often it stands in the paragraph: so a common word in an
 * earlier sentence does not take the place, and of terms that all stand far apart the rare, long one does.
 */
function closest(text: string, wanted: RegExp[]): { offset: number; length: number } {
  const stands: { term: number; start: number; end: number }[] = [];
  const worth = wanted.map((pattern, term) => {
    const first = stands.length;
    for (const match of text.matchAll(pattern)) stands.push({ term, start: match.index, end: match.index + match[0].length });
    return (stands[first]!.end - stands[first]!.start) / (stands.length - first);
  });
  stands.sort((a, b) => a.start - b.start);
  const held = wanted.map(() => 0);
  const count = (term: number, by: number): number => (held[term] = (held[term] ?? 0) + by);
  let best = { terms: 0, worth: 0, offset: 0, length: 0 };
  let terms = 0;
  let from = 0;
  for (const [to, last] of stands.entries()) {
    if (count(last.term, 1) === 1) terms += 1;
    // Left behind: what stands too far back, and a term that stands again further on.
    while (from < to && (last.end - stands[from]!.start > NEAR || held[stands[from]!.term]! > 1)) {
      if (count(stands[from]!.term, -1) === 0) terms -= 1;
      from += 1;
    }
    // One term can stand inside another, so the last to begin is not always the last to end.
    let end = last.end;
    for (let index = from; index < to; index++) end = Math.max(end, stands[index]!.end);
    const length = end - stands[from]!.start;
    // Summed in the same order each time, so two stretches with the same terms are worth exactly the same.
    const sum = worth.reduce((total, each, term) => (held[term]! > 0 ? total + each : total), 0);
    const better = terms !== best.terms ? terms > best.terms : sum !== best.worth ? sum > best.worth : length < best.length;
    if (better) best = { terms, worth: sum, offset: stands[from]!.start, length };
  }
  return { offset: best.offset, length: best.length };
}

/** The terms as patterns of their own, to mark every one of them in a paragraph that matches. */
export function wordsIn(query: SearchQuery): Matcher {
  const matches = matcher(query);
  const patterns = query.include.map((term) => new RegExp(source(term), "giu"));
  return (text) =>
    matches(text, true).length === 0
      ? []
      : patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => ({ offset: match.index, length: match[0].length }))).sort((a, b) => a.offset - b.offset);
}

const EXCERPT = 160;
/** How far an excerpt gives way to end between two words. */
const SLACK = 24;
/** The longest stretch in which found words are one place: what an excerpt shows with words on both sides of it. */
const NEAR = EXCERPT - 2 * SLACK;

/** The words around a match, cut between words, with "…" where the paragraph goes on. */
export function excerptAround(text: string, offset: number, length: number): Pick<FoundPlace, "excerpt" | "matchStart"> {
  const around = Math.max(SLACK, Math.floor((EXCERPT - length) / 2));
  let start = Math.max(0, offset - around);
  let end = Math.min(text.length, offset + length + around);
  if (start > 0) {
    const space = text.slice(start, Math.min(offset, start + SLACK)).search(/\s/);
    if (space >= 0) start += space + 1;
  }
  if (end < text.length) {
    const from = Math.max(offset + length, end - SLACK);
    const space = text.slice(from, end).search(/\s\S*$/);
    if (space >= 0) end = from + space;
  }
  const before = start > 0 ? "…" : "";
  return { excerpt: `${before}${text.slice(start, end)}${end < text.length ? "…" : ""}`, matchStart: before.length + offset - start };
}

/** The paragraphs a search reads: what the reader can see as text. */
const readable = (chapter: Chapter) => chapter.blocks.filter((block) => !block.hidden && block.type !== "image");

/** How many characters of a chapter a search reads. */
export const searchableLength = (chapter: Chapter): number => readable(chapter).reduce((sum, block) => sum + block.text.length, 0);

/** How far into its chapter's text a place is, 0 to 1, counted the way a found place is. */
export function withinChapter(chapter: Chapter, blockId: string, offset: number): number {
  let before = 0;
  for (const block of chapter.blocks) {
    const read = block.hidden || block.type === "image" ? 0 : block.text.length;
    if (block.id === blockId) return (before + Math.min(offset, read)) / Math.max(1, searchableLength(chapter));
    before += read;
  }
  return 0;
}

/** Calls `each` for every place the chapter matches, in reading order, with how much of its text comes before it. */
export function eachPlace(chapter: Chapter, match: Matcher, each: (blockId: string, text: string, at: { offset: number; length: number }, before: number) => void): void {
  let before = 0;
  for (const { id, text } of readable(chapter)) {
    for (const at of match(text)) each(id, text, at, before + at.offset);
    before += text.length;
  }
}

/** One place as a search lists it. `before` is how much of its chapter's `whole` text comes before it. */
export function foundPlace(chapterId: string, blockId: string, text: string, { offset, length }: { offset: number; length: number }, before: number, whole: number): FoundPlace {
  return { chapterId, blockId, offset, length, within: Math.round((before / Math.max(1, whole)) * 1e4) / 1e4, ...excerptAround(text, offset, length) };
}

/** Adds the chapter's places to `into`: listed up to `MAX_PLACES`, counted past it. */
export function placesIn(chapter: Chapter, match: Matcher, into: BookPlaces): void {
  const whole = searchableLength(chapter);
  // Past the places it lists, a book is only counted.
  eachPlace(chapter, (text) => match(text, into.places.length >= MAX_PLACES), (blockId, text, at, before) => {
    into.total += 1;
    if (into.places.length < MAX_PLACES) into.places.push(foundPlace(chapter.id, blockId, text, at, before, whole));
  });
}
