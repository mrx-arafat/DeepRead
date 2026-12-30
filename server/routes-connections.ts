import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { MAX_CONNECTED_CHARS, MAX_CONNECTED_TITLE_CHARS, MAX_CONNECTIONS, MAX_WHY_CHARS, samePassage, savedPassages } from "../shared/connections.ts";
import type { SavedBook, SavedPassages } from "../shared/connections.ts";
import { kept } from "../shared/notes.ts";
import type { BookSummary, ConnectedPassage, Connection } from "../shared/types.ts";
import type { AppEnv } from "./app-env.ts";
import { apiError, invalidBody, invalidId, isRecord, readJsonObject, readString } from "./http.ts";
import { LibraryClosedError } from "./library.ts";
import type { Library } from "./library.ts";
import { movedPassage } from "./move-places.ts";
import { revalidatedJson } from "./routes-books.ts";
import { bookOf } from "./routes-words.ts";
import { isReadableBookId } from "./shares.ts";

const MAX_ID_CHARS = 200;
/** Two of the longest passages and a thought, in a script of three bytes a letter, with their titles. */
const MAX_BODY_BYTES = 48 * 1024;
const PASSAGE_FIELDS: Record<keyof ConnectedPassage, true> = { bookId: true, bookTitle: true, chapterId: true, chapterTitle: true, blockId: true, offset: true, quote: true };
const FIELDS: Record<keyof Connection, true> = { id: true, ends: true, why: true, madeAt: true };

const hasOnly = (value: Record<string, unknown>, fields: Record<string, true>): boolean => Object.keys(value).every((key) => Object.hasOwn(fields, key));

function readPassage(value: unknown): ConnectedPassage | null {
  if (!isRecord(value) || !hasOnly(value, PASSAGE_FIELDS)) return null;
  const bookId = readString(value, "bookId", MAX_ID_CHARS);
  const bookTitle = readString(value, "bookTitle", MAX_CONNECTED_TITLE_CHARS);
  const chapterId = readString(value, "chapterId", MAX_ID_CHARS);
  const chapterTitle = readString(value, "chapterTitle", MAX_CONNECTED_TITLE_CHARS);
  const blockId = readString(value, "blockId", MAX_ID_CHARS);
  const quote = readString(value, "quote", MAX_CONNECTED_CHARS);
  const { offset } = value;
  if (!bookId || !bookTitle || !chapterId || !chapterTitle || !blockId || !quote || !isReadableBookId(bookId)) return null;
  if (offset !== undefined && !(Number.isSafeInteger(offset) && (offset as number) >= 0)) return null;
  return { bookId, bookTitle, chapterId, chapterTitle, blockId, ...(offset !== undefined && { offset: offset as number }), quote };
}

/** A connection in a request body, or null when it is not exactly one. */
function readConnection(body: Record<string, unknown>): Connection | null {
  if (!hasOnly(body, FIELDS) || !Array.isArray(body.ends) || body.ends.length !== 2) return null;
  const id = readString(body, "id", MAX_ID_CHARS);
  const [first, second] = body.ends.map(readPassage);
  const why = body.why === undefined ? undefined : readString(body, "why", MAX_WHY_CHARS);
  const madeAt = readString(body, "madeAt", 40);
  if (!id || !first || !second || why === null || !madeAt || new Date(madeAt).toJSON() !== madeAt) return null;
  // A passage says nothing about itself.
  if (samePassage(first, second)) return null;
  return { id, ends: [first, second], ...(why !== undefined && { why }), madeAt };
}

/** A passage where its words are by now: it can have waited in a browser while its book was read again. */
async function placed(library: Library, passage: ConnectedPassage): Promise<ConnectedPassage> {
  const book = await bookOf(library, passage.bookId);
  return { ...passage, ...(book && movedPassage(book, passage, passage.quote)) };
}

/** How long one part of the shelf's answer may take. The reader chooses among these books while the next part is read. */
const PART_MS = 1_000;
// Books read at once: a store over the network waits less.
const BATCH = 8;

/** What the reader saved from one book; null when that is nothing, or cannot be read just now. */
async function savedIn(library: Library, { id, title, progress, addedAt }: BookSummary): Promise<SavedBook | null> {
  try {
    const notes = (await library.notes(id)) ?? [];
    // The book itself, for its chapters' names, only when something of it was saved.
    const book = notes.some(kept) ? await library.book(id, true) : null;
    const passages = book ? savedPassages(notes, book.chapters) : [];
    return passages.length > 0 ? { bookId: id, bookTitle: title, readAt: progress?.updatedAt ?? addedAt, passages } : null;
  } catch (error) {
    if (error instanceof LibraryClosedError) throw error;
    // One damaged book does not hide what was saved from the others.
    console.warn(`could not list what was saved from ${id}:`, error);
    return null;
  }
}

/**
 * One part of what the reader saved from the books on their shelf, their own and those shared with them, for choosing
 * the other passage of a connection. The shelf itself says which books those are, and it goes through them by id, from
 * the one after `after`, as a search of the shelf does (routes-search.ts). No index.
 */
export async function savedInShelf(library: Library, after: string | null, signal?: AbortSignal, partMs = PART_MS): Promise<SavedPassages> {
  const waiting = (await library.list()).sort((a, b) => (a.id < b.id ? -1 : 1)).filter(({ id }) => after === null || id > after);
  const deadline = performance.now() + partMs;
  const books: SavedBook[] = [];
  for (let at = 0; at < waiting.length; at += BATCH) {
    // Nobody is waiting for the answer any more, or this part has taken its time: the first books always count.
    if (at > 0 && (signal?.aborted || performance.now() >= deadline)) return { books, next: waiting[at - 1]!.id };
    const batch = await Promise.all(waiting.slice(at, at + BATCH).map((book) => savedIn(library, book)));
    books.push(...batch.filter((book) => book !== null));
  }
  return { books, next: null };
}

/** My connections: the reader's own, whichever two books each came from. */
export function connectionsRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // Asked each time a book or the library opens: unchanged, it answers 304 without the connections.
  routes.get("/", async (c) => revalidatedJson(c, JSON.stringify(await c.var.library.connections())));

  routes.get("/passages", async (c) => {
    const after = c.req.query("after") ?? null;
    if (after !== null && !isReadableBookId(after)) return invalidId(c);
    c.header("Cache-Control", "private, no-store");
    return c.json(await savedInShelf(c.var.library, after, c.req.raw.signal));
  });

  // One connection at a time, never the whole list: a list sent from one device would wipe those made on another.
  routes.put("/:connectionId", bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => invalidBody(c, "the connection is too large.") }), async (c) => {
    const body = await readJsonObject(c);
    const connection = body && readConnection(body);
    if (!connection || connection.id !== c.req.param("connectionId")) return invalidBody(c, "send one connection as JSON, with its id in the address.");
    const [first, second] = connection.ends;
    const ends: Connection["ends"] = [await placed(c.var.library, first), await placed(c.var.library, second)];
    if (await c.var.library.changeConnections({ kind: "put", connection: { ...connection, ends } })) return c.body(null, 204);
    return apiError(c, 409, "connections_full", `My connections is full at ${MAX_CONNECTIONS.toLocaleString("en-US")}. Remove some to make more.`);
  });

  // Gone already is what was asked for, so it is no failure.
  routes.delete("/:connectionId", async (c) => {
    const id = c.req.param("connectionId");
    if (id.length > MAX_ID_CHARS) return invalidBody(c, "that connection id is too long.");
    await c.var.library.changeConnections({ kind: "remove", id });
    return c.body(null, 204);
  });

  return routes;
}
