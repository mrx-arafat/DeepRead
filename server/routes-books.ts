import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { constants, gzip } from "node:zlib";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { findClassic } from "../shared/catalog.ts";
import { SignInRefused, SourceSays } from "./sources/kept.ts";
import type { BookSource, CollectionsSource, SourceEntry, SourcePage } from "../shared/collections.ts";
import { loadSources } from "./sources/registry.ts";
import {
  isHighlightColor,
  MAX_ASK_ANSWER_CHARS,
  MAX_ASK_ANSWERS,
  MAX_ASK_AROUND_CHARS,
  MAX_ASK_MODEL_ID_CHARS,
  MAX_ASK_MODEL_NAME_CHARS,
  MAX_ASK_QUESTION_CHARS,
  MAX_ASK_SOURCE_CHARS,
  MAX_ASK_SOURCES,
  MAX_ASK_TURNS,
  MAX_REFLECTION_CHARS,
  MAX_SAVED_ANSWER_CHARS,
} from "../shared/types.ts";
import type { ApiError, AskAnswerer, AskSource, AskTurn, BookUpdate, Chapter, Note, ParsedBook, PlaceSeen, ReadingProgress, ResumeContextResponse } from "../shared/types.ts";
import { resumeText } from "../shared/resumeText.ts";
import { lostSentence } from "../shared/unread-pages.ts";
import type { AppEnv } from "./app-env.ts";
import type { ParseEpub, ParsePdf, RenderCover } from "./deps.ts";
import {
  apiError,
  blockNotFound,
  bookNotFound,
  chapterNotFound,
  invalidBody,
  invalidId,
  isExplainMode,
  isLangCode,
  isRecord,
  readJsonObject,
  readString,
  runsDeepRead,
  sharedReadOnly,
  tooLong,
} from "./http.ts";
import { LibraryClosedError, slugify, StorageFullError } from "./library.ts";
import type { StoredPdf } from "./library.ts";
import { epubStream } from "./epub-export.ts";
import { epubAddress, fetchBook as fetchFromSource } from "./catalog-fetch.ts";
import type { FetchBook } from "./catalog-fetch.ts";
import { isPhotoFile, MAX_PHOTO_BYTES } from "./avatar.ts";
import { chosenCover } from "./cover-image.ts";
import { ParseError } from "./parser/errors.ts";
import { parseEpub as readEpub } from "./parser/index.ts";
import { createParseGate, releaseWhenDone } from "./parse-gate.ts";
import { createUploadJobs } from "./upload-jobs.ts";
import { isReadableBookId, parseSharedBookId } from "./shares.ts";
import type { ReviewJobs } from "./pdf-review/jobs.ts";
import { titleFromFileName } from "./upload-name.ts";
import { createFigureVariants, figureWidth } from "./figure-variants.ts";
import type { FigureVariants } from "./figure-variants.ts";

export const MAX_UPLOAD_BYTES = 300 * 1024 * 1024;
// Multipart framing adds a little to the file itself; the exact file size is checked after parsing.
const MULTIPART_SLACK_BYTES = 1024 * 1024;
const PDF_MAGIC = "%PDF-";
const EPUB_MAGIC = "PK\u0003\u0004";
const MAX_ID_FIELD = 200;
/** A time or a mark a page sends with a place (PlaceSeen). */
const MAX_SEEN_FIELD = 64;
// Counted in UTF-16 units, the same way the edit form's maxLength counts, so the form never allows what the server refuses.
const MAX_TITLE_CHARS = 200;
const MAX_AUTHOR_CHARS = 120;
// The longest passage the reader can ask about (routes-ai.ts takes the same).
const MAX_QUOTE_CHARS = 5_000;
const gzipAsync = promisify(gzip);

/** Checks a PATCH body field by field; the Response is the 400 to send instead. */
function readBookUpdate(c: Context, body: Record<string, unknown>): BookUpdate | Response {
  const update: BookUpdate = {};

  if (Object.hasOwn(body, "title")) {
    const { title } = body;
    if (typeof title !== "string") return apiError(c, 400, "invalid_title", "The title must be text.");
    const trimmed = title.trim();
    if (trimmed === "") return apiError(c, 400, "invalid_title", "The title cannot be empty. Type a title for this book.");
    if (trimmed.length > MAX_TITLE_CHARS) {
      return apiError(c, 400, "invalid_title", `The title is too long. Keep it to ${MAX_TITLE_CHARS} characters or fewer.`);
    }
    update.title = trimmed;
  }

  if (Object.hasOwn(body, "author")) {
    const { author } = body;
    if (author !== null && typeof author !== "string") {
      return apiError(c, 400, "invalid_author", "The author must be text, or empty to remove it.");
    }
    const trimmed = author?.trim() ?? "";
    if (trimmed.length > MAX_AUTHOR_CHARS) {
      return apiError(c, 400, "invalid_author", `The author is too long. Keep it to ${MAX_AUTHOR_CHARS} characters or fewer.`);
    }
    update.author = trimmed === "" ? null : trimmed;
  }

  if (update.title === undefined && update.author === undefined) {
    return apiError(c, 400, "invalid_request", "Nothing to change. Send a new title, a new author, or both.");
  }
  return update;
}

/** Streams the upload to disk while hashing it, so a big PDF is never copied around in memory twice. */
async function saveUpload(file: File, destination: string): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(
    Readable.fromWeb(file.stream() as unknown as NodeReadableStream),
    async function* (source: AsyncIterable<Uint8Array>) {
      for await (const chunk of source) {
        hash.update(chunk);
        yield chunk;
      }
    },
    createWriteStream(destination),
  );
  return hash.digest("hex");
}

/** A place in a block's text. */
const isOffset = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

/** Whether `value` has no field but those named: the reader's questions are kept exactly as their type says, with nothing else. */
const hasOnly = (value: Record<string, unknown>, fields: readonly string[]): boolean => Object.keys(value).every((field) => fields.includes(field));

/** The words of the book on one side of a source's line. There may be none: the line can be all of its paragraph. */
const isAround = (value: unknown): value is string => typeof value === "string" && value.length <= MAX_ASK_AROUND_CHARS;

/** What a page says of the server's places with one it saves, or null when that is not what it sent. */
function placeSeen(value: unknown): PlaceSeen | null {
  if (!isRecord(value)) return null;
  const { known, mark, settled } = value;
  const text = (field: unknown): field is string | undefined => field === undefined || (typeof field === "string" && field !== "" && field.length <= MAX_SEEN_FIELD);
  if (!(known === null || text(known)) || !text(mark) || !text(settled)) return null;
  return { ...(known !== undefined && { known }), ...(mark !== undefined && { mark }), ...(settled !== undefined && { settled }) };
}

/** The model that wrote an answer, by the name it had then. */
function readAnswerer(value: unknown): AskAnswerer | null {
  if (!isRecord(value) || !hasOnly(value, ["id", "name", "service"])) return null;
  const id = readString(value, "id", MAX_ASK_MODEL_ID_CHARS);
  const name = readString(value, "name", MAX_ASK_MODEL_NAME_CHARS);
  if (!id || !name || value.service === undefined) return id && name ? { id, name } : null;
  const service = readString(value, "service", MAX_ASK_MODEL_NAME_CHARS);
  return service ? { id, name, service } : null;
}

