// The covers a reader sees first, asked for before the shelf that shows them. The list of books comes from the server and
// takes a moment, but the shelf as it was last time is kept on this device (offline/bookStore.ts), and its covers with it,
// which public/sw.js gives without asking anyone. So they are loaded while the list is on its way, and the shelf is drawn
// with its covers on. Nothing is shown from here: a book that has left the shelf is simply never drawn.
import type { BookSummary } from "../../shared/types.ts";
import { latestRead, nextUp, splitPinned } from "./bookText.ts";

/** The covers of a first screen: three rows of a wide shelf. */
export const FIRST_COVERS = 15;

// Held on to, so that the browser does: an <img> with the address of a picture its page already has is drawn at once.
const covers = new Map<string, HTMLImageElement>();

/** It carries when the reader chose the picture, so a replaced cover is a new picture on the page at once. */
export function coverAddress(book: Pick<BookSummary, "id" | "coverAt">): string {
  return `/api/books/${book.id}/cover${book.coverAt ? `?v=${encodeURIComponent(book.coverAt)}` : ""}`;
}

/** Loads the covers the library opens with: the two cards' and the first of the shelf, in the order it draws them. */
export function readyCovers(books: BookSummary[]): void {
  const { pinned, rest } = splitPinned(books);
  const last = latestRead(books);
  for (const book of [last, nextUp(books, last), ...[...pinned, ...rest].slice(0, FIRST_COVERS)]) {
    if (!book?.hasCover) continue;
    const address = coverAddress(book);
    if (covers.has(address)) continue;
    const cover = new Image();
    cover.src = address;
    covers.set(address, cover);
  }
}

/** Whether the cover at `address` is here already. */
export function coverReady(address: string): boolean {
  const cover = covers.get(address);
  return cover !== undefined && cover.complete && cover.naturalWidth > 0;
}

/** On sign out: the next person at this browser finds none of them. */
export function forgetCovers(): void {
  covers.clear();
}
