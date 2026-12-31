// The book as one continuous read: what each chapter shows and how far through the whole book the reader is.

import type { Block, Chapter, ChapterSummary, SectionKind } from "../../shared/types.ts";

/** To compare two titles: their letters, vowel signs and digits, in any script. */
const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** A relaxed reading pace. */
const WORDS_A_MINUTE = 180;

/** Minutes to read `words` at a relaxed pace. */
export const minutes = (words: number): number => Math.max(1, Math.round(words / WORDS_A_MINUTE));

/** Minutes left in a chapter read `fraction` of the way through, 0 under half a minute; null for an unknown chapter. */
export function chapterMinutesLeft(chapters: ChapterSummary[], chapterId: string, fraction: number): number | null {
  const chapter = chapters.find((item) => item.id === chapterId);
  if (!chapter) return null;
  return Math.round((chapter.wordCount * (1 - Math.min(Math.max(fraction, 0), 1))) / WORDS_A_MINUTE);
}

/** Books parsed before sections had kinds have none: all of such a book reads as its own text. */
export const kindOf = (section: { kind?: SectionKind }): SectionKind => section.kind ?? "body";

// A title that carries the book's own number: "CHAPTER I. ...", "Chapter Three", "Part 2", "12. The End", "IV. Idealism".
const NUMBERED_TITLE = /^(?:chapter\b|(?:part|book)\s+(?:\d+|[ivxlc]+\b|one|two|three|four|five|six|seven|eight|nine|ten)|\d+[.:]?\s|[ivxlc]+[.:]\s)/i;

/**
 * Where a chapter sits in the book's own text, for the line above its title ("Chapter 3 of 12"). None for front and
 * back matter, and none in a book that numbers its chapters in their titles: there the count would disagree with
 * the book as soon as a preface comes first, putting "Chapter 2" above "CHAPTER I.".
 */
export function chapterPosition(chapters: ChapterSummary[], chapterId: string): { number: number; count: number } | undefined {
  const text = chapters.filter((chapter) => kindOf(chapter) === "body");
  if (text.some((chapter) => NUMBERED_TITLE.test(chapter.title))) return undefined;
  const index = text.findIndex((chapter) => chapter.id === chapterId);
  return index < 0 ? undefined : { number: index + 1, count: text.length };
}

// Nothing but a number: "I.", "12".
const BARE_NUMBER = /^(?:[ivxlc]+|\d+)\.?$/i;
/** A section this short is a heading of its own ("PART ONE"), and the numbered ones after it are its parts. */
const HEADING_WORDS = 200;

/**
 * A chapter's name away from its place in the contents. One that is only a number says nothing there, so it takes the
 * name of the heading it stands under: "A Scandal in Bohemia · II.".
 */
export function chapterName(book: { title: string; chapters: ChapterSummary[] }, chapterId: string): string | undefined {
  const at = book.chapters.findIndex((chapter) => chapter.id === chapterId);
  const own = book.chapters[at]?.title;
  if (own === undefined || !BARE_NUMBER.test(own.trim())) return own;
  const over = book.chapters.slice(0, at).findLast((chapter) => !BARE_NUMBER.test(chapter.title.trim()));
  // The first chapter of a novel stands under its title page, which is no name for it.
  if (!over || kindOf(over) !== "body" || over.wordCount > HEADING_WORDS || normalize(over.title) === normalize(book.title)) return own;
  return `${over.title} · ${own}`;
}

/** Where a book with no saved place opens: its first section of real reading, past the title page and contents. */
export function openingChapter(chapters: ChapterSummary[]): ChapterSummary | undefined {
  return chapters.find((chapter) => kindOf(chapter) === "body") ?? chapters[0];
}

/** The last section of the book's own text: reaching its end is reaching the end of the book. */
export function lastOfText(chapters: ChapterSummary[]): ChapterSummary | undefined {
  return chapters.findLast((chapter) => kindOf(chapter) === "body") ?? chapters.at(-1);
}

/**
 * The section that follows `chapterId` on the page. The book ends with its own text, so back matter (notes, index,
 * licence) is only read when the reader opens it; from there the page carries on through the rest of it.
 */
