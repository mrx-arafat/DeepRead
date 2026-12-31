// A line found in a book by its words, as the other side of a connection: the sentence that holds the words, with its
// own place in the paragraph. Nothing is saved in that book for it; the connection keeps its own copy.
import { MAX_CONNECTED_CHARS, MAX_CONNECTED_TITLE_CHARS } from "../../shared/connections.ts";
import type { FoundPlace } from "../../shared/search.ts";
import type { Chapter, ConnectedPassage } from "../../shared/types.ts";
import { repeatedChapterTitle } from "../reader/book.ts";
import { sentenceSpans } from "../reader/textRanges.ts";

const named = (title: string): string => title.trim().slice(0, MAX_CONNECTED_TITLE_CHARS) || "Untitled";

/** The sentence of `text` that holds the `length` characters at `offset`, or the sentences when they go across an end. */
export function sentenceAt(text: string, offset: number, length: number): { offset: number; quote: string } | null {
  const end = offset + Math.max(1, length);
  const held = sentenceSpans(text).filter((span) => span.start < end && span.end > offset);
  const last = held.at(-1);
  if (!last) return null;
  let from = held[0]!.start;
  let to = last.end;
  if (to - from > MAX_CONNECTED_CHARS) {
    // More than a connection keeps: from the found words on, ended between two words.
    from = offset;
    to = Math.min(to, from + MAX_CONNECTED_CHARS);
    const space = text.lastIndexOf(" ", to);
    if (to < last.end && space > end) to = space;
  }
  return { offset: from, quote: text.slice(from, to) };
}

/** Whether a found place is the chapter's own title: the page shows that as the chapter's heading, where no rings can be put. */
export const isChapterTitle = (chapter: Chapter, place: FoundPlace): boolean => repeatedChapterTitle(chapter)?.id === place.blockId;

/** A found place as a passage to connect with; null when its paragraph is not in the chapter (the book was read in again). */
export function passageAt(book: { id: string; title: string }, chapter: Chapter, place: FoundPlace): ConnectedPassage | null {
  const block = chapter.blocks.find(({ id }) => id === place.blockId);
  const found = block && sentenceAt(block.text, place.offset, place.length);
  return found ? { bookId: book.id, bookTitle: named(book.title), chapterId: chapter.id, chapterTitle: named(chapter.title), blockId: place.blockId, ...found } : null;
}
