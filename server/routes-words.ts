import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { MAX_KEPT_WORDS, MAX_WORD_CHARS, MAX_WORD_LINE_CHARS, MAX_WORD_MEANING_CHARS, MAX_WORD_TITLE_CHARS } from "../shared/words.ts";
import type { KeptWord, ParsedBook } from "../shared/types.ts";
import type { AppEnv } from "./app-env.ts";
import { apiError, invalidBody, isLangCode, readJsonObject, readString } from "./http.ts";
import { LibraryClosedError } from "./library.ts";
import type { Library } from "./library.ts";
import { movedPassage } from "./move-places.ts";
import { revalidatedJson } from "./routes-books.ts";
import { isReadableBookId } from "./shares.ts";

const MAX_ID_CHARS = 200;
const FIELDS: Record<keyof KeptWord, true> = {
  id: true, word: true, native: true, meaning: true, lang: true, line: true, lineOffset: true, bookId: true,
  bookTitle: true, chapterId: true, chapterTitle: true, blockId: true, offset: true, keptAt: true,
};

const isOffset = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** A kept word in a request body, or null when it is not exactly one. */
function readWord(body: Record<string, unknown>): KeptWord | null {
  if (!Object.keys(body).every((key) => Object.hasOwn(FIELDS, key))) return null;
  const id = readString(body, "id", MAX_ID_CHARS);
  const word = readString(body, "word", MAX_WORD_CHARS);
  const native = readString(body, "native", MAX_WORD_MEANING_CHARS);
  const meaning = body.meaning === undefined ? undefined : readString(body, "meaning", MAX_WORD_MEANING_CHARS);
  const line = readString(body, "line", MAX_WORD_LINE_CHARS);
  const bookId = readString(body, "bookId", MAX_ID_CHARS);
  const bookTitle = readString(body, "bookTitle", MAX_WORD_TITLE_CHARS);
  const chapterId = readString(body, "chapterId", MAX_ID_CHARS);
  const chapterTitle = readString(body, "chapterTitle", MAX_WORD_TITLE_CHARS);
  const blockId = readString(body, "blockId", MAX_ID_CHARS);
  const keptAt = readString(body, "keptAt", 40);
  const { lang, lineOffset, offset } = body;
  if (!id || !word || !native || meaning === null || !line || !bookId || !bookTitle || !chapterId || !chapterTitle || !blockId || !keptAt) return null;
  if (!isLangCode(lang) || !isOffset(lineOffset) || !isOffset(offset) || !isReadableBookId(bookId)) return null;
  // The word is marked in its line wherever it is shown, so it has to be there.
  if (!line.startsWith(word, lineOffset) || new Date(keptAt).toJSON() !== keptAt) return null;
  return { id, word, native, ...(meaning !== undefined && { meaning }), lang, line, lineOffset, bookId, bookTitle, chapterId, chapterTitle, blockId, offset, keptAt };
}

/** The book something was kept from, to see that its place is still right; null when it is gone, or cannot be read just now: that keeps nothing from being kept. */
export async function bookOf(library: Library, id: string): Promise<ParsedBook | null> {
  try {
    return await library.book(id);
  } catch (error) {
    if (error instanceof LibraryClosedError) throw error;
    console.warn(`could not check a place in ${id}:`, error);
    return null;
  }
}

/** The word where its line is by now: it can have waited in a browser while its book was read again. */
async function placed(library: Library, word: KeptWord): Promise<KeptWord> {
  const book = await bookOf(library, word.bookId);
  const moved = book && movedPassage(book, word, word.line.slice(word.lineOffset), word.line.slice(0, word.lineOffset));
  return moved ? { ...word, chapterId: moved.chapterId, blockId: moved.blockId, offset: moved.offset } : word;
}

/** My words: the reader's own, whichever book each came from. */
export function wordsRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // Asked each time a book or the library opens: unchanged, it answers 304 without the words.
  routes.get("/", async (c) => revalidatedJson(c, JSON.stringify(await c.var.library.words())));

  // One word at a time, never the whole list: a list sent from one device would wipe words kept on another.
  routes.put("/:wordId", bodyLimit({ maxSize: 16 * 1024, onError: (c) => invalidBody(c, "the word is too large.") }), async (c) => {
    const body = await readJsonObject(c);
    const word = body && readWord(body);
    if (!word || word.id !== c.req.param("wordId")) return invalidBody(c, "send one kept word as JSON, with its id in the address.");
    if (await c.var.library.changeWords({ kind: "put", word: await placed(c.var.library, word) })) return c.body(null, 204);
    return apiError(c, 409, "words_full", `My words is full at ${MAX_KEPT_WORDS.toLocaleString("en-US")}. Remove some to keep more.`);
  });

  // Gone already is what was asked for, so it is no failure.
  routes.delete("/:wordId", async (c) => {
    const id = c.req.param("wordId");
    if (id.length > MAX_ID_CHARS) return invalidBody(c, "that word id is too long.");
    await c.var.library.changeWords({ kind: "remove", id });
    return c.body(null, 204);
  });

  return routes;
}
