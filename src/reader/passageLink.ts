// The address of a passage, /book/<id>/<chapter>#<block>, and opening one without moving the saved place: the reader
// arrives on a source visit (useReadingPosition), with "Back to my page" and "Read from here". A copied link
// and a search result in another book both arrive this way.
import type { BookDetail, Chapter } from "../../shared/types.ts";
import { openingChapter } from "./book.ts";
import { loadChapter } from "./chapterCache.ts";
import { notebookSource } from "./notebookSource.ts";
import type { NotebookSource } from "./notebookSource.ts";
import { resumeAt } from "./placeStore.ts";

/** The way back for a reader with no saved place in the book: the top of the chapter it opens at, not a block. */
export const BOOK_START = "^";

export const passageHref = (bookId: string, chapterId: string, blockId: string): string =>
  `/book/${bookId}/${chapterId}#${encodeURIComponent(blockId)}`;

/**
 * The book's id in a link someone else may open. With profiles, a book is `<book>` to its owner and `<owner>--<book>`
 * to the readers it is shared with, so a link carries the second; `ownBookId` turns it back for the owner.
 */
export const linkBookId = (bookId: string, me: string | null): string => (me && !bookId.includes("--") ? `${me}--${bookId}` : bookId);

/** The reader's own id for a linked book that is theirs, or null when the address is right as it is. */
export const ownBookId = (urlBookId: string, me: string | null): string | null =>
  me && urlBookId.startsWith(`${me}--`) ? urlBookId.slice(me.length + 2) : null;

export function blockInHash(hash: string): string | null {
  try {
    return decodeURIComponent(hash.replace(/^#/, "")) || null;
  } catch {
    return null;
  }
}

/** The whole block, when the chapter still shows it. */
export function resolvePassage(chapter: Chapter, blockId: string): NotebookSource | null {
  const block = chapter.blocks.find((item) => item.id === blockId);
  if (!block || block.hidden || block.type === "image" || !block.text) return null;
  return { chapterId: chapter.id, blockId, offset: 0, matchLength: block.text.length };
}

/**
 * What a page may carry with the navigation to a passage, in `history.state`. `passageMark`: the words to mark there, by
 * their place in the block or by the words themselves (`quote`, which may run on into the next blocks). `cameFrom`: what
 * the way back is called when it leads to the page before this one, and not to the reader's place in this book.
 */
export type PassageVisit = { passageMark: { offset: number; matchLength: number } | { quote: string; offset?: number }; cameFrom?: string };

/** The page a visit was opened from, when the reader came straight from there: Back is the way to it. */
export function cameFrom(state: unknown): string | null {
  const from = (state as { cameFrom?: unknown } | null)?.cameFrom;
  return typeof from === "string" && from !== "" ? from : null;
}

function markIn(state: unknown, chapter: Chapter, blockId: string): NotebookSource | null {
  const mark = (state as { passageMark?: { offset?: unknown; matchLength?: unknown; quote?: unknown } } | null)?.passageMark;
  const { offset, matchLength, quote } = mark ?? {};
  if (typeof quote === "string") return quote ? notebookSource({ chapterId: chapter.id, blockId, quote, ...(typeof offset === "number" && { offset }) }, chapter) : null;
  const passage = resolvePassage(chapter, blockId);
  return passage && typeof offset === "number" && typeof matchLength === "number" && offset >= 0 && matchLength > 0 && offset + matchLength <= passage.matchLength
    ? { ...passage, offset, matchLength }
    : null;
}

/**
 * Called as a book opens, before its text is on the page: when the address names a passage, marks this page of history
 * as a visit to it, so nothing is saved until the reader chooses to stay. `brief` marks are a whole paragraph, shown
 * for a few seconds. "missing" when the book no longer has the passage, and null for an address without one.
 */
export async function openLinkedPassage(
  book: BookDetail,
  chapterId: string | null,
  signal: AbortSignal,
): Promise<{ mark: NotebookSource; brief: boolean } | "missing" | null> {
  const blockId = blockInHash(location.hash);
  if (!blockId) return null;
  if (!chapterId || !book.chapters.some((chapter) => chapter.id === chapterId)) return "missing";
  const chapter = await loadChapter(book.id, chapterId, signal);
  signal.throwIfAborted();
  const passage = resolvePassage(chapter, blockId);
  if (!passage) return "missing";
  const asked = markIn(history.state, chapter, blockId);
  const mark = asked ?? passage;
  const saved = resumeAt(book.id, book.progress ?? null, book.textVersion)?.place;
  const returnTo = saved?.blockId
    ? { chapterId: saved.chapterId, blockId: saved.blockId, offset: saved.offset ?? 0 }
    : { chapterId: openingChapter(book.chapters)?.id ?? chapterId, blockId: BOOK_START, offset: 0 };
  const { passageMark: _mark, ...state } = history.state ?? {};
  history.replaceState(
    { ...state, place: { chapterId, blockId, offset: mark.offset }, landed: true, readingDetour: { bookId: book.id, returnTo } },
    "",
    location.pathname + location.search,
  );
  return { mark, brief: !asked };
}

/** Puts the address on the clipboard. Where the page may not (plain http on a phone), it is shown to copy by hand. */
export async function copyLink(url: string): Promise<string | null> {
  try {
    await navigator.clipboard.writeText(url);
    return "Link copied.";
  } catch {
    window.prompt("Copy this link:", url);
    return null;
  }
}

/** The system's share sheet where there is one, else Copy link. Resolves to what to tell the reader, if anything. */
export async function shareLink(url: string, title: string): Promise<string | null> {
  if (navigator.share) {
    try {
      await navigator.share({ title, url });
      return null;
    } catch (error) {
      // Closing the sheet is a choice, not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return null;
    }
  }
  return copyLink(url);
}