/** Whether a thread is within what a note keeps: so many questions, each with so many answers, and a question first. */
function threadFits(turns: AskTurn[]): boolean {
  let questions = 0;
  let answers = 0;
  for (const turn of turns) {
    if (turn.again) answers += 1;
    else [questions, answers] = [questions + 1, 1];
    if (questions === 0 || answers > MAX_ASK_ANSWERS) return false;
  }
  return questions <= MAX_ASK_TURNS;
}

/** One question of an ask note with its answer, or null when it is not one. Every mark "[[n]]" in the answer needs source n. */
function readAskTurn(value: unknown): AskTurn | null {
  if (!isRecord(value) || !hasOnly(value, ["question", "scope", "answer", "sources", "by", "again"])) return null;
  const question = readString(value, "question", MAX_ASK_QUESTION_CHARS);
  const answer = readString(value, "answer", MAX_ASK_ANSWER_CHARS);
  const { scope, sources, again } = value;
  const by = value.by === undefined ? undefined : readAnswerer(value.by);
  if (by === null || (again !== undefined && again !== true)) return null;
  if (!question || !answer || (scope !== "read" && scope !== "book") || !Array.isArray(sources) || sources.length > MAX_ASK_SOURCES) return null;
  const lines: AskSource[] = [];
  for (const source of sources) {
    if (!isRecord(source) || !hasOnly(source, ["chapterId", "blockId", "offset", "quote", "before", "after", "part"])) return null;
    const chapterId = readString(source, "chapterId", MAX_ID_FIELD);
    const blockId = readString(source, "blockId", MAX_ID_FIELD);
    const quote = readString(source, "quote", MAX_ASK_SOURCE_CHARS);
    const { offset, before, after, part } = source;
    if (!chapterId || !blockId || !quote || !isOffset(offset) || !isAround(before) || !isAround(after)) return null;
    // How far into its chapter the line stands, from 0 to 1. The comparison is false for a value that is no number at all.
    if (typeof part !== "number" || !(part >= 0 && part <= 1)) return null;
    lines.push({ chapterId, blockId, offset, quote, before, after, part });
  }
  for (const mark of answer.matchAll(/\[\[(\d+)\]\]/g)) {
    if (Number(mark[1]) < 1 || Number(mark[1]) > lines.length) return null;
  }
  return { question, scope, answer, sources: lines, ...(by && { by }), ...(again && { again }) };
}

/** A note in a request body, or null when it is not one. */
function readNote(value: unknown): Note | null {
  if (!isRecord(value)) return null;
  const id = readString(value, "id", MAX_ID_FIELD);
  const chapterId = readString(value, "chapterId", MAX_ID_FIELD);
  const blockId = readString(value, "blockId", MAX_ID_FIELD);
  const { quote, mode, lang, color, offset, text, savedAnswer, answer } = value;
  if (!id || !chapterId || !blockId || typeof quote !== "string" || quote.length > MAX_QUOTE_CHARS || !isLangCode(lang)) return null;
  if (mode === "reflection") {
    const placed = typeof offset === "number" && Number.isInteger(offset) && offset >= 0;
    return placed && typeof text === "string" && text.trim() !== "" && text.length <= MAX_REFLECTION_CHARS && color === undefined && savedAnswer === undefined && answer === undefined
      ? { id, chapterId, blockId, quote, lang, mode, offset, text } : null;
  }
  if (mode === "bookmark") {
    const placed = typeof offset === "number" && Number.isInteger(offset) && offset >= 0;
    return placed && quote.trim() !== "" && color === undefined && text === undefined && savedAnswer === undefined && answer === undefined
      ? { id, chapterId, blockId, quote, lang, mode, offset } : null;
  }
  // The reader's own questions about a passage, with their answers. A chapter's own Ask box has no passage, so the quote
  // may be empty. It is the one note whose every field is checked and nothing else is let in: its answers and the lines
  // of the book under them are shown again exactly as they are kept.
  if (mode === "ask") {
    const { turns, saved } = value;
    if (!hasOnly(value, ["id", "chapterId", "blockId", "quote", "lang", "mode", "offset", "turns", "saved"])) return null;
    if ((offset !== undefined && !isOffset(offset)) || (saved !== undefined && saved !== true)) return null;
    if (!Array.isArray(turns) || turns.length === 0 || turns.length > MAX_ASK_TURNS * MAX_ASK_ANSWERS) return null;
    const kept = turns.map(readAskTurn).filter((turn) => turn !== null);
    return kept.length === turns.length && threadFits(kept)
      ? { id, chapterId, blockId, quote, lang, mode, ...(offset === undefined ? {} : { offset }), turns: kept, ...(saved ? { saved } : {}) }
      : null;
  }
  // A highlight is the reader's own mark, never a question for the AI: only it has a colour and a place in its paragraph.
  if (mode === "highlight") {
    const placed = typeof offset === "number" && Number.isInteger(offset) && offset >= 0;
    return isHighlightColor(color) && placed && quote.trim() !== "" && text === undefined && savedAnswer === undefined && answer === undefined
      ? { id, chapterId, blockId, quote, lang, mode, color, offset } : null;
  }
  if (!isExplainMode(mode) || color !== undefined || text !== undefined ||
      (offset !== undefined && (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0)) ||
      (savedAnswer !== undefined && (typeof savedAnswer !== "string" || savedAnswer.trim() === "" || savedAnswer.length > MAX_SAVED_ANSWER_CHARS)) ||
      (answer !== undefined && (typeof answer !== "string" || answer.trim() === "" || answer.length > MAX_SAVED_ANSWER_CHARS))) return null;
  return { id, chapterId, blockId, quote, mode, lang,
    ...(offset === undefined ? {} : { offset }), ...(savedAnswer === undefined ? {} : { savedAnswer }), ...(answer === undefined ? {} : { answer }) };
}

const storageFull = (c: Context, error: StorageFullError): Response => apiError(c, 507, "storage_full", error.message);

/** A book shared with the reader is theirs to read in DeepRead, not to take away: its PDF stays with its owner. */
const sharedPdfOwnerOnly = (c: Context, owner: string | undefined): Response =>
  apiError(c, 403, "shared_pdf_owner_only", `${owner ?? "Its owner"} shared this book with you to read here. The PDF file itself stays with them.`);

type ByteRange = { start: number; end: number };

/** "unsatisfiable" is a valid range that lies outside the file; null means no usable Range header. */
function parseRange(header: string | undefined, size: number): ByteRange | "unsatisfiable" | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  // Multi-range requests and malformed headers are ignored, which the HTTP spec allows: we send the whole file.
  if (!match || (match[1] === "" && match[2] === "")) return null;
  const [, first = "", last = ""] = match;
  if (first === "") {
    const suffix = Number(last);
    return suffix === 0 ? "unsatisfiable" : { start: Math.max(size - suffix, 0), end: size - 1 };
  }
  const start = Number(first);
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
  return start >= size || start > end ? "unsatisfiable" : { start, end };
}