export function nextInFlow(chapters: ChapterSummary[], chapterId: string): ChapterSummary | undefined {
  const at = chapters.findIndex((chapter) => chapter.id === chapterId);
  const current = chapters[at];
  const next = chapters[at + 1];
  if (!current || !next) return undefined;
  return kindOf(next) === "back" && kindOf(current) !== "back" ? undefined : next;
}

/**
 * The section put above `chapterId` as the reader scrolls up. The book starts with its own text, so front matter
 * (title page, contents) is only read when the reader opens it, just as back matter is at the end.
 */
export function previousInFlow(chapters: ChapterSummary[], chapterId: string): ChapterSummary | undefined {
  const at = chapters.findIndex((chapter) => chapter.id === chapterId);
  const current = chapters[at];
  const previous = chapters[at - 1];
  if (!current || !previous) return undefined;
  return kindOf(previous) === "front" && kindOf(current) !== "front" ? undefined : previous;
}

/** The visible first heading that duplicates the chapter title, and is therefore rendered as that title. */
export function repeatedChapterTitle(chapter: Chapter): Block | undefined {
  const first = chapter.blocks.find((block) => block.hidden !== true);
  return first?.type === "heading" && normalize(first.text) === normalize(chapter.title) ? first : undefined;
}

/** The blocks a chapter shows. Its title is already the section heading, so a first block repeating it is dropped. */
export function readableBlocks(chapter: Chapter): Block[] {
  const repeated = repeatedChapterTitle(chapter);
  return chapter.blocks.filter((block) => block.hidden !== true && block !== repeated);
}

/**
 * The tag for each block that is a heading (null for the rest). The book is the page's h1 and the chapter's title an
 * h2, so headings in the text start at h3, one level per level in the book, but never more than one level below the
 * heading before them: a screen reader's outline must not skip a level.
 */
export function headingTags(blocks: Block[]): Array<"h3" | "h4" | "h5" | null> {
  let previous = 2;
  return blocks.map((block) => {
    if (block.type !== "heading") return null;
    previous = Math.min(2 + (block.level ?? 1), previous + 1, 5);
    return `h${previous}` as "h3" | "h4" | "h5";
  });
}

/**
 * Of items stacked top to bottom, the one at `line`: the first whose bottom edge is below it. A line above them all
 * gives the first, a line in the gap between two gives the next; `count` when every item ends above the line.
 */
export function indexAtLine(count: number, bottomOf: (index: number) => number, line: number): number {
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (bottomOf(mid) > line) high = mid;
    else low = mid + 1;
  }
  return low;
}

/**
 * How far into a chapter's text a place is, 0 to 1: the characters above it over all of them. A long paragraph is more
 * of the chapter than a short one, and the line the reader is on counts, so the figure moves smoothly as they read.
 * `lengths` is each block's text length; a place past the last block is the end of the chapter.
 */
export function textFraction(lengths: number[], index: number, offset: number): number {
  const total = lengths.reduce((sum, length) => sum + length, 0);
  if (total === 0) return 0;
  const above = lengths.slice(0, index).reduce((sum, length) => sum + length, 0);
  const within = Math.min(Math.max(offset, 0), lengths[index] ?? 0);
  return (above + within) / total;
}

/**
 * Whole-book progress in percent: the words of every chapter before `chapterId`, plus `fraction` (0 to 1) of
 * that chapter's words, over the book's total. Only the book's own text counts: front matter sits at 0 and
 * back matter at 100. Rounded down, so 100 means the very end.
 */
export function bookPercent(chapters: ChapterSummary[], chapterId: string, fraction: number): number {
  const text = chapters.filter((chapter) => kindOf(chapter) === "body");
  const total = text.reduce((sum, chapter) => sum + chapter.wordCount, 0);
  const current = chapters.find((chapter) => chapter.id === chapterId);
  if (!current || total <= 0) return 0;
  if (kindOf(current) !== "body") return kindOf(current) === "back" ? 100 : 0;
  let before = 0;
  for (const chapter of text) {
    if (chapter.id === chapterId) {
      const read = before + chapter.wordCount * Math.min(Math.max(fraction, 0), 1);
      return Math.min(100, Math.floor((read / total) * 100));
    }
    before += chapter.wordCount;
  }
  return 0;
}
