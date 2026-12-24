// Where a line stands in the whole book, from 0 (its first word) to 1 (its last): the server measures how far into its
// chapter a source is, and the reader's page draws it, and the reader's own place, on the closed book's page edge.
import type { Block, BookDetail } from "./types.ts";

/** The chapters in reading order, each with where it starts in the book and how much of the book it is. */
export type BookMap = { chapterId: string; start: number; size: number }[];

/**
 * Only the book's own text has size, as it alone counts as reading: a licence can be longer than the story before it.
 * A chapter of the front or back pages still has its place, at the start or the end.
 */
export function bookMap(chapters: Pick<BookDetail["chapters"][number], "id" | "kind" | "wordCount">[]): BookMap {
  const body = chapters.some((chapter) => (chapter.kind ?? "body") === "body" && chapter.wordCount > 0);
  const sizes = chapters.map((chapter) => (!body || (chapter.kind ?? "body") === "body" ? chapter.wordCount : 0));
  const total = sizes.reduce((sum, size) => sum + size, 0) || 1;
  let words = 0;
  return chapters.map((chapter, at) => {
    const start = words / total;
    words += sizes[at] ?? 0;
    return { chapterId: chapter.id, start, size: (sizes[at] ?? 0) / total };
  });
}

/** How far into its chapter a place in a block is, by the letters before it. 0 for a block that is not in the chapter. */
export function partOfChapter(blocks: readonly Pick<Block, "id" | "text">[], blockId: string, offset: number): number {
  let before = -1;
  let total = 0;
  for (const block of blocks) {
    if (block.id === blockId) before = total + Math.min(Math.max(offset, 0), block.text.length);
    total += block.text.length;
  }
  return before === -1 || total === 0 ? 0 : before / total;
}

/** A place in a chapter as a place in the book. Null when the chapter is not in the book. */
export function placeInBook(map: BookMap, chapterId: string, part: number): number | null {
  const chapter = map.find((one) => one.chapterId === chapterId);
  return chapter ? chapter.start + chapter.size * Math.min(Math.max(part, 0), 1) : null;
}