async function sendPdf(c: Context, pdf: StoredPdf): Promise<Response> {
  const { size } = pdf;
  const headers = {
    "Content-Type": "application/pdf",
    "Accept-Ranges": "bytes",
    // Never kept by the browser: the next reader at it must not find the file at its address.
    "Cache-Control": "private, no-store",
  };
  const range = parseRange(c.req.header("range"), size);
  if (range === "unsatisfiable") {
    return c.body(null, 416, { ...headers, "Content-Range": `bytes */${size}` });
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  const partial = {
    ...headers,
    "Content-Length": String(end - start + 1),
    ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
  };
  const status = range ? 206 : 200;
  if (c.req.method === "HEAD") return c.body(null, status, partial);
  const body = await pdf.stream({ start, end });
  // Removed since its size was looked up.
  if (!body) return bookNotFound(c);
  // The reader went away while it was being opened: nothing will read it, so it must not hold the file or connection.
  if (c.req.raw.signal.aborted) {
    await body.cancel();
    // 499, "client closed request": nobody is there to read it.
    return new Response(null, { status: 499 });
  }
  return c.body(body, status, partial);
}

/** A strong validator for exactly these bytes: the same bytes always give the same tag. */
const strongTag = (source: string | Uint8Array): string => `"${createHash("sha256").update(source).digest("base64url").slice(0, 27)}"`;

/** Whether If-None-Match names `tag`. A weak tag matches too, since revalidation is a weak comparison. */
function notModified(c: Context, tag: string): boolean {
  const header = c.req.header("if-none-match");
  return header !== undefined && header.split(",").some((candidate) => candidate.trim().replace(/^W\//, "") === tag);
}

// Figures always revalidate, so a reader whose share has ended loses the image on the next request, not after a day.
const figureHeaders = (etag: string): Record<string, string> => ({
  "Content-Type": "image/png",
  "Cache-Control": "private, no-cache",
  ETag: etag,
  "X-Content-Type-Options": "nosniff",
});

/** JSON that revalidates: the tag is the hash of the bytes sent, so an unchanged body answers 304 without one. */
export function revalidatedJson(c: Context, text: string): Response {
  const headers = { "Content-Type": "application/json", "Cache-Control": "private, no-cache", ETag: strongTag(text) };
  return notModified(c, headers.ETag) ? c.body(null, 304, headers) : c.body(text, 200, headers);
}

/** Whether the client takes gzip: Accept-Encoding names it, and not with q=0. Browsers do, and so does Cloudflare's tunnel. */
function takesGzip(c: Context): boolean {
  return (c.req.header("accept-encoding") ?? "").split(",").some((part) => {
    const [coding, ...params] = part.split(";").map((piece) => piece.trim().toLowerCase());
    return coding === "gzip" && !params.some((param) => /^q=0(?:\.0*)?$/.test(param));
  });
}

// Smaller than this, gzip saves too little to bother. Its fastest level: on a big chapter it takes a third of the time of
// the default level for a body 7% bigger (17 KB instead of 16 KB, from 62 KB).
const MIN_GZIP_CHARS = 1024;

/** A JSON response made once and sent many times: its text, its tag, and its gzip once a client has taken it. */
export type JsonBody = { readonly text: string; readonly tag: string; gzipped?: Promise<Uint8Array<ArrayBuffer> | null> };

export function jsonBody(text: string): JsonBody {
  return { text, tag: strongTag(text) };
}

// A chapter's JSON, its tag and its gzip, each made once: library.ts never changes a parsed book it has loaded, so neither
// do they. Keyed by the parsed chapter itself, so they go when library.ts lets that book go.
const chapterBodies = new WeakMap<Chapter, JsonBody>();

function chapterBody(chapter: Chapter): JsonBody {
  let body = chapterBodies.get(chapter);
  if (!body) {
    body = jsonBody(JSON.stringify(chapter));
    chapterBodies.set(chapter, body);
  }
  return body;
}

/**
 * A chapter, gzipped for a client that takes it: a chapter is the biggest JSON the reader fetches, and a phone reaching
 * DeepRead through the tunnel waits on the home connection's upload for every byte of it.
 */
const sendChapter = (c: Context, chapter: Chapter): Promise<Response> => sendJsonBody(c, chapterBody(chapter));

/**
 * `body` with its tag, revalidating, and gzipped for a client that takes it, compressed the first time one does. For the
 * big JSON the reader fetches (chapters and their translations), where the bytes on the wire are what a reader waits for.
 */
export async function sendJsonBody(c: Context, body: JsonBody): Promise<Response> {
  const headers = { "Content-Type": "application/json", "Cache-Control": "private, no-cache", ETag: body.tag, Vary: "Accept-Encoding" };
  const zip = takesGzip(c) && body.text.length >= MIN_GZIP_CHARS;
  // The gzip is another encoding of the same JSON, so its tag is the same one marked weak (as a weak comparison matches).
  if (zip) headers.ETag = `W/${body.tag}`;
  if (notModified(c, body.tag)) return c.body(null, 304, headers);
  if (zip) {
    body.gzipped ??= gzipAsync(body.text, { level: constants.Z_BEST_SPEED }).then(
      (zipped) => new Uint8Array(zipped),
      (error: unknown) => {
        // Never expected; the JSON as it is still answers.
        console.warn("could not gzip a response:", error);
        return null;
      },
    );
    const zipped = await body.gzipped;
    if (zipped) return c.body(zipped, 200, { ...headers, "Content-Encoding": "gzip" });
  }
  return c.body(body.text, 200, { ...headers, ETag: body.tag });
}

// The Collections sources, read once from the settings: the two built in, then DEEPREAD_OPDS_SOURCES.
let knownSources: Map<string, BookSource> | null = null;
const collectionsSources = (): Map<string, BookSource> => (knownSources ??= loadSources());

// Search pages fetched just now, shared by every reader of this server, so turning back a page or retyping a
// query does not knock on a far-away catalogue again. Small on purpose: forty pages of cards, a minute old at most.
const searchMemory = new Map<string, { at: number; page: SourcePage }>();
const SEARCH_MEMORY_MS = 60_000;

function rememberPage(key: string, page: SourcePage): void {
  if (searchMemory.size > 40) searchMemory.delete(searchMemory.keys().next().value as string);
  searchMemory.set(key, { at: Date.now(), page });
}

type SearchSection = { source: string; displayName: string; provider: string; licence: string; total: number | null; entries: SourceEntry[]; cursor: string | null };

// Merged searches, kept apart from single-source pages: a minute's worth, for turning back or retyping.
const mergedMemory = new Map<string, { at: number; sections: SearchSection[] }>();

function rememberMerged(key: string, sections: SearchSection[]): void {
  if (mergedMemory.size > 40) mergedMemory.delete(mergedMemory.keys().next().value as string);
  mergedMemory.set(key, { at: Date.now(), sections });
}

/** How long the list of sources waits to say how many books one holds: the names matter, the number is a nicety. */
const COUNT_WAIT_MS = 150;

/** What the window is told about one source: who it is, how big, and whether it has shelves. */
async function sourceMeta(source: BookSource): Promise<CollectionsSource> {
  const late = new Promise<null>((resolve) => setTimeout(resolve, COUNT_WAIT_MS, null));
  const count = await Promise.race([source.count?.().catch(() => null) ?? null, late]);
  const base = source.note();
  const note = count === null ? base : `${count.toLocaleString("en-US")} books. ${base ?? ""}`.trim();
  return { name: source.name, displayName: source.displayName, provider: source.provider, licence: source.licence, note, browses: Boolean(source.browse) };
}

/** Lets every source start on what it reads slowly. For the running server; a test never reaches out. */
export function warmCollections(): void {
  for (const source of collectionsSources().values()) source.warm?.();
}

const sendJson = (c: Context, value: unknown): Promise<Response> => sendJsonBody(c, jsonBody(JSON.stringify(value)));

/** A source that did not answer, or that said why it will not. */
function sourceFailed(c: Context, source: BookSource, asked: string, error: unknown): Response {
  if (error instanceof SourceSays) return apiError(c, 503, "source_says", error.message);
  if (error instanceof SignInRefused) {
    console.warn(`${source.name} refused its sign-in in ${error.setting} (${asked}): ${error.message}`);
    const why = runsDeepRead(c)
      ? `${source.displayName} refused its sign-in. Check the username and password of "${source.name}" in ${error.setting}.`
      : `${source.displayName} needs its sign-in checked by whoever runs DeepRead.`;
    return apiError(c, 502, "source_sign_in", why);
  }
  console.warn(`${source.name} did not answer (${asked}):`, error);
  return apiError(c, 502, "source_unreachable", `${source.displayName} did not answer. Try again in a moment.`);
}

/** Browsing and searching the Collections sources: which there are, one source's shelves, and search across them. Mounted at /api. */
export function collectionsRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  const sources = collectionsSources();

  routes.get("/collections", async (c) => c.json(await Promise.all([...sources.values()].map(sourceMeta))));

  // SHORTCUT: only windows opened before the Collections window asked each source by itself still use this. Remove it once
  // nobody can have one of those open (any release after this one).
  routes.get("/collections/search", async (c) => {
    const query = (c.req.query("q") ?? "").trim().slice(0, 120);
    if (!query) return apiError(c, 400, "empty_query", "Type a title, an author, or a subject to search for.");
    const asked = c.req.query("source") ?? "all";
    const chosen = asked === "all" ? [...sources.values()] : sources.get(asked) ? [sources.get(asked)!] : null;
    if (!chosen) return apiError(c, 404, "unknown_source", "That source is not offered here.");
    const key = `merged|${asked}|${query.toLowerCase()}`;
    const remembered = mergedMemory.get(key);
    if (remembered && Date.now() - remembered.at < SEARCH_MEMORY_MS && remembered.sections.length > 0) {
      return c.json({ sections: remembered.sections });
    }
    const settled = await Promise.allSettled(
      chosen.map(async (source): Promise<SearchSection> => {
        const page = await source.search(query, null);
        return { source: source.name, displayName: source.displayName, provider: source.provider, licence: source.licence, total: page.total ?? null, entries: page.entries, cursor: page.cursor };
      }),
    );
    const sections = settled.flatMap((result, index) => {
      if (result.status === "fulfilled") return result.value.entries.length > 0 ? [result.value] : [];
      console.warn(`could not search ${chosen[index]!.name} for "${query}":`, result.reason);
      return [];
    });
    rememberMerged(key, sections);
    return c.json({ sections });
  });

  routes.get("/collections/:name/browse", async (c) => {
    const source = sources.get(c.req.param("name"));
    if (!source) return apiError(c, 404, "unknown_source", "That source is not offered here.");
    if (!source.browse) return apiError(c, 400, "no_browse", `${source.provider} has no shelves to browse.`);
    const category = c.req.query("category") || null;
    const cursor = c.req.query("cursor") || null;
    try {
      const page = await source.browse(category, cursor);
      return await sendJson(c, { source: source.name, entries: page.entries, cursor: page.cursor, total: page.total ?? null });
    } catch (error) {
      return sourceFailed(c, source, `shelf ${category ?? "default"}`, error);
    }
  });

  routes.get("/collections/:name/shelves", async (c) => {
    const source = sources.get(c.req.param("name"));
    if (!source) return apiError(c, 404, "unknown_source", "That source is not offered here.");
    try {
      return await sendJson(c, (await source.shelves?.()) ?? []);
    } catch (error) {
      return sourceFailed(c, source, "its shelves", error);
    }
  });

  // One book in the spotlight: what its source says it is about.
  routes.get("/collections/:name/book/:id", async (c) => {
    const source = sources.get(c.req.param("name"));
    if (!source) return apiError(c, 404, "unknown_source", "That source is not offered here.");
    try {
      const entry = await source.entry(c.req.param("id"));
      return entry ? await sendJson(c, entry) : apiError(c, 404, "unknown_source_entry", "That book is not in this source.");
    } catch (error) {
      return sourceFailed(c, source, "one book", error);
    }
  });

  routes.get("/collections/:name/search", async (c) => {
    const source = sources.get(c.req.param("name"));
    if (!source) return apiError(c, 404, "unknown_source", "That source is not offered here.");
    const query = (c.req.query("q") ?? "").trim().slice(0, 120);
    if (!query) return apiError(c, 400, "empty_query", "Type a title, an author, or a subject to search for.");
    const cursor = c.req.query("cursor") ?? null;
    const key = `${source.name}|${cursor ?? ""}|${query.toLowerCase()}`;
    const remembered = searchMemory.get(key);
    if (remembered && Date.now() - remembered.at < SEARCH_MEMORY_MS) {
      return c.json({ source: source.name, ...remembered.page });
    }
    try {
      const page = await source.search(query, cursor);
      rememberPage(key, page);
      return await sendJson(c, { source: source.name, entries: page.entries, cursor: page.cursor, total: page.total ?? null });
    } catch (error) {
      return sourceFailed(c, source, "a search", error);
    }
  });
  return routes;
}

/** The books of whoever is reading: every route works on c.var.library. */
export function booksRoutes(deps: { parsePdf: ParsePdf; parseEpub?: ParseEpub; renderCover: RenderCover; variant?: FigureVariants; reviewJobs?: ReviewJobs; uploadAnswerMs?: number; fetchBook?: FetchBook }): Hono<AppEnv> {
  const variant = deps.variant ?? createFigureVariants();
  // Shared by every reader of this server: uploads are taken in one at a time (parse-gate.ts).
  const parseGate = createParseGate();
  const uploads = createUploadJobs(deps.uploadAnswerMs);
  const exportGate = createParseGate({ slots: 2, maxWaiting: 0, waitMs: 0 });
  const { parsePdf, parseEpub = readEpub, renderCover, fetchBook = fetchFromSource } = deps;
  // The Collections sources: Project Gutenberg, the Internet Archive, then whatever DEEPREAD_OPDS_SOURCES adds (sources/registry.ts).
  const sources = collectionsSources();
  const routes = new Hono<AppEnv>();

  routes.get("/", async (c) => c.json(await c.var.library.list()));

  routes.post(
    "/",
    bodyLimit({
      maxSize: MAX_UPLOAD_BYTES + MULTIPART_SLACK_BYTES,
      onError: (c) => apiError(c, 413, "too_large", "This book is larger than 300 MB. Try a smaller PDF or EPUB file."),
    }),
    async (c) => {
      // Before the body is read: an upload waiting its turn is not held in memory, and one turned away never is.
      const release = await parseGate.enter();
      if (!release) {
        c.header("Retry-After", "60");
        return apiError(c, 503, "busy", "DeepRead is busy reading other books just now. Try again in a minute.");
      }
      // The cover drawer may outlive a parse that failed: the turn is given back once both are done.
      let drawing: Promise<unknown> = Promise.resolve();
      let reading: Promise<unknown> = Promise.resolve();
      try {
        return await addUpload(
          c,
          (work) => (reading = work),
          (cover) => (drawing = cover),
        );
      } finally {
        // The turn is held until the book is read, which may be well after this request has been answered.
        // renderCover never rejects; a cover that never finishes still gives the turn back after a while.
        const done = (): void => releaseWhenDone(drawing, release);
        void reading.then(done, done);
      }
    },
  );

  // A book from a Collections source: the featured list or any Project Gutenberg number, since the browser sends
  // only an id. Both roads end in the same dedupe (the catalog id) and the same keepBook an upload goes through.
  routes.post("/catalog/:classicId", async (c) => {
    const requested = c.req.param("classicId");
    const classic = findClassic(requested);
    const gutenberg = sources.get("gutenberg")!;
    // For a number beyond the featured list, the feed's own page for it says what the book is called.
    let entry: SourceEntry | null = null;
    try {
      if (!classic) entry = await gutenberg.entry(requested);
    } catch (error) {
      return sourceFailed(c, gutenberg, "a book to add", error);
    }
    if (!classic && !entry) return apiError(c, 404, "unknown_classic", "That book is not in Collections.");
    const title = classic?.title ?? entry?.title ?? requested;
    const { library } = c.var;
    // Asked first, so a book already on the shelf costs its source nothing.
    const existingId = await library.findByCatalogId(requested);
    const existing = existingId ? await library.detail(existingId) : null;
    if (existing) return c.json(existing, 200);
    const release = await parseGate.enter();
    if (!release) {
      c.header("Retry-After", "60");
      return apiError(c, 503, "busy", "DeepRead is busy reading other books just now. Try again in a minute.");
    }
    const work = (async () => {
      // Asked again now it is this request's turn: the same book may have arrived while it waited.
      const nowId = await library.findByCatalogId(requested);
      const already = nowId ? await library.detail(nowId) : null;
      if (already) return c.json(already, 200);
      let bytes: Awaited<ReturnType<FetchBook>>;
      try {
        bytes = classic ? await fetchBook(epubAddress(classic.id)) : await gutenberg.fetch(requested);
      } catch (error) {
        return sourceFailed(c, gutenberg, `the file of ${requested}`, error);
      }
      return keepBook(c, new File([bytes], `${title}.epub`), "epub", () => {}, requested);
    })();
    // An EPUB brings its own cover, so there is no drawer to wait for.
    void work.then(release, release);
    return answerUpload(c, work);
  });

  // A book from any other Collections source: the same road, with the source's own fetcher bringing the file.
  // Sources other than Gutenberg namespace their ids into the catalog id, so a name clash across sources cannot
  // make one book stand in for another.
  routes.post("/from/:name/:sourceId", async (c) => {
    const name = c.req.param("name");
    const sourceId = c.req.param("sourceId");
    const source = sources.get(name);
    if (!source) return apiError(c, 404, "unknown_source", "That source is not offered here.");
    const catalogId = name === "gutenberg" ? sourceId : `${name}:${sourceId}`;
    const { library } = c.var;
    const existingId = await library.findByCatalogId(catalogId);
    const existing = existingId ? await library.detail(existingId) : null;
    if (existing) return c.json(existing, 200);
    let entry: SourceEntry | null;
    try {
      entry = await source.entry(sourceId);
    } catch (error) {
      return sourceFailed(c, source, "a book to add", error);
    }
    if (!entry) return apiError(c, 404, "unknown_source_entry", "That book is not in this source.");
    const release = await parseGate.enter();
    if (!release) {
      c.header("Retry-After", "60");
      return apiError(c, 503, "busy", "DeepRead is busy reading other books just now. Try again in a minute.");
    }
    const work = (async () => {
      const nowId = await library.findByCatalogId(catalogId);
      const already = nowId ? await library.detail(nowId) : null;
      if (already) return c.json(already, 200);
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        bytes = await source.fetch(sourceId);
      } catch (error) {
        return sourceFailed(c, source, `the file of ${sourceId}`, error);
      }
      // The file says what it is: an EPUB is a zip, a PDF announces itself. Anything else is declined here,
      // where an honest message is cheap, rather than deep in the parser.
      const head = Buffer.from(bytes.slice(0, 5)).toString("latin1");
      const format = bytes[0] === 0x50 && bytes[1] === 0x4b ? "epub" : head === PDF_MAGIC ? "pdf" : null;
      if (!format) return apiError(c, 415, "not_readable", `${source.provider} had this book in a format DeepRead does not read yet.`);
      const answer = await keepBook(c, new File([bytes], `${entry.title}.${format}`), format, () => {}, catalogId);
      if (answer.status !== 422) return answer;
      // The parser speaks to someone who chose a file of their own; here there is another edition to choose instead.
      const { error } = (await answer.json()) as ApiError;
      const why = error === "encrypted" ? "This file is locked." : error === "invalid" ? "This file is damaged." : "This scan has no text to read, only pictures of its pages.";
      return apiError(c, 422, error, `${why} Try another edition.`);
    })();
    void work.then(release, release);
    return answerUpload(c, work);
  });

  /** The work's answer when it is quick; otherwise 202 and the id to ask for it with. */
  async function answerUpload(c: Context<AppEnv>, work: Promise<Response>): Promise<Response> {
    const answer = await uploads.run(c.var.session?.profile.id ?? "", work, () =>
      apiError(c, 500, "upload_failed", "DeepRead could not finish adding this book. Try again."),
    );
    if (typeof answer !== "string") return answer;
    c.header("Cache-Control", "no-store");
    return c.json({ uploadId: answer }, 202);
  }

  async function addUpload(
    c: Context<AppEnv>,
    started: (work: Promise<unknown>) => void,
    drawn: (cover: Promise<unknown>) => void,
  ): Promise<Response> {
    const { library } = c.var;
    // SHORTCUT: Hono parses the multipart body in memory (bounded by the 300 MB cap, and by parse-gate.ts to one upload
    // at a time); move to a streaming parser if uploads that large become routine.
    let form: Record<string, unknown>;
    try {
      form = await c.req.parseBody();
    } catch {
      return apiError(c, 400, "invalid_upload", "The book did not arrive whole. Choose it again.");
    }
    const file = form["file"];
    if (!(file instanceof File)) {
      return apiError(c, 400, "missing_file", "No file was attached. Choose a PDF or EPUB and try again.");
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return apiError(c, 413, "too_large", "This book is larger than 300 MB. Try a smaller PDF or EPUB file.");
    }
    // EPUB is a ZIP container, so its filename is required as well as the signature. PDF keeps its legacy magic-only gate.
    const head = Buffer.from(await file.slice(0, PDF_MAGIC.length).arrayBuffer()).toString("latin1");
    const sourceFormat = head === PDF_MAGIC ? "pdf" : head.startsWith(EPUB_MAGIC) && /\.epub$/i.test(file.name) ? "epub" : null;
    if (!sourceFormat) {
      return apiError(c, 415, "not_pdf", "That file is not a PDF or EPUB DeepRead can read. Choose a .pdf or .epub file.");
    }

    // The body is in by now, so from here the answer may wait: the book is read whether or not this request is still open.
    const work = keepBook(c, file, sourceFormat, drawn);
    started(work);
    return answerUpload(c, work);
  }

  /** Read a checked upload and put the book on the shelf; the answer is what the reader is told. */
  async function keepBook(
    c: Context<AppEnv>,
    file: File,
    sourceFormat: "pdf" | "epub",
    drawn: (cover: Promise<unknown>) => void,
    catalogId?: string,
  ): Promise<Response> {
    const { library } = c.var;
    const uploadPath = await library.newUploadPath(titleFromFileName(file.name), sourceFormat);
    try {
      const sha256 = await saveUpload(file, uploadPath);

      const existingId = await library.findBySha(sha256);
      if (existingId) {
        const existing = await library.detail(existingId);
        if (existing) return c.json(existing, 200);
      }
      // Before parsing, which can take a minute for a long book: a library with no room says so at once.
      await library.assertRoom(file.size);

      // Only PDFs need the page-one cover renderer. An EPUB parser returns its own cover with the book.
      const drawingCover = sourceFormat === "pdf" ? renderCover(uploadPath) : Promise.resolve(null);
      drawn(drawingCover);
      let parsed: Awaited<ReturnType<ParsePdf>> | ParsedBook;
      let cover: Awaited<ReturnType<RenderCover>> = null;
      try {
        if (sourceFormat === "pdf") {
          parsed = await parsePdf(uploadPath);
          cover = await drawingCover;
        } else {
          const result = await parseEpub(uploadPath);
          const { epubCover, ...book } = result;
          parsed = book;
          cover = epubCover;
        }
      } catch (error) {
        if (error instanceof ParseError) return apiError(c, 422, error.kind, error.message);
        console.error(`${sourceFormat.toUpperCase()} parsing failed unexpectedly:`, error);
        return apiError(c, 500, "parse_failed", "DeepRead could not read this book. Try again, or try another copy.");
      }

      const owner = c.var.session?.profile.id ?? "";
      const reviewPlan = sourceFormat === "pdf" ? deps.reviewJobs?.plan(owner) : undefined;
      const { id, created } = await library.add({ uploadPath, sha256, parsed, sourceFormat, cover, reviewPlan, catalogId });
      if (created && reviewPlan) deps.reviewJobs?.enqueue(owner, library, id, reviewPlan);
      const detail = await library.detail(id);
      if (!detail) throw new Error(`book ${id} vanished right after it was added`);
      return c.json(detail, created ? 201 : 200);
    } catch (error) {
      if (error instanceof StorageFullError) return storageFull(c, error);
      throw error;
    } finally {
      // The upload is moved into the library on success; this removes what is left of it on every path.
      await library.discardUpload(uploadPath);
    }
  }

  // Reads the book's own PDF again, for a book added before the parser learned to read it better. It is as long a job as
  // an upload, so it waits the same turn and is answered the same way.
  routes.post("/:id/read-again", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    if (parseSharedBookId(id)) {
      const shared = await library.detail(id);
      return shared ? sharedReadOnly(c, shared.sharedBy?.name) : bookNotFound(c);
    }
    const release = await parseGate.enter();
    if (!release) {
      c.header("Retry-After", "60");
      return apiError(c, 503, "busy", "DeepRead is busy reading other books just now. Try again in a minute.");
    }
    const work = (async () => {
      try {
        const done = await library.readAgain(id, parsePdf);
        if (done === "missing") return bookNotFound(c);
        if (done === "no_pdf") return apiError(c, 409, "no_pdf", "Only a book added as a PDF can be read again.");
        if (done === "shared") return apiError(c, 409, "shared_place", "Someone you share this book with has a place or notes in it, so its text stays as it is.");
        if (done !== "read") return apiError(c, 409, "page_unread", lostSentence(done.lost, done.pageLabels));
        return c.json(await library.detail(id), 200);
      } catch (error) {
        if (error instanceof ParseError) return apiError(c, 422, error.kind, error.message);
        if (error instanceof StorageFullError) return storageFull(c, error);
        console.error(`Reading book ${id} again failed:`, error);
        return apiError(c, 500, "parse_failed", "DeepRead could not read this book again. It is as it was. Try again later.");
      }
    })();
    void work.then(release, release);
    return answerUpload(c, work);
  });

  routes.get("/uploads/:uploadId", (c) => {
    const uploadId = c.req.param("uploadId");
    const answer = uploads.answer(c.var.session?.profile.id ?? "", uploadId);
    if (answer === undefined) {
      const message = "DeepRead restarted while it was reading this book. Reload the page, and add it again if it is not in your library.";
      return apiError(c, 404, "upload_unknown", message);
    }
    if (answer) return answer;
    c.header("Cache-Control", "no-store");
    return c.json({ uploadId }, 202);
  });

  routes.get("/:id", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const detail = await library.detail(id);
    return detail ? revalidatedJson(c, JSON.stringify(detail)) : bookNotFound(c);
  });

  routes.patch(
    "/:id",
    bodyLimit({
      maxSize: 16 * 1024,
      onError: (c) => invalidBody(c, "the body is too large."),
    }),
    async (c) => {
      const { library } = c.var;
      const id = c.req.param("id");
      if (!isReadableBookId(id)) return invalidId(c);
      if (parseSharedBookId(id)) {
        const shared = await library.detail(id);
        return shared ? sharedReadOnly(c, shared.sharedBy?.name) : bookNotFound(c);
      }
      const body = await readJsonObject(c);
      if (!body) return invalidBody(c, "send JSON like {\"title\": \"...\", \"author\": \"...\"}.");
      const update = readBookUpdate(c, body);
      if (update instanceof Response) return update;

      if (!(await library.update(id, update))) return bookNotFound(c);
      const detail = await library.detail(id);
      return detail ? c.json(detail) : bookNotFound(c);
    },
  );

  routes.delete("/:id", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    return (await library.remove(id)) ? c.body(null, 204) : bookNotFound(c);
  });

  // The pin is the reader's own, so it works on a book shared with them too, and leaves it unchanged for its owner.
  routes.put("/:id/pin", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const pinnedAt = await library.pin(id);
    return pinnedAt ? c.json({ pinnedAt }) : bookNotFound(c);
  });

  routes.delete("/:id/pin", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    return (await library.unpin(id)) ? c.body(null, 204) : bookNotFound(c);
  });

  routes.get("/:id/chapters/:chapterId", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const book = await library.book(id);
    if (!book) return bookNotFound(c);
    const chapter = book.chapters.find((candidate) => candidate.id === c.req.param("chapterId"));
    return chapter ? sendChapter(c, chapter) : chapterNotFound(c);
  });

  routes.get("/:id/resume", async (c) => {
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const chapterIds = c.req.queries("chapterId");
    const blockIds = c.req.queries("blockId");
    const offsets = c.req.queries("offset");
    const chapterId = chapterIds?.length === 1 ? chapterIds[0] : undefined;
    const blockId = blockIds?.length === 1 ? blockIds[0] : undefined;
    const offsetText = offsets?.length === 1 ? offsets[0] : undefined;
    const offset = Number(offsetText);
    if (!chapterId || chapterId.length > MAX_ID_FIELD || !chapterId.trim() || !blockId || blockId.length > MAX_ID_FIELD || !blockId.trim()
      || offsetText === undefined || !/^(0|[1-9]\d*)$/.test(offsetText) || !Number.isSafeInteger(offset)) {
      return apiError(c, 400, "invalid_position", "Your saved place could not be read. Open the book from your library.");
    }
    // Both reads recheck access, including ended shares. Never send text after either denied the book.
    const [book, notes] = await Promise.allSettled([c.var.library.book(id), c.var.library.notes(id)]);
    if ((book.status === "fulfilled" && !book.value) || (notes.status === "fulfilled" && !notes.value)) return bookNotFound(c);
    if (notes.status === "rejected" && notes.reason instanceof LibraryClosedError) throw notes.reason;
    if (notes.status === "rejected" && isRecord(notes.reason) && [401, 403, 404].includes(Number(notes.reason.status))) return bookNotFound(c);
    if (book.status === "rejected") throw book.reason;
    const chapter = book.value!.chapters.find((candidate) => candidate.id === chapterId);
    const response: ResumeContextResponse = {
      chapter: chapter ? { id: chapter.id, title: chapter.title } : null,
      context: chapter ? resumeText(chapter, { chapterId, blockId, offset, chapterTitle: chapter.title, updatedAt: "", percent: 0 }, notes.status === "fulfilled" ? notes.value! : []) : null,
      noteError: notes.status === "rejected" ? "Your highlights could not be loaded." : null,
    };
    c.header("Cache-Control", "private, no-store");
    return c.json(response);
  });

  routes.get("/:id/diagnostics", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    c.header("Cache-Control", "private, no-store");
    if (parseSharedBookId(id)) {
      return await library.detail(id)
        ? apiError(c, 403, "diagnostics_owner_only", "Only the book's owner can read its import diagnostics.")
        : bookNotFound(c);
    }
    const diagnostics = await library.diagnostics(id);
    return diagnostics ? c.json(diagnostics) : apiError(c, 404, "diagnostics_not_found", "No import diagnostics are available for this book.");
  });

  routes.get("/:id/pdf", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    // 403, like sharedReadOnly: the book is on this shelf to read, and only its file is kept back. An ended share is a 404.
    if (parseSharedBookId(id)) {
      const shared = await library.detail(id);
      if (!shared || shared.sourceFormat === "epub") return bookNotFound(c);
      return sharedPdfOwnerOnly(c, shared.sharedBy?.name);
    }
    const pdf = await library.pdf(id);
    return pdf ? sendPdf(c, pdf) : bookNotFound(c);
  });

  routes.get("/:id/export.epub", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    if (parseSharedBookId(id)) {
      const shared = await library.detail(id);
      return shared ? apiError(c, 403, "shared_epub_owner_only",
        `${shared.sharedBy?.name ?? "Its owner"} shared this book with you to read here. The EPUB download stays with them.`) : bookNotFound(c);
    }
    const release = await exportGate.enter();
    if (!release) {
      c.header("Retry-After", "5");
      return apiError(c, 503, "busy", "DeepRead is busy making other downloads. Try again in a minute.");
    }
    let streaming = false;
    try {
      const book = await library.book(id);
      if (!book) return bookNotFound(c);
      const safeTitle = Array.from(book.title.replace(/[\p{Cc}\p{Cf}\p{Cs}<>:"/\\|?*]/gu, " ")).slice(0, 100)
        .join("").trim().replace(/^[. ]+|[. ]+$/g, "").replace(/\s+/g, " ") || "Book";
      const filename = /^(?:con|prn|aux|nul|(?:com|lpt)[0-9])(?:\.|$)/i.test(safeTitle) ? "_" + safeTitle : safeTitle;
      const encoded = encodeURIComponent(filename).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
      const headers = {
        "Content-Type": "application/epub+zip",
        "Content-Disposition": `attachment; filename="deepread-${slugify(book.title)}.epub"; filename*=UTF-8''${encoded}.epub`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      };
      if (c.req.method === "HEAD") return c.body(null, 200, headers);
      // Node's Request links its signal to the client's only weakly; holding the request until the stream ends keeps a
      // disconnect reaching the stream after the handler returns.
      const request = c.req.raw;
      const response = c.body(epubStream(library, id, book, request.signal, () => { void request; release(); }), 200, headers);
      streaming = true;
      return response;
    } finally {
      if (!streaming) release();
    }
  });

  async function invalidPage(c: Context<AppEnv>, id: string) {
    return (await c.var.library.detail(id))?.sourceFormat === "epub"
      ? apiError(c, 404, "page_not_found", "This EPUB has no original pages.")
      : apiError(c, 400, "invalid_page", "Choose a valid page number.");
  }

  routes.get("/:id/pages/:page/text", async (c) => {
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const pageText = c.req.param("page");
    if (!/^[1-9]\d{0,5}$/.test(pageText)) return invalidPage(c, id);
    const page = await c.var.library.sourcePage(id, Number(pageText));
    if (!page) return apiError(c, 404, "page_not_found", "This original page could not be displayed. Try again shortly.");
    c.header("Cache-Control", "private, no-cache");
    c.header("X-Content-Type-Options", "nosniff");
    return c.json(page.text ?? { width: page.width, height: page.height, runs: [] });
  });

  routes.get("/:id/pages/:page", async (c) => {
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const pageText = c.req.param("page");
    if (!/^[1-9]\d{0,5}$/.test(pageText)) return invalidPage(c, id);
    const page = await c.var.library.sourcePage(id, Number(pageText));
    if (!page) return apiError(c, 404, "page_not_found", "This original page could not be displayed. Try again shortly.");
    return c.body(page.data, 200, { "Content-Type": page.type, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" });
  });

  routes.get("/:id/figures/:name", async (c) => {
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const widths = c.req.queries("width");
    const width = widths?.length === 1 ? figureWidth(widths[0]!) : null;
    if (widths && !width) return apiError(c, 400, "invalid_figure_width", "Choose a supported figure width.");
    // Authorize through this profile's library before answering from a tag or any derived-image cache.
    const name = c.req.param("name");
    const figure = await c.var.library.figure(id, name);
    const notFound = (): Response => apiError(c, 404, "figure_not_found", "This book figure could not be found.");
    if (!figure) return notFound();
    // The name is the hash of the figure's bytes, so a width names exactly one resized variant of it, and a tag names
    // exactly the bytes sent under it: a client that holds the tag needs only to hear that the book still has the figure.
    const variantTag = width ? strongTag(`${name}:${width}`) : null;
    const originalTag = strongTag(`${name}:original`);
    // Only a real resize is ever tagged with its width, so a tag the phone already holds needs no resize at all.
    const held = variantTag ?? originalTag;
    if (notModified(c, held)) return (await figure.stored()) ? c.body(null, 304, figureHeaders(held)) : notFound();
    const kept = width && variant.kept(name, width);
    if (kept) return (await figure.stored()) ? c.body(kept, 200, figureHeaders(variantTag!)) : notFound();
    const data = await figure.read();
    if (!data) return notFound();
    const body = width ? await variant.make(name, data, width) : data;
    // Anything that is not a resize (the figure is no wider than the width, the image is not a PNG, the resize queue is full,
    // or a resize failed) comes back as the original bytes. Those answer under the original's tag, so the full-size bytes
    // are never kept under a resized tag and a later request still gets the real variant.
    const resized = variantTag !== null && body !== data;
    const etag = variantTag && resized ? variantTag : originalTag;
    if (notModified(c, etag)) return c.body(null, 304, figureHeaders(etag));
    return c.body(body, 200, figureHeaders(etag));
  });

  routes.get("/:id/cover", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const cover = await library.cover(id);
    if (!cover) return apiError(c, 404, "cover_not_found", "This book has no cover of its own.");
    const headers = {
      "Content-Type": cover.type,
      // The browser's own cache asks again each time, as for figures, so the next reader at this browser does not find it.
      // The copy public/sw.js gives without asking goes when its reader signs out.
      "Cache-Control": "private, no-cache",
      ETag: strongTag(cover.data),
    };
    if (notModified(c, headers.ETag)) return c.body(null, 304, headers);
    return c.body(cover.data, 200, headers);
  });

  // The reader's own picture for the cover. Only the book's owner changes it: a shared book is read only.
  routes.put(
    "/:id/cover",
    bodyLimit({
      maxSize: MAX_PHOTO_BYTES + MULTIPART_SLACK_BYTES,
      onError: (c) => apiError(c, 413, "too_large", "That picture is larger than 5 MB. Choose a smaller one."),
    }),
    async (c) => {
      const { library } = c.var;
      const id = c.req.param("id");
      if (!isReadableBookId(id)) return invalidId(c);
      if (parseSharedBookId(id)) {
        const shared = await library.detail(id);
        return shared ? sharedReadOnly(c, shared.sharedBy?.name) : bookNotFound(c);
      }
      let form: Record<string, unknown>;
      try {
        form = await c.req.parseBody();
      } catch {
        return apiError(c, 400, "invalid_upload", "The picture did not arrive whole. Choose it again.");
      }
      const file = form["file"];
      if (!(file instanceof File)) {
        return apiError(c, 400, "missing_file", "No picture was attached. Choose a PNG, JPEG or WebP and try again.");
      }
      if (file.size > MAX_PHOTO_BYTES) return apiError(c, 413, "too_large", "That picture is larger than 5 MB. Choose a smaller one.");
      // The name and declared type come from the browser; only the bytes say what the file is.
      const data = new Uint8Array(await file.arrayBuffer());
      const notPicture = () => apiError(c, 415, "not_picture", "That file is not a picture DeepRead can use. Choose a PNG, JPEG or WebP.");
      if (!isPhotoFile(data)) return notPicture();
      const image = await chosenCover(data);
      if (image === "unreadable") return notPicture();
      if (image === "too_large") return apiError(c, 413, "too_large", "That picture has too many pixels to use. Choose a smaller one.");
      try {
        if (!(await library.setCover(id, image))) return bookNotFound(c);
      } catch (error) {
        if (error instanceof StorageFullError) return storageFull(c, error);
        throw error;
      }
      const detail = await library.detail(id);
      return detail ? c.json(detail) : bookNotFound(c);
    },
  );

  // Back to the PDF's own first page as the cover (or the made one, when that page is not a cover).
  routes.delete("/:id/cover", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    if (parseSharedBookId(id)) {
      const shared = await library.detail(id);
      return shared ? sharedReadOnly(c, shared.sharedBy?.name) : bookNotFound(c);
    }
    try {
      if (!(await library.resetCover(id, renderCover))) return bookNotFound(c);
    } catch (error) {
      if (error instanceof StorageFullError) return storageFull(c, error);
      throw error;
    }
    const detail = await library.detail(id);
    return detail ? c.json(detail) : bookNotFound(c);
  });

  routes.get("/:id/notes", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const notes = await library.notes(id);
    // The reader asks again every half minute for notes made on other devices: unchanged, they answer 304 without them.
    return notes ? revalidatedJson(c, JSON.stringify(notes)) : bookNotFound(c);
  });

  // One note at a time, never the whole list: a list sent from one device would wipe notes added on another.
  routes.put(
    "/:id/notes/:noteId",
    bodyLimit({
      // The largest note is a thread of questions: 8 answers of 4,000 characters, each with 6 lines of the book under it.
      maxSize: 256 * 1024,
      onError: tooLong,
    }),
    async (c) => {
      const { library } = c.var;
      const id = c.req.param("id");
      if (!isReadableBookId(id)) return invalidId(c);
      const body = await readJsonObject(c);
      const note = body && readNote(body.note);
      const before = body?.before ?? null;
      if (!note || note.id !== c.req.param("noteId") || (before !== null && typeof before !== "string")) {
        return invalidBody(c, "send JSON like {\"note\": {...}, \"before\": null}, with the note's id in the address.");
      }
      return (await library.changeNotes(id, { kind: "put", note, before })) ? c.body(null, 204) : bookNotFound(c);
    },
  );

  routes.delete("/:id/notes/:noteId", async (c) => {
    const { library } = c.var;
    const id = c.req.param("id");
    if (!isReadableBookId(id)) return invalidId(c);
    const noteId = c.req.param("noteId");
    if (noteId.length > MAX_ID_FIELD) return invalidBody(c, "that note id is too long.");
    return (await library.changeNotes(id, { kind: "remove", id: noteId })) ? c.body(null, 204) : bookNotFound(c);
  });

  routes.put(
    "/:id/reading-status",
    bodyLimit({ maxSize: 16 * 1024, onError: (c) => invalidBody(c, "the body is too large.") }),
    async (c) => {
      const id = c.req.param("id");
      if (!isReadableBookId(id)) return invalidId(c);
      const body = await readJsonObject(c);
      const status = body?.status;
      if (
        !body || Object.keys(body).length !== 1 ||
        (status !== "saved" && status !== "reading" && status !== "finished")
      ) return invalidBody(c, "send JSON like {\"status\": \"saved\"}, \"reading\", or \"finished\".");
      const readingStatus = await c.var.library.setReadingStatus(id, status);
      return readingStatus ? c.json({ readingStatus }) : bookNotFound(c);
    },
  );

  routes.put(
    "/:id/progress",
    bodyLimit({
      maxSize: 16 * 1024,
      onError: (c) => invalidBody(c, "the body is too large."),
    }),
    async (c) => {
      const { library } = c.var;
      const id = c.req.param("id");
      if (!isReadableBookId(id)) return invalidId(c);
      const body = await readJsonObject(c);
      const chapterId = body && readString(body, "chapterId", MAX_ID_FIELD);
      const blockId = body && readString(body, "blockId", MAX_ID_FIELD);
      if (!chapterId || !blockId) return invalidBody(c, "send JSON like {\"chapterId\": \"...\", \"blockId\": \"...\"}.");
      // A reader from before lines were kept sends only the block: its start.
      const offset = body?.offset ?? 0;
      if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0) {
        return invalidBody(c, "offset must be a whole number of characters into the paragraph.");
      }

      const textChanged = () => apiError(c, 409, "text_changed", "The text of this book was fixed after this page was opened. Open the book again.");
      // An app from before texts had versions does not send it.
      const { textVersion } = body;
      if (textVersion !== undefined && textVersion !== null && typeof textVersion !== "string") return invalidBody(c, "textVersion must be the book's own, or null.");

      // Nor does an app from before a place was kept for a reader who had read on elsewhere.
      const seen = body?.seen === undefined ? {} : placeSeen(body.seen);
      if (!seen) return invalidBody(c, "seen must say which of the server's places the page knows.");

      const [book, detail] = [await library.book(id), await library.detail(id)];
      if (!book || !detail) return bookNotFound(c);
      // Before looking for the paragraph: the new text can have another one of the same name.
      if (textVersion !== undefined && (detail.textVersion ?? null) !== textVersion) return textChanged();
      const chapter = book.chapters.find((candidate) => candidate.id === chapterId);
      if (!chapter) return chapterNotFound(c);
      const block = chapter.blocks.find((candidate) => candidate.id === blockId);
      if (!block) return blockNotFound(c);
      if (offset > block.text.length) return invalidBody(c, "offset is past the end of that paragraph.");

      const progress = await library.setProgress(id, chapterId, blockId, offset, textVersion, seen);
      if (progress === "text_changed") return textChanged();
      if (progress) return c.json(progress);
      // The book was there a moment ago: null means the block holds no reading position (a heading), unless it just went.
      return (await library.book(id)) ? blockNotFound(c) : bookNotFound(c);
    },
  );

  return routes;
}
