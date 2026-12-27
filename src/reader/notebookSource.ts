import type { Block, Chapter, Note } from "../../shared/types.ts";
import { readableBlocks } from "./book.ts";
import { matchQuoteAt } from "./quoteSource.ts";

export type NotebookSource = { chapterId: string; blockId: string; offset: number; matchLength: number };

/** Where words of the book are: a note's passage, or a line under an answer. No quote means the chapter as a whole. `mode` is the note's, when it is one. */
export type Passage = { chapterId: string; blockId: string; quote: string; offset?: number; mode?: Note["mode"] };

/** What the reader is told when a kept passage or a line under an answer is not in the book any more. */
export const PASSAGE_GONE = "This passage is no longer available in the book.";

/**
 * The last block of a chapter that the reader sees and that has words: never a hidden one, a picture, or the heading
 * that only repeats the chapter's title. A question about the chapter as a whole is kept at it.
 */
export function lastTextBlock(chapter: Chapter): Block | undefined {
  return readableBlocks(chapter).filter((block) => block.type !== "image" && block.text.trim() !== "").at(-1);
}

/** Find the stored passage without falling back to a different occurrence. */
export function notebookSource(note: Passage, chapter: Chapter): NotebookSource | null {
  if (chapter.id !== note.chapterId) return null;
  if (note.quote === "") {
    // Asked about the chapter, so there are no words to find: the place is where its text ends now.
    const last = lastTextBlock(chapter);
    return last ? { chapterId: chapter.id, blockId: last.id, offset: last.text.length, matchLength: 0 } : null;
  }
  const blocks = chapter.blocks.filter((item) => !item.hidden && item.type !== "image" && item.text.trim() !== "");
  const blockIndex = blocks.findIndex((item) => item.id === note.blockId);
  const block = blocks[blockIndex];
  const parts = note.quote.split(/\s*\n\s*/);
  const firstLine = parts[0];
  if (!block || !firstLine) return null;
  const storedOffset = note.offset;
  const hasOffset = typeof storedOffset === "number";
  // Code preserves line breaks within one block; first try the complete quote against that exact text.
  const wholeOffset = hasOffset ? storedOffset : block.text.indexOf(note.quote);
  if (Number.isInteger(wholeOffset) && wholeOffset >= 0 && block.text.startsWith(note.quote, wholeOffset)) {
    if (!hasOffset && block.text.indexOf(note.quote, wholeOffset + 1) !== -1) return null;
    return { chapterId: chapter.id, blockId: block.id, offset: wholeOffset, matchLength: note.quote.length };
  }
  const offset = hasOffset ? storedOffset : block.text.indexOf(firstLine);
  if (!Number.isInteger(offset) || offset < 0 || block.text.slice(offset, offset + firstLine.length) !== firstLine) return null;
  if (!hasOffset && block.text.indexOf(firstLine, offset + 1) !== -1) return null;
  const match = matchQuoteAt(blocks, blockIndex, note.quote, offset)?.[0];
  if (!match) return null;
  return { chapterId: chapter.id, blockId: block.id, offset, matchLength: match.span.end - match.span.start };
}
