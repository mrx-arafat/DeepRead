// The passages a reader connects ("My connections"). The page shows a change at once and DeepRead stores it, each
// applying it with this same function, as with kept words (words.ts) and notes (notes.ts). Connections go one at a time,
// never as a whole list, so those made on another device in the meantime stay.
import { kept } from "./notes.ts";
import type { BookDetail, ConnectedPassage, Connection, Note } from "./types.ts";

/** The most a reader keeps. The list is one file, read and written whole, so it has an end. */
export const MAX_CONNECTIONS = 1_000;
/** As long as a note's passage may be, so whatever was saved can be connected. */
export const MAX_CONNECTED_CHARS = 5_000;
export const MAX_WHY_CHARS = 1_000;
export const MAX_CONNECTED_TITLE_CHARS = 200;

export type ConnectionChange = { kind: "put"; connection: Connection } | { kind: "remove"; id: string };

/** What the reader saved from one book, the one saved last first. `readAt`: when they last read it (ISO 8601). */
export type SavedBook = { bookId: string; bookTitle: string; readAt: string; passages: SavedPassage[] };
export type SavedPassage = Omit<ConnectedPassage, "bookId" | "bookTitle">;
/** One part of the reader's shelf; the next one is asked for after the book `next`. */
export type SavedPassages = { books: SavedBook[]; next: string | null };

type Place = Pick<ConnectedPassage, "chapterId" | "blockId" | "offset" | "quote">;

/** A line without the full stop, quote mark or space at its ends, and where it then starts: a finger catches them or not. */
function bare({ quote, offset }: Place): { words: string; at: number | undefined } {
  const lead = quote.search(/[\p{L}\p{N}]/u);
  if (lead < 0) return { words: quote, at: offset };
  return { words: quote.slice(lead).replace(/[^\p{L}\p{N}\p{M}]+$/u, ""), at: offset === undefined ? undefined : offset + lead };
}

/** Whether two are the same words at the same place. One saved before offsets were kept matches the same words in its paragraph. */
export function samePlace(a: Place, b: Place): boolean {
  if (a.chapterId !== b.chapterId || a.blockId !== b.blockId) return false;
  const [one, two] = [bare(a), bare(b)];
  return one.words === two.words && (one.at === two.at || one.at === undefined || two.at === undefined);
}

/** The same for a line caught with its full stop and without. */
export function placeKey(place: Place): string {
  const { words, at } = bare(place);
  return JSON.stringify([place.chapterId, place.blockId, at ?? null, words]);
}

export const samePassage = (a: Place & { bookId: string }, b: Place & { bookId: string }): boolean => a.bookId === b.bookId && samePlace(a, b);

/** The other passage of a connection, seen from one of its two; null when `passage` is neither. */
export function otherEnd(connection: Connection, passage: Place & { bookId: string }): ConnectedPassage | null {
  const [first, second] = connection.ends;
  return samePassage(first, passage) ? second : samePassage(second, passage) ? first : null;
}

/** Whether two connect the same passages, whichever came first: made twice (on two devices), it is one. */
export function samePair(a: Connection, b: Connection): boolean {
  const other = otherEnd(b, a.ends[0]);
  return other !== null && samePassage(other, a.ends[1]);
}

/** A changed connection keeps its place in the list; a new one goes to the end. */
export function applyConnectionChange(connections: readonly Connection[], change: ConnectionChange): Connection[] {
  if (change.kind === "remove") return connections.filter((connection) => connection.id !== change.id);
  const { connection } = change;
  const at = connections.findIndex(({ id }) => id === connection.id);
  const others = (list: readonly Connection[]): Connection[] => list.filter((old) => old.id !== connection.id && !samePair(old, connection));
  return at === -1 ? [...others(connections), connection] : [...others(connections.slice(0, at)), connection, ...others(connections.slice(at + 1))];
}

/** The passages among a book's notes that can be connected, the one saved last first, each once. */
export function savedPassages(notes: readonly Note[], chapters: Pick<BookDetail["chapters"][number], "id" | "title">[]): SavedPassage[] {
  const titles = new Map(chapters.map(({ id, title }) => [id, title]));
  const found: SavedPassage[] = [];
  for (const { chapterId, blockId, quote, offset } of notes.filter(kept).reverse()) {
    const chapterTitle = titles.get(chapterId);
    // A thought about a chapter as a whole has no passage, and a chapter the book no longer has cannot be opened.
    if (!quote.trim() || chapterTitle === undefined) continue;
    const passage = { chapterId, chapterTitle, blockId, ...(offset !== undefined && { offset }), quote };
    if (!found.some((other) => samePlace(other, passage))) found.push(passage);
  }
  return found;
}
