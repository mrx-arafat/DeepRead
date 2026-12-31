// Functional test of the HTTP API: real routes and real disk storage in a temp dir,
// with the PDF parser, the cover renderer, the model and the translator replaced by fakes (no network, no model process).
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { MAX_ASK_ANSWER_CHARS, MAX_ASK_AROUND_CHARS, MAX_ASK_SOURCE_CHARS, MAX_ASK_TURNS } from "../shared/types.ts";
import type { AiProviderId, AiStatus, ApiError, AskSource, AskTurn, BookDetail, BookSummary, Chapter, HighlightColor, Note, ParsedBook, PlaceSeen, ReadingProgress, SectionKind, StorageView } from "../shared/types.ts";
import { openingChapter } from "../src/reader/book.ts";
import { PDF_READING } from "./parser/pdf-reading.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import { createAskReader } from "./ask.ts";
import type { ParsePdf, RenderCover } from "./deps.ts";
import { createEncryptedStore, startsSealed } from "./encrypted-store.ts";
import { createLibrary } from "./library.ts";
import type { Library } from "./library.ts";
import { LlmError } from "./llm.ts";
import type { LlmRequest } from "./llm.ts";
import { ParseError } from "./parser/errors.ts";
import { checkClosing } from "./prompts.ts";
import { createLocalStore } from "./storage.ts";
import type { ObjectStore } from "./storage.ts";

/** `store`, noting each read, size and listing it is asked for in `calls` ("read books/<id>/meta.json"). */
const counted = (store: ObjectStore, calls: string[]): ObjectStore => ({
  ...store,
  read: (key) => (calls.push(`read ${key}`), store.read(key)),
  size: (key) => (calls.push(`size ${key}`), store.size(key)),
  list: (prefix) => (calls.push(`list ${prefix}`), store.list(prefix)),
});

const sampleBook = (title = "Sample Book"): ParsedBook => ({
  title,
  author: "A. Writer",
  pageCount: 4,
  warnings: ["one warning"],
  chapters: [
    {
      id: "c1",
      title: "First Chapter",
      startPage: 1,
      endPage: 2,
      blocks: [
        { id: "c1-b0", type: "heading", level: 1, text: "First Chapter", page: 1 },
        { id: "c1-b1", type: "paragraph", text: "Alpha paragraph has five words.", page: 1 },
        { id: "c1-b2", type: "paragraph", text: "Beta paragraph is the one the reader taps.", page: 1 },
        { id: "c1-b3", type: "paragraph", text: "Gamma paragraph comes after.", page: 2 },
      ],
    },
    {
      id: "c2",
      title: "Second Chapter",
      startPage: 3,
      endPage: 4,
      blocks: [
        { id: "c2-b0", type: "heading", level: 1, text: "Second Chapter", page: 3 },
        { id: "c2-b1", type: "paragraph", text: "Only paragraph here.", page: 3 },
      ],
    },
  ],
});

// The fake parser reads the uploaded file from disk, so these bytes stand in for a real PDF.
const pdfBytes = (content: ParsedBook | "SCANNED") =>
  `%PDF-1.4\n${content === "SCANNED" ? content : JSON.stringify(content)}`;

// Like the real parser, a book without a title in the PDF is named after the file it reads.
const fakeParsePdf: ParsePdf = async (path) => {
  const text = await readFile(path, "utf8");
  const body = text.slice(text.indexOf("\n") + 1);
  if (body.startsWith("SCANNED")) throw new ParseError("scanned", "This PDF looks like a scan.");
  const book = JSON.parse(body) as ParsedBook;
  return { ...book, title: book.title || basename(path).replace(/\.pdf$/i, "") };
};

const epubBytes = (content: ParsedBook | "DRM") => `PK\u0003\u0004\n${content === "DRM" ? content : JSON.stringify(content)}`;

// Like the real renderer, it finds a cover in some books and not in others: here, in those whose title says so.
const coverBytes = (title: string) => new TextEncoder().encode(`RIFF webp cover of ${title}`);
const fakeParseEpub = async (path: string) => {
  const text = await readFile(path, "utf8");
  const body = text.slice(text.indexOf("\n") + 1);
  if (body === "DRM") throw new ParseError("encrypted", "This EPUB is protected by DRM. Choose a DRM-free copy.");
  const book = JSON.parse(body) as ParsedBook;
  return {
    ...book,
    title: book.title || basename(path).replace(/\.epub$/i, ""),
    epubCover: book.title.includes("Covered") ? { data: coverBytes(book.title), type: "image/webp" as const } : null,
  };
};
const fakeRenderCover: RenderCover = async (path) => {
  const text = await readFile(path, "utf8").catch(() => "");
  const title = /"title":"([^"]*Covered[^"]*)"/.exec(text)?.[1];
  return title ? { data: coverBytes(title), type: "image/webp" } : null;
};

/**
 * A book too long to send to the model whole: a title page, then 5 chapters of 60 paragraphs of 600 characters. Every
 * paragraph begins with its own id and a colon, so a prompt shows which ones are in it. "kraken" is in the text twice:
 * early in chapter 1, and in chapter 5.
 */
function longBook(): ParsedBook {
  const filler = "the tide went out and the gulls came in over the grey water ".repeat(10);
  const planted: Record<string, string> = { "c1-b7": "The kraken rose beside the boat.", "c5-b10": "The kraken pulled the ship under." };
  const paragraph = (id: string, more: Partial<Chapter["blocks"][number]> = {}): Chapter["blocks"][number] => ({
    id,
    type: "paragraph",
    text: `${id}: ${planted[id] ?? ""} ${filler}`.slice(0, 600),
    page: 1,
    ...more,
  });
  return {
    title: "The Long Voyage",
    author: "A. Writer",
    pageCount: 6,
    warnings: [],
    chapters: [
      { id: "c0", title: "Title Page", kind: "front", startPage: 1, endPage: 1, blocks: [paragraph("c0-b1")] },
      ...Array.from({ length: 5 }, (_, c): Chapter => ({
        id: `c${c + 1}`,
        title: `Chapter ${c + 1}`,
        startPage: c + 2,
        endPage: c + 2,
        // A running head the review hid, in chapter 2.
        blocks: Array.from({ length: 60 }, (_, b) => paragraph(`c${c + 1}-b${b + 1}`, c === 1 && b === 4 ? { hidden: true } : {})),
      })),
    ],
  };
}

type Script = (request: LlmRequest, call: number) => Iterable<string> | AsyncIterable<string>;

function fakeLlm() {
  const state = { calls: 0, aborted: false, script: ((): Iterable<string> => ["ok"]) as Script, active: "claude" as AiProviderId };
  // Claude Code is installed, Codex is not.
  const status = (): AiStatus => ({
    active: state.active,
    providers: [
      { id: "claude", name: "Claude Code", installed: true },
      { id: "codex", name: "Codex", installed: false },
    ],
  });
  const llm: Ai = {
    streamText(request) {
      state.calls += 1;
      const call = state.calls;
      return (async function* () {
        yield* state.script(request, call);
      })();
    },
    model: () => "fake-model",
    status: async () => status(),
    ensureStatus: async () => {},
    statusFor: async () => status(),
    for: () => llm,
    answerer: () => null,
    translators: () => [],
    translator: () => null,
    async choose(id) {
      if (id === "codex") throw new LlmError("cli_missing", "Codex is not installed on this computer. Install it and sign in first.");
      state.active = id;
      return status();
    },
    close() {},
  };
  return { llm, state };
}

type SseEvent = { event: string; data: Record<string, unknown> };

async function readSse(response: Response): Promise<SseEvent[]> {
  return (await response.text())
    .split("\n\n")
    .filter((block) => block.trim() !== "")
    .map((block) => {
      const lines = block.split("\n");
      return {
        event: lines.find((l) => l.startsWith("event: "))?.slice(7) ?? "",
        data: JSON.parse(lines.find((l) => l.startsWith("data: "))?.slice(6) ?? "null") as Record<string, unknown>,
      };
    });
}

// A directory that was never created holds nothing, which is also a pass for "left nothing behind".
const entries = (path: string) => readdir(path).catch(() => [] as string[]);

const textOf = (events: SseEvent[]) =>
  events
    .filter((e) => e.event === "delta")
    .map((e) => e.data.text)
    .join("");

describe("DeepRead API", () => {
  let dataDir: string;
  let library: Library;
  let app: Hono<AppEnv>;
  let llm: ReturnType<typeof fakeLlm>;

  const appFor = (books: Library) =>
    createApp({
      library: books,
      parsePdf: fakeParsePdf,
      parseEpub: fakeParseEpub,
      renderCover: fakeRenderCover,
      llm: llm.llm,
      quickTranslate: async (text, lang) => {
        if (text === "boom") throw new Error("service down");
        return `${lang}:${text}`;
      },
    });
  /** DeepRead starting again on the same data folder, with `limit` set. */
  const restart = (limit: number | null = null) => {
    library = createLibrary(dataDir, { limit });
    app = appFor(library);
  };
  /** DeepRead starting again on the same data folder, reaching the store through `store`. */
  const restartWith = (store: ObjectStore) => {
    library = createLibrary(dataDir, { store });
    app = appFor(library);
  };

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-test-"));
    llm = fakeLlm();
    restart();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dataDir, { recursive: true, force: true });
  });

  const upload =(content: ParsedBook | "SCANNED" | string, name = "book.pdf") => {
    const form = new FormData();
    const bytes = typeof content === "string" && content !== "SCANNED" ? content : pdfBytes(content as ParsedBook | "SCANNED");
    form.set("file", new File([bytes], name, { type: "application/pdf" }));
    return app.request("/api/books", { method: "POST", body: form });
  };
  it("should answer a shared book's id as not available when there are no profiles", async () => {
    const id = "nobody--some-book-12345678";
    for (const path of ["", "/chapters/c1", "/notes", "/cover"]) {
      expect((await app.request(`/api/books/${id}${path}`)).status, path).toBe(404);
    }
    expect((await app.request(`/api/search/books/${id}?q=words`)).status).toBe(404);
  });

  describe("a book that takes long to read", () => {
    const slowApp = (read: Promise<void>) =>
      createApp({
        library,
        parsePdf: async (path) => (await read, fakeParsePdf(path)),
        renderCover: fakeRenderCover,
        llm: llm.llm,
        quickTranslate: async (text) => text,
        uploadAnswerMs: 10,
      });
    const send = (to: Hono<AppEnv>) => {
      const form = new FormData();
      form.set("file", new File([pdfBytes("SCANNED")], "book.pdf", { type: "application/pdf" }));
      return to.request("/api/books", { method: "POST", body: form });
    };

    it("should answer with an id before the reading ends, then give the reading's own answer", async () => {
      let finish = (): void => {};
      const slow = slowApp(new Promise<void>((resolve) => (finish = resolve)));
      const first = await send(slow);
      expect(first.status).toBe(202);
      const { uploadId } = (await first.json()) as { uploadId: string };
      expect((await slow.request(`/api/books/uploads/${uploadId}`)).status).toBe(202);

      finish();
      // The fake reader finds this file scanned: a failure comes through the id as it would have come at once.
      await vi.waitFor(async () => {
        const answer = await slow.request(`/api/books/uploads/${uploadId}`);
        expect(answer.status).toBe(422);
      });
    });

    it("should say so when it no longer knows the upload, as after a restart", async () => {
      const answer = await app.request("/api/books/uploads/0f0f0f0f-0000-4000-8000-000000000000");
      expect(answer.status).toBe(404);
      expect(await answer.json()).toMatchObject({ error: "upload_unknown" });
    });
  });

  it("should show a book already on the shelf in plain weight when most of its text was stored as bold", async () => {
    const line = (id: string, type: "heading" | "paragraph", said: string) =>
      ({ id, type, text: said, page: 1, style: { bold: true, fontSize: 1 }, runs: [{ start: 0, end: said.length, bold: true }] });
    const heavy: ParsedBook = { title: "Heavy", author: null, pageCount: 1, warnings: [],
      chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [line("b1", "heading", "One"), line("b2", "paragraph", "The whole body is bold.")] }] };
    const { id } = (await (await upload(heavy)).json()) as BookDetail;
    restart();
    const blocks = (await library.book(id))!.chapters[0]!.blocks;
    expect(blocks.map((block) => [Boolean(block.style?.bold), Boolean(block.runs?.[0]?.bold)])).toEqual([[true, true], [false, false]]);
  });

  describe("reading a stored book again", () => {
    const text = (...lines: string[]): ParsedBook => ({
      title: "Walks", author: null, pageCount: 1, warnings: [],
      chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: lines.map((line, i) => ({ id: `c1-b${i}`, type: "paragraph", text: line, page: 1 })) }],
    });
    const cut = text("The river was quiet, and it seemed as power", "ful to the walkers as the hills.");
    const whole = text("The river was quiet, and it seemed as powerful to the walkers as the hills.");
    const at = { bookId: "", bookTitle: "Walks", chapterId: "c1", chapterTitle: "One", blockId: "c1-b1", offset: 7, quote: "the walkers" };
    let mended: ParsePdf;
    let id: string;
    const again = () => app.request(`/api/books/${id}/read-again`, { method: "POST" });
    const kept = async () => ({ detail: await library.detail(id), notes: await library.notes(id), words: await library.words(), connections: await library.connections() });

    beforeEach(async () => {
      mended = async () => whole;
      app = createApp({ library, parsePdf: (path) => (id ? mended(path) : fakeParsePdf(path)), parseEpub: fakeParseEpub, renderCover: fakeRenderCover, llm: llm.llm, quickTranslate: async (said) => said });
      id = "";
      id = ((await (await upload(cut)).json()) as BookDetail).id;
      await library.update(id, { title: "My walks" });
      await library.setProgress(id, "c1", "c1-b1", 7);
      const note = { id: "n1", chapterId: "c1", blockId: "c1-b0", quote: "as power\nful to", lang: "bn" as const, mode: "highlight" as const, color: "yellow" as const, offset: 35 };
      await library.changeNotes(id, { kind: "put", note, before: null });
      await library.changeWords({ kind: "put", word: { id: "w1", word: "hills", native: "x", lang: "bn", line: "the hills.", lineOffset: 4, bookId: id, bookTitle: "Walks", chapterId: "c1", chapterTitle: "One", blockId: "c1-b1", offset: 26, keptAt: "2026-01-01T00:00:00.000Z" } });
      await library.changeConnections({ kind: "put", connection: { id: "k1", ends: [{ ...at, bookId: id }, { ...at, bookId: "another-book-12345678" }], madeAt: "2026-01-01T00:00:00.000Z" } });
    });

    it("should mend the text and keep the reader's place, notes, words, connections and title at the same words", async () => {
      const was = await library.detail(id);
      const answer = await again();
      expect(answer.status).toBe(200);
      expect(await answer.json()).toMatchObject({ id, title: "My walks", addedAt: was!.addedAt });
      const { detail, notes, words, connections } = await kept();
      const line = whole.chapters[0]!.blocks[0]!.text;
      expect((await library.book(id))?.chapters[0]?.blocks.map((block) => block.text)).toEqual([line]);
      expect(detail?.progress).toMatchObject({ chapterId: "c1", blockId: "c1-b0", offset: line.indexOf("the walkers"), updatedAt: was!.progress!.updatedAt });
      expect(notes).toMatchObject([{ id: "n1", blockId: "c1-b0", offset: line.indexOf("as powerful"), quote: "as powerful to", color: "yellow" }]);
      expect(words).toMatchObject([{ id: "w1", blockId: "c1-b0", offset: line.indexOf("hills") }]);
      expect(connections[0]?.ends).toMatchObject([{ blockId: "c1-b0", offset: line.indexOf("the walkers") }, { bookId: "another-book-12345678", blockId: "c1-b1", offset: 7 }]);
      // It is there after a restart, not only in memory.
      restart();
      expect((await library.book(id))?.chapters[0]?.blocks).toHaveLength(1);
    });

    it("should name a page the book has always missed, and still mend the rest", async () => {
      const holed = (book: ParsedBook): ParsedBook => {
        const copy = structuredClone(book);
        copy.chapters[0]!.blocks.push({ id: "c1-b9", type: "image", text: "", page: 2, unread: true });
        return copy;
      };
      id = "";
      id = ((await (await upload(holed(cut))).json()) as BookDetail).id;
      expect(await library.detail(id)).toMatchObject({ unreadPages: [2] });
      mended = async () => holed(whole);
      expect(await (await again()).json()).toMatchObject({ unreadPages: [2] });
      restart();
      expect((await library.book(id))?.chapters[0]?.blocks.map((block) => block.text)).toEqual([whole.chapters[0]!.blocks[0]!.text, ""]);
    });

    it("should say a PDF was read before the import knew what it knows now, until its text is fixed, never once its file is gone, and ask no reader's data to know it", async () => {
      const old = async () => (await library.list()).find((book) => book.id === id)?.oldReading;
      const asAddedBefore = async () => {
        const metaPath = join(dataDir, "books", id, "meta.json");
        const { pdfReading: _now, ...before } = JSON.parse(await readFile(metaPath, "utf8"));
        expect(_now).toBe(PDF_READING);
        await writeFile(metaPath, JSON.stringify(before));
        restart();
      };
      // Added just now, with all the import knows.
      expect(await old()).toBeUndefined();
      await asAddedBefore();
      expect(await old()).toBe(true);
      expect((await library.detail(id))?.oldReading).toBe(true);
      // Whether a reader it is shared with has a place in it is a request to the store for every reader: a listing asks none.
      const asked = vi.fn(async () => true);
      library = createLibrary(dataDir, { sharedReaderData: asked });
      expect(await old()).toBe(true);
      expect((await library.detail(id))?.oldReading).toBe(true);
      expect(asked).not.toHaveBeenCalled();
      restart();
      const answer = await again();
      expect(answer.status).toBe(200);
      expect(((await answer.json()) as BookDetail).oldReading).toBeUndefined();
      expect(await old()).toBeUndefined();
      // Old again, and its PDF no longer kept: nothing could read it better.
      await asAddedBefore();
      await rm(join(dataDir, "books", id, "source.pdf"));
      expect(await old()).toBeUndefined();
    });

    it("should keep the book as it is when a page that was there cannot be read this time", async () => {
      const was = await kept();
      mended = async () => ({ ...text(), pageLabels: { 1: "29" }, chapters: [{ ...text().chapters[0]!, blocks: [{ id: "c1-b1", type: "image", text: "", page: 1, unread: true }] }] });
      const answer = await again();
      expect(answer.status).toBe(409);
      expect(await answer.json()).toMatchObject({ error: "page_unread", message: "Page 29 could not be read this time. Your book is as it was." });
      expect(await kept()).toEqual(was);
      expect((await library.book(id))?.chapters[0]?.blocks).toHaveLength(2);
    });

    it("should change nothing when the file cannot be read, the store fails, or someone it is shared with has a place in it", async () => {
      const was = await kept();
      mended = async () => { throw new ParseError("scanned", "This PDF looks like a scan."); };
      expect((await again()).status).toBe(422);
      expect(await kept()).toEqual(was);

      mended = async () => whole;
      const disk = createLocalStore(dataDir);
      restartWith({ ...disk, write: async (key, data) => { if (key.endsWith("meta.json")) throw new Error("disk full"); await disk.write(key, data); } });
      await expect(library.readAgain(id, async () => whole)).rejects.toThrow("disk full");
      restart();
      expect(await kept()).toEqual(was);
      expect((await library.book(id))?.chapters[0]?.blocks).toHaveLength(2);

      // The words are the last to move. The store fails there and stays down, so nothing can be put back until it returns.
      let down = false;
      restartWith({ ...disk, write: async (key, data) => { down ||= key.endsWith("words.json"); if (down) throw new Error("store down"); await disk.write(key, data); } });
      await expect(library.readAgain(id, async () => whole)).rejects.toThrow("store down");
      restart();
      expect(await kept()).toEqual(was);
      expect((await library.book(id))?.chapters[0]?.blocks).toHaveLength(2);
      expect(await readdir(join(dataDir, "books", id))).not.toContain("moving.json");

      library = createLibrary(dataDir, { sharedReaderData: async () => true });
      app = appFor(library);
      const refused = await again();
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ error: "shared_place" });
      expect(await kept()).toEqual(was);
    });

    it("should refuse a place saved by a page that still shows the old text", async () => {
      const save = (textVersion?: string | null) => send("PUT", `/api/books/${id}/progress`, { chapterId: "c1", blockId: "c1-b0", offset: 4, ...(textVersion !== undefined && { textVersion }) });
      expect((await save(null)).status).toBe(200);
      const { textVersion, progress } = (await (await again()).json()) as BookDetail;
      const refused = await save(null);
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({ error: "text_changed" });
      expect((await library.detail(id))?.progress).toEqual(progress);
      expect((await save(textVersion)).status).toBe(200);
      // An app from before texts had versions cannot say which it shows: its places are taken as they always were.
      expect((await save()).status).toBe(200);
    });

    it("should say so for an EPUB and for a book that is not there", async () => {
      const epub = (await (await uploadEpub(sampleBook("Field Notes"))).json()) as BookDetail;
      expect((await app.request(`/api/books/${epub.id}/read-again`, { method: "POST" })).status).toBe(409);
      expect((await app.request("/api/books/no-such-book-12345678/read-again", { method: "POST" })).status).toBe(404);
    });
  });

  const uploadEpub = (content: ParsedBook | "DRM", name = "book.epub") => {
    const form = new FormData();
    form.set("file", new File([epubBytes(content)], name, { type: "application/epub+zip" }));
    return app.request("/api/books", { method: "POST", body: form });
  };
  const send = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : body === undefined ? undefined : JSON.stringify(body),
    });
  const addBook = async (book = sampleBook()) => ((await (await upload(book)).json()) as { id: string }).id;
  const explainBody = (id: string, extra: Record<string, unknown> = {}) => ({
    bookId: id,
    chapterId: "c1",
    blockId: "c1-b2",
    selection: "reader",
    mode: "word",
    lang: "bn",
    ...extra,
  });
  /** The reader selected "the reader taps" in the sample book's "Beta paragraph is the one the reader taps." and asks about it. */
  const askBody = (id: string, extra: Record<string, unknown> = {}) => ({
    bookId: id,
    chapterId: "c1",
    blockId: "c1-b2",
    quote: "the reader taps",
    offset: 26,
    question: "Who is Beta?",
    scope: "read",
    history: [],
    lang: "bn",
    ...extra,
  });
  /** The reader read all three paragraphs of the sample book's first chapter at speed and asks what stayed. */
  const checkBody = (id: string, extra: Record<string, unknown> = {}) => ({
    bookId: id,
    chapterId: "c1",
    kind: "check",
    lang: "bn",
    from: { blockId: "c1-b1", start: 0 },
    to: { blockId: "c1-b3", start: 28 },
    ...extra,
  });

  describe("library", () => {
    it("should keep manually corrected reading status independent of progress", async () => {
      const id = await addBook();
      const status = () => app.request(`/api/books/${id}`);
      expect((await (await status()).json()) as BookDetail).toMatchObject({ readingStatus: "reading", progress: null });
      expect((await send("PUT", `/api/books/${id}/reading-status`, { status: "finished" })).status).toBe(200);
      expect((await (await status()).json()) as BookDetail).toMatchObject({ readingStatus: "finished", progress: null });
      expect((await send("PUT", `/api/books/${id}/progress`, { chapterId: "c1", blockId: "c1-b3" })).status).toBe(200);
      expect((await (await status()).json()) as BookDetail).toMatchObject({ readingStatus: "finished", progress: { blockId: "c1-b3" } });
      expect(await (await send("PUT", `/api/books/${id}/reading-status`, { status: "saved" })).json()).toEqual({ readingStatus: "saved" });
      expect((await (await status()).json()) as BookDetail).toMatchObject({ readingStatus: "saved", progress: { blockId: "c1-b3" } });
      expect(await (await send("PUT", `/api/books/${id}/reading-status`, { status: "reading" })).json()).toEqual({ readingStatus: "reading" });
      expect((await (await app.request("/api/books")).json()) as BookSummary[]).toMatchObject([{ readingStatus: "reading" }]);
      restart();
      expect((await (await status()).json()) as BookDetail).toMatchObject({ readingStatus: "reading", progress: { blockId: "c1-b3" } });
      for (const body of [{ status: "done" }, { status: null }, {}, { status: "reading", extra: true }]) {
        expect((await send("PUT", `/api/books/${id}/reading-status`, body)).status).toBe(400);
      }
      expect((await (await status()).json()) as BookDetail).toMatchObject({ readingStatus: "reading" });
      expect((await send("PUT", "/api/books/missing-book/reading-status", { status: "saved" })).status).toBe(404);
    });

    it("should upload, list, read, track progress, serve the PDF and delete a book", async () => {
      const created = await upload(sampleBook());
      expect(created.status).toBe(201);
      const detail = (await created.json()) as Record<string, unknown>;
      const id = detail.id as string;
      expect(id).toMatch(/^sample-book-[0-9a-f]{8}$/);
      expect(detail).toMatchObject({
        title: "Sample Book",
        sourceFormat: "pdf",
        chapterCount: 2,
        wordCount: 24,
        progress: null,
        warnings: ["one warning"],
        chapters: [
          { id: "c1", wordCount: 19 },
          { id: "c2", wordCount: 5 },
        ],
      });

      const list = (await (await app.request("/api/books")).json()) as Array<{ id: string; wordCount: number }>;
      expect(list.map((b) => b.id)).toEqual([id]);
      expect(list[0]?.wordCount).toBe(24);
      expect(await (await app.request(`/api/books/${id}`)).json()).toEqual(detail);

      const chapter = (await (await app.request(`/api/books/${id}/chapters/c2`)).json()) as { blocks: unknown[] };
      expect(chapter.blocks).toHaveLength(2);

      // A heading is in the chapter but holds no reading position: that paragraph is what is missing, not the book.
      const heading = await send("PUT", `/api/books/${id}/progress`, { chapterId: "c1", blockId: "c1-b0" });
      expect(heading.status).toBe(404);
      expect(await heading.json()).toMatchObject({ error: "block_not_found" });

      const saved = await send("PUT", `/api/books/${id}/progress`, { chapterId: "c1", blockId: "c1-b3" });
      expect(saved.status).toBe(200);
      // At the start of block 3, 73 of the chapter's 101 characters are above it: 73/101 of its 19 words, out of 24 in the book.
      expect(await saved.json()).toMatchObject({ blockId: "c1-b3", chapterTitle: "First Chapter", percent: 57 });
      const relisted = (await (await app.request("/api/books")).json()) as BookSummary[];
      expect(relisted[0]?.progress).toMatchObject({ blockId: "c1-b3", chapterTitle: "First Chapter", percent: 57 });

      const ranged = await app.request(`/api/books/${id}/pdf`, { headers: { Range: "bytes=0-4" } });
      expect(ranged.status).toBe(206);
      expect(ranged.headers.get("content-range")).toMatch(/^bytes 0-4\/\d+$/);
      expect(await ranged.text()).toBe("%PDF-");
      expect((await app.request(`/api/books/${id}/pdf`, { headers: { Range: "bytes=999999-" } })).status).toBe(416);

      expect((await send("DELETE", `/api/books/${id}`)).status).toBe(204);
      expect((await app.request(`/api/books/${id}`)).status).toBe(404);
      expect(await (await app.request("/api/books")).json()).toEqual([]);
      expect(await entries(join(dataDir, "books"))).toEqual([]);
    });

    it("should upload an EPUB, keep its source, refuse PDF routes and restore its own cover", async () => {
      const created = await uploadEpub(sampleBook("EPUB Covered"), "Covered.EPUB");
      expect(created.status).toBe(201);
      const detail = (await created.json()) as BookDetail;
      expect(detail).toMatchObject({ sourceFormat: "epub", hasCover: true, title: "EPUB Covered" });
      const folder = join(dataDir, "books", detail.id);
      expect(await readFile(join(folder, "source.epub"), "utf8")).toBe(epubBytes(sampleBook("EPUB Covered")));
      await expect(stat(join(folder, "source.pdf"))).rejects.toThrow();
      expect(JSON.parse(await readFile(join(folder, "meta.json"), "utf8"))).toMatchObject({ sourceFormat: "epub" });

      expect((await app.request(`/api/books/${detail.id}/chapters/c1`)).status).toBe(200);
      for (const path of [`/api/books/${detail.id}/pdf`, `/api/books/${detail.id}/pages/1`, `/api/books/${detail.id}/pages/1/text`]) {
        const response = await app.request(path);
        expect(response.status, path).toBe(404);
      }
      expect((await app.request(`/api/books/${detail.id}/pages/0`)).status).toBe(404);
      expect((await app.request(`/api/books/${detail.id}/pages/0/text`)).status).toBe(404);
      expect(await (await app.request("/api/books")).json()).toEqual([expect.objectContaining({ sourceFormat: "epub" })]);
      const ownCover = await app.request(`/api/books/${detail.id}/cover`);
      expect(ownCover.status).toBe(200);
      expect(new Uint8Array(await ownCover.arrayBuffer())).toEqual(coverBytes("EPUB Covered"));

      const custom = createCanvas(120, 180);
      custom.getContext("2d").fillRect(0, 0, 120, 180);
      const form = new FormData();
      form.set("file", new File([new Uint8Array(await custom.encode("png"))], "cover.png", { type: "image/png" }));
      expect((await app.request(`/api/books/${detail.id}/cover`, { method: "PUT", body: form })).status).toBe(200);
      const reset = await send("DELETE", `/api/books/${detail.id}/cover`);
      expect(reset.status).toBe(200);
      expect((await reset.json() as BookDetail).coverAt).toBeUndefined();
      expect(new Uint8Array(await (await app.request(`/api/books/${detail.id}/cover`)).arrayBuffer())).toEqual(coverBytes("EPUB Covered"));

      restart();
      expect(await (await app.request(`/api/books/${detail.id}`)).json()).toMatchObject({ sourceFormat: "epub", hasCover: true });
      expect((await app.request(`/api/books/${detail.id}/pdf`)).status).toBe(404);
      expect((await app.request(`/api/books/${detail.id}/pages/1`)).status).toBe(404);
    });

    it("should require both ZIP bytes and an EPUB extension, and explain DRM failures", async () => {
      expect((await uploadEpub(sampleBook(), "wrong.pdf")).status).toBe(415);
      const wrongBytes = await upload("not a zip", "wrong.epub");
      expect(wrongBytes.status).toBe(415);
      expect(await wrongBytes.json()).toMatchObject({ error: "not_pdf" });
      const drm = await uploadEpub("DRM");
      expect(drm.status).toBe(422);
      expect(await drm.json()).toEqual({ error: "encrypted", message: "This EPUB is protected by DRM. Choose a DRM-free copy." });
      expect(await entries(join(dataDir, "books"))).toEqual([]);
      expect(await entries(join(dataDir, "tmp"))).toEqual([]);
    });

    it("should say where the reader stopped for a book whose progress was saved without it", async () => {
      const id = await addBook();
      const metaPath = join(dataDir, "books", id, "meta.json");
      const meta = JSON.parse(await readFile(metaPath, "utf8")) as Record<string, unknown>;
      const legacy = { chapterId: "c2", blockId: "c2-b1", updatedAt: "2026-01-01T00:00:00.000Z" };
      const { readingStatus: _newStatus, sourceFormat: _newFormat, ...oldMeta } = meta;
      await writeFile(metaPath, JSON.stringify({ ...oldMeta, progress: legacy }));
      restart();

      const list = (await (await app.request("/api/books")).json()) as BookSummary[];
      // Chapter two starts after the 19 words of chapter one, out of 24.
      expect(list[0]?.progress).toEqual({ ...legacy, chapterTitle: "Second Chapter", percent: 79 });
      expect(list[0]?.readingStatus).toBe("reading");
      expect(await (await app.request(`/api/books/${id}`)).json()).toMatchObject({ sourceFormat: "pdf" });
      expect((await app.request(`/api/books/${id}/pdf`)).status).toBe(200);
    });

    it("should name a book without a title after the file the reader chose", async () => {
      const response = await upload(sampleBook(""), "The_Problems_of_Philosophy.pdf");
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ title: "The Problems of Philosophy" });
      expect(await entries(join(dataDir, "tmp"))).toEqual([]);
    });

    it("should count only the book's own text as reading when the parser marks front and back matter", async () => {
      const book = sampleBook("Wrapped Book");
      const [first, second] = book.chapters;
      book.chapters = [{ ...first!, kind: "front" }, { ...second!, kind: "body" }];
      const detail = (await (await upload(book)).json()) as BookDetail;
      expect(detail.wordCount).toBe(5);
      expect(detail.chapters.map((c) => c.kind)).toEqual(["front", "body"]);

      // Books stored before sections had kinds read as the book's own text.
      const legacy = (await (await upload(sampleBook())).json()) as BookDetail;
      expect(legacy.chapters.map((c) => c.kind)).toEqual(["body", "body"]);
    });

    it("should name in the shelf's summary the chapter the reader opens a book at while it has no place", async () => {
      const book = sampleBook("Wrapped Book");
      const [first, second] = book.chapters;
      book.chapters = [{ ...first!, kind: "front" }, { ...second!, kind: "body" }];
      const detail = (await (await upload(book)).json()) as BookDetail;
      const summary = ((await (await app.request("/api/books")).json()) as BookSummary[]).find((each) => each.id === detail.id);
      expect([summary?.openingChapterId, detail.openingChapterId]).toEqual(["c2", openingChapter(detail.chapters)?.id]);
    });

    it("should name the opening chapter of a book added before summaries did, once it has been listed", async () => {
      const book = sampleBook("Wrapped Book");
      const [first, second] = book.chapters;
      book.chapters = [{ ...first!, kind: "front" }, { ...second!, kind: "body" }];
      const { id } = (await (await upload(book)).json()) as BookDetail;
      const metaPath = join(dataDir, "books", id, "meta.json");
      const { openingChapterId: _opening, ...older } = JSON.parse(await readFile(metaPath, "utf8")) as BookSummary;
      await writeFile(metaPath, JSON.stringify(older));
      restart();

      await app.request("/api/books");
      // Filled in after the listing, and kept: DeepRead starting again lists it straight from meta.json.
      await vi.waitFor(async () => expect((JSON.parse(await readFile(metaPath, "utf8")) as BookSummary).openingChapterId).toBe("c2"));
      restart();
      const [summary] = (await (await app.request("/api/books")).json()) as BookSummary[];
      const detail = (await (await app.request(`/api/books/${id}`)).json()) as BookDetail;
      expect(summary?.openingChapterId).toBe(openingChapter(detail.chapters)?.id);
    });

    it("should return the existing book when the same PDF is uploaded again", async () => {
      const first = (await (await upload(sampleBook())).json()) as { id: string };
      const again = await upload(sampleBook());
      expect(again.status).toBe(200);
      expect(((await again.json()) as { id: string }).id).toBe(first.id);

      const sameTitleOtherFile = (await (await upload({ ...sampleBook(), author: "Someone Else" })).json()) as { id: string };
      expect(sameTitleOtherFile.id).not.toBe(first.id);
      expect(await readdir(join(dataDir, "books"))).toHaveLength(2);
    });

    it("should reject files that are not PDFs and leave nothing behind", async () => {
      const wrongBytes = await upload("just some text", "disguised.pdf");
      expect(wrongBytes.status).toBe(415);
      expect(((await wrongBytes.json()) as { error: string }).error).toBe("not_pdf");

      const noFile = await app.request("/api/books", { method: "POST", body: new FormData() });
      expect(noFile.status).toBe(400);

      expect(await entries(join(dataDir, "books"))).toEqual([]);
      expect(await entries(join(dataDir, "tmp"))).toEqual([]);
    });

    it("should answer 422 with the parse error kind and clean up when the PDF cannot be parsed", async () => {
      const response = await upload("SCANNED");
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: "scanned", message: "This PDF looks like a scan." });
      expect(await entries(join(dataDir, "books"))).toEqual([]);
      expect(await entries(join(dataDir, "tmp"))).toEqual([]);
    });

    it("should reject book ids that could escape the data directory", async () => {
      // Bare ".." segments never reach a handler (the URL parser removes them); encoded slashes do.
      for (const id of ["..%2F..%2Fetc%2Fpasswd", "%2E%2E%2Fsecret", "Has%20Space", "a%5Cb", "UPPER"]) {
        expect((await app.request(`/api/books/${id}`)).status, `GET ${id}`).toBe(400);
        expect((await send("PATCH", `/api/books/${id}`, { title: "New" })).status, `PATCH ${id}`).toBe(400);
        expect((await send("DELETE", `/api/books/${id}`)).status, `DELETE ${id}`).toBe(400);
        expect((await app.request(`/api/books/${id}/pdf`)).status, `PDF ${id}`).toBe(400);
        expect((await app.request(`/api/books/${id}/cover`)).status, `cover ${id}`).toBe(400);
      }
      const viaBody = await send("POST", "/api/ai/explain", explainBody("../../etc"));
      expect(viaBody.status).toBe(400);
    });
  });

  describe("editing a book", () => {
    const patch = (id: string, body: unknown) => send("PATCH", `/api/books/${id}`, body);
    const read = async (id: string) => (await (await app.request(`/api/books/${id}`)).json()) as BookDetail;

    it("should rename the title and author everywhere, keeping the id, progress and chapters", async () => {
      const id = await addBook();
      await send("PUT", `/api/books/${id}/progress`, { chapterId: "c1", blockId: "c1-b3" });

      const response = await patch(id, { title: "  The Better Title ", author: " New Author " });
      expect(response.status).toBe(200);
      const updated = (await response.json()) as BookDetail;
      expect(updated).toMatchObject({
        id,
        title: "The Better Title",
        author: "New Author",
        chapterCount: 2,
        wordCount: 24,
        warnings: ["one warning"],
        progress: { chapterId: "c1", blockId: "c1-b3" },
      });
      expect(updated.chapters.map((c) => c.id)).toEqual(["c1", "c2"]);

      expect(await read(id)).toEqual(updated);
      const list = (await (await app.request("/api/books")).json()) as BookSummary[];
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ id, title: "The Better Title", author: "New Author" });
      const chapter = (await (await app.request(`/api/books/${id}/chapters/c1`)).json()) as { blocks: unknown[] };
      expect(chapter.blocks).toHaveLength(4);
    });

    it("should change only the fields that are sent, and clear the author when it is empty or null", async () => {
      const id = await addBook();
      expect(await (await patch(id, { title: "Only Title" })).json()).toMatchObject({ title: "Only Title", author: "A. Writer" });
      expect(await (await patch(id, { author: "Only Author" })).json()).toMatchObject({ title: "Only Title", author: "Only Author" });

      for (const empty of ["", "   ", null]) {
        await patch(id, { author: "Someone" });
        const cleared = await patch(id, { author: empty });
        expect(await cleared.json(), JSON.stringify(empty)).toMatchObject({ title: "Only Title", author: null });
      }
      expect((await read(id)).author).toBeNull();
    });

    it("should reject an invalid update with a readable 400 and change nothing", async () => {
      const id = await addBook();
      const cases: Array<[string, unknown, string]> = [
        ["empty title", { title: "" }, "invalid_title"],
        ["blank title", { title: "  \n " }, "invalid_title"],
        ["title over 200 characters", { title: "t".repeat(201) }, "invalid_title"],
        ["title that is not text", { title: 42 }, "invalid_title"],
        ["null title", { title: null }, "invalid_title"],
        ["author over 120 characters", { author: "a".repeat(121) }, "invalid_author"],
        ["author that is not text", { author: 42 }, "invalid_author"],
        ["good author next to a bad title", { title: "", author: "Fine" }, "invalid_title"],
        ["no fields", {}, "invalid_request"],
        ["only unknown fields", { subtitle: "x" }, "invalid_request"],
        ["JSON that is not an object", "[1]", "invalid_request"],
        ["malformed JSON", "{oops", "invalid_request"],
      ];
      for (const [label, body, error] of cases) {
        const response = await patch(id, body);
        expect(response.status, label).toBe(400);
        const json = (await response.json()) as ApiError;
        expect(json.error, label).toBe(error);
        expect(json.message.length, label).toBeGreaterThan(10);
      }
      expect(await read(id)).toMatchObject({ title: "Sample Book", author: "A. Writer" });
    });

    it("should accept a title of 200 characters and an author of 120 characters, measured after trimming", async () => {
      const id = await addBook();
      const title = "t".repeat(200);
      const author = "a".repeat(120);
      const response = await patch(id, { title: ` ${title} `, author: ` ${author} ` });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ title, author });
    });

    it("should answer 404 when the book does not exist", async () => {
      const response = await patch("nope-12345678", { title: "New" });
      expect(response.status).toBe(404);
      expect(((await response.json()) as ApiError).error).toBe("book_not_found");
    });

    it("should not lose a progress save that happens at the same moment as an edit", async () => {
      const id = await addBook();
      await Promise.all([
        patch(id, { title: "The Better Title" }),
        send("PUT", `/api/books/${id}/progress`, { chapterId: "c2", blockId: "c2-b1" }),
      ]);
      expect(await read(id)).toMatchObject({ title: "The Better Title", progress: { chapterId: "c2", blockId: "c2-b1" } });
    });

    it("should give the model the edited title when the reader asks for an explanation", async () => {
      const id = await addBook();
      await patch(id, { title: "The Better Title" });
      llm.state.script = (request) => [`${request.system}\n---\n${request.user}`];

      const text = textOf(await readSse(await send("POST", "/api/ai/explain", explainBody(id))));
      expect(text).toContain("Book: The Better Title");
      expect(text).not.toContain("Sample Book");
    });

    it("should keep the edited title and author when the same PDF is uploaded again", async () => {
      const id = await addBook();
      await patch(id, { title: "The Better Title", author: null });

      const again = await upload(sampleBook());
      expect(again.status).toBe(200);
      expect(await again.json()).toMatchObject({ id, title: "The Better Title", author: null });
      expect(await readdir(join(dataDir, "books"))).toEqual([id]);
    });

    it("should delete a book that was renamed and leave nothing behind", async () => {
      const id = await addBook();
      await patch(id, { title: "The Better Title" });

      expect((await send("DELETE", `/api/books/${id}`)).status).toBe(204);
      expect((await app.request(`/api/books/${id}`)).status).toBe(404);
      expect(await (await app.request("/api/books")).json()).toEqual([]);
      expect(await entries(join(dataDir, "books"))).toEqual([]);
      expect(await entries(join(dataDir, "tmp"))).toEqual([]);
    });
  });

  describe("storage and notes", () => {
    const storage = async () => (await (await app.request("/api/storage")).json()) as StorageView;
    const bookIds = async () => ((await (await app.request("/api/books")).json()) as BookSummary[]).map((b) => b.id);
    const notesOf = async (id: string) => (await (await app.request(`/api/books/${id}/notes`)).json()) as Note[];

    it("should say how much room the books take, and refuse a book that would take them past the limit", async () => {
      expect(await storage()).toEqual({ used: 0, limit: null, where: "local" });
      const id = await addBook();
      const files = await readdir(join(dataDir, "books", id), { recursive: true, withFileTypes: true });
      const onDisk = await Promise.all(files.filter((f) => f.isFile()).map(async (f) => (await stat(join(f.parentPath, f.name))).size));
      const { used } = await storage();
      expect(used).toBe(onDisk.reduce((sum, size) => sum + size, 0));

      const second = sampleBook("Second Book");
      // Too little room for the PDF itself: refused before the book is read.
      restart(used + 100);
      const early = await upload(second);
      expect(early.status).toBe(507);
      expect(await early.json()).toMatchObject({ error: "storage_full", message: expect.stringContaining("Remove a book to make room.") });

      // Room for the PDF but not for the parsed book that comes with it: refused before anything is stored.
      restart(used + pdfBytes(second).length + 10);
      expect((await upload(second)).status).toBe(507);
      expect(await bookIds()).toEqual([id]);
      expect(await storage()).toEqual({ used, limit: used + pdfBytes(second).length + 10, where: "local" });
      expect(await entries(join(dataDir, "tmp"))).toEqual([]);

      restart(used * 3);
      expect((await upload(second)).status).toBe(201);
    });

    it("should keep a book's notes with it one change at a time, and remove them with it", async () => {
      const id = await addBook();
      const note = (n: string, blockId = "c1-b2", quote = n): Note => ({ id: n, chapterId: "c1", blockId, quote, mode: "word", lang: "bn" });
      const put = (n: Note, before: string | null = null) => send("PUT", `/api/books/${id}/notes/${n.id}`, { note: n, before });
      expect(await notesOf(id)).toEqual([]);

      // Two devices add a note each, neither knowing the other's: both are kept.
      expect((await Promise.all([put(note("phone")), put(note("desk"))])).map((r) => r.status)).toEqual([204, 204]);
      expect((await notesOf(id)).map((n) => n.id).sort()).toEqual(["desk", "phone"]);

      // Asking the same thing about the same text again replaces the old note; a note put back goes where it was.
      expect((await put({ ...note("again"), quote: "phone" })).status).toBe(204);
      expect((await notesOf(id)).map((n) => n.id).sort()).toEqual(["again", "desk"]);
      expect((await send("DELETE", `/api/books/${id}/notes/desk`)).status).toBe(204);
      expect((await send("DELETE", `/api/books/${id}/notes/desk`)).status).toBe(204);
      expect((await put(note("desk"), "again")).status).toBe(204);
      expect((await notesOf(id)).map((n) => n.id)).toEqual(["desk", "again"]);

      expect((await send("PUT", `/api/books/${id}/notes/x`, { note: { ...note("x"), mode: "shout" } })).status).toBe(400);
      expect((await send("PUT", `/api/books/${id}/notes/other`, { note: note("x") })).status).toBe(400);
      expect((await send("PUT", `/api/books/${id}/notes/x`, [note("x")])).status).toBe(400);

      expect((await send("DELETE", `/api/books/${id}`)).status).toBe(204);
      expect((await app.request(`/api/books/${id}/notes`)).status).toBe(404);
      expect((await put(note("late"))).status).toBe(404);
      expect(await entries(join(dataDir, "books"))).toEqual([]);
    });

    it("should keep the reader's own questions exactly as they were answered, up to the most a note may hold, and refuse any other shape", async () => {
      const id = await addBook();
      // A turn as the server itself sends one, at every limit: six sources, one of them cut to the longest a source may be,
      // and an answer that ran on until it was stopped.
      const lines = Array.from({ length: 6 }, (_, at) => `Line ${at + 1} of the book begins here ${"and it goes on and on ".repeat(at === 0 ? 20 : 1)}to its end.`);
      const blocks = lines.map((line, at) => ({ id: `c1-b${at}`, text: line }));
      const reader = createAskReader(blocks.map((block) => ({ chapter: { id: "c1", title: "First Chapter", blocks }, block })));
      const reply = `<answer>${lines.map((line, at) => `\u0995\u09A5\u09BE [[${at + 1}: ${line}]]`).join(" ")} ${"\u09B8\u09AE\u09C1\u09A6\u09CD\u09B0 \u09B6\u09BE\u09A8\u09CD\u09A4 \u099B\u09BF\u09B2\u0964 ".repeat(400)}</answer>`;
      const sources: AskSource[] = [];
      let answer = "";
      for (const one of [...reader.push(reply), ...reader.end()]) {
        if (one.event === "delta") answer += one.data.text;
        else if (one.event === "source") {
          // A source is kept as it was sent, without its number: that is its place in the list.
          const { n, ...source } = one.data;
          sources[n - 1] = source;
        }
      }
      expect([answer.length > MAX_ASK_ANSWER_CHARS - 400, answer.length <= MAX_ASK_ANSWER_CHARS, sources.length]).toEqual([true, true, 6]);
      expect(sources[0]!.quote.length).toBeGreaterThan(MAX_ASK_SOURCE_CHARS - 20);
      // The first line goes on after its source, so words follow it. The others are whole paragraphs, with none around them.
      expect(sources[0]!.after.length).toBeGreaterThan(MAX_ASK_AROUND_CHARS - 20);
      expect(sources[1]).toMatchObject({ before: "", after: "" });
      const turn: AskTurn = { question: "\u0995\u09C7\u09A8?", scope: "read", answer, sources };
      // A chapter's own question has no passage: its quote is empty.
      const note = { id: "asked", chapterId: "c1", blockId: "c1-b3", quote: "", lang: "bn", mode: "ask", turns: Array.from({ length: MAX_ASK_TURNS }, () => turn), saved: true };
      const put = (body: unknown) => send("PUT", `/api/books/${id}/notes/asked`, { note: body, before: null });

      // Eight such answers are more than the 64 KiB a note's request could be before.
      expect(new TextEncoder().encode(JSON.stringify(note)).length).toBeGreaterThan(64 * 1024);
      expect((await put(note)).status).toBe(204);
      expect(await notesOf(id)).toEqual([note]);
      expect((await put({ ...note, quote: "the reader taps", offset: 26, saved: undefined })).status).toBe(204);

      const one = (change: Partial<AskTurn> | Record<string, unknown>) => ({ ...note, turns: [{ ...turn, ...change }] });
      const source = (change: Record<string, unknown>) => one({ sources: [{ ...sources[0]!, ...change }, ...sources.slice(1)] });
      const refused: [string, unknown][] = [
        ["no turn", { ...note, turns: [] }],
        ["more turns than a thread has", { ...note, turns: [...note.turns, turn] }],
        ["saved as anything but true", { ...note, saved: false }],
        ["a field of another kind of note", { ...note, color: "yellow" }],
        ["an offset that is no place", { ...note, offset: 1.5 }],
        ["a field a turn does not have", one({ model: "x" })],
        ["a mark without its source", one({ answer: "It sailed [[7]]." })],
        ["a mark numbered from 0", one({ answer: "It sailed [[0]]." })],
        ["an answer longer than is kept", one({ answer: "a".repeat(MAX_ASK_ANSWER_CHARS + 1) })],
        ["an empty answer", one({ answer: " " })],
        ["a question longer than is asked", one({ question: "why ".repeat(126) })],
        ["an unknown scope", one({ scope: "chapter" })],
        ["more sources than an answer has", one({ sources: [...sources, sources[0]!] })],
        ["a source longer than is kept", source({ quote: "a".repeat(MAX_ASK_SOURCE_CHARS + 1) })],
        ["a source with a block id too long", source({ blockId: "b".repeat(201) })],
        ["a source with a chapter id too long", source({ chapterId: "c".repeat(201) })],
        ["a source with no place", source({ offset: "0" })],
        ["a source without the words before it", source({ before: undefined })],
        ["more words after a source than are kept", source({ after: "a".repeat(MAX_ASK_AROUND_CHARS + 1) })],
        ["a source past the end of its chapter", source({ part: 1.01 })],
        ["a source that is no part of its chapter", source({ part: null })],
        ["a field a source does not have", source({ note: "x" })],
      ];
      for (const [label, body] of refused) expect((await put(body)).status, label).toBe(400);
    });

    it("should keep highlights with the notes, change one's colour when the same words are highlighted again, and refuse a bad one", async () => {
      const id = await addBook();
      // "the one" in "Beta paragraph is the one the reader taps."
      const passage = { chapterId: "c1", blockId: "c1-b2", quote: "the one", lang: "bn" } as const;
      const question: Note = { ...passage, id: "asked", mode: "simple" };
      const highlight = (n: string, color: HighlightColor): Note => ({ ...passage, id: n, mode: "highlight", color, offset: 18 });
      const put = (body: unknown, noteId: string) => send("PUT", `/api/books/${id}/notes/${noteId}`, { note: body, before: null });

      expect((await put(question, "asked")).status).toBe(204);
      expect((await put(highlight("first", "yellow"), "first")).status).toBe(204);
      // The question about the same words is not a highlight, so it stays.
      expect((await put(highlight("again", "green"), "again")).status).toBe(204);
      expect(await notesOf(id)).toEqual([question, highlight("again", "green")]);

      // Only a highlight has a colour, one of the four, and the place of its words in the paragraph.
      expect((await put({ ...question, color: "yellow" }, "asked")).status).toBe(400);
      expect((await put({ ...highlight("bad", "pink"), color: "purple" }, "bad")).status).toBe(400);
      expect((await put({ ...highlight("bad", "pink"), color: undefined }, "bad")).status).toBe(400);
      expect((await put({ ...highlight("bad", "pink"), offset: -1 }, "bad")).status).toBe(400);
      expect(await notesOf(id)).toEqual([question, highlight("again", "green")]);
    });

    it("should keep distinct reflections at an exact passage offset and edit one by id", async () => {
      const id = await addBook();
      const passage = { chapterId: "c1", blockId: "c1-b2", quote: "the one", lang: "bn" } as const;
      const question: Note = { ...passage, id: "asked", mode: "simple" };
      const highlight: Note = { ...passage, id: "marked", mode: "highlight", color: "yellow", offset: 18 };
      const reflection = (noteId: string, text: string) => ({ ...passage, id: noteId, mode: "reflection", offset: 18, text });
      const put = (note: unknown, noteId: string) => send("PUT", `/api/books/${id}/notes/${noteId}`, { note, before: null });

      expect((await put(question, question.id)).status).toBe(204);
      expect((await put(highlight, highlight.id)).status).toBe(204);
      expect((await put(reflection("first", "A thought"), "first")).status).toBe(204);
      expect((await put(reflection("second", "Another thought"), "second")).status).toBe(204);
      expect(await notesOf(id)).toEqual([question, highlight, reflection("first", "A thought"), reflection("second", "Another thought")]);

      expect((await put(reflection("first", "An edited thought"), "first")).status).toBe(204);
      expect(await notesOf(id)).toEqual([question, highlight, reflection("second", "Another thought"), reflection("first", "An edited thought")]);

      for (const bad of [
        { ...reflection("bad", "  ") },
        { ...reflection("bad", "x"), offset: -1 },
        { ...reflection("bad", "x"), offset: 1.5 },
        { ...reflection("bad", "x"), offset: undefined },
        { ...reflection("bad", "x"), text: "x".repeat(5_001) },
        { ...reflection("bad", "x"), color: "yellow" },
      ]) expect((await put(bad, "bad")).status).toBe(400);
      expect((await notesOf(id)).length).toBe(4);

      // A thought about the chapter as a whole stands on no passage.
      const thought = { ...reflection("thought", "What stayed"), quote: "" };
      expect((await put(thought, "thought")).status).toBe(204);
      expect((await notesOf(id)).at(-1)).toEqual(thought);
    });

    it("should retain a saved AI answer against a stale same-question write", async () => {
      const id = await addBook();
      const question = { id: "original", chapterId: "c1", blockId: "c1-b2", quote: "reader", mode: "word", lang: "bn" } as const;
      const put = (note: unknown, noteId: string) => send("PUT", `/api/books/${id}/notes/${noteId}`, { note, before: null });

      expect((await put(question, question.id)).status).toBe(204);
      expect((await put({ ...question, offset: -1 }, question.id)).status).toBe(400);
      expect((await put({ ...question, offset: 1.5 }, question.id)).status).toBe(400);
      expect((await put({ ...question, savedAnswer: "The answer as read." }, question.id)).status).toBe(204);
      expect(await notesOf(id)).toEqual([{ ...question, savedAnswer: "The answer as read." }]);
      expect((await put({ ...question, id: "stale" }, "stale")).status).toBe(204);
      expect(await notesOf(id)).toEqual([{ ...question, savedAnswer: "The answer as read." }]);

      expect((await put({ ...question, savedAnswer: "  " }, question.id)).status).toBe(400);
      expect((await put({ ...question, savedAnswer: "x".repeat(20_001) }, question.id)).status).toBe(400);
      expect(await notesOf(id)).toEqual([{ ...question, savedAnswer: "The answer as read." }]);
      // An explicit same-id re-ask can clear the snapshot before replacing it with the new answer.
      expect((await put(question, question.id)).status).toBe(204);
      expect(await notesOf(id)).toEqual([question]);

      const anchored = { ...question, id: "anchored", offset: 7 };
      expect((await put(anchored, anchored.id)).status).toBe(204);
      expect(await notesOf(id)).toEqual([anchored]);
      expect((await put(question, question.id)).status).toBe(204);
      expect(await notesOf(id)).toEqual([anchored]);
      const secondOccurrence = { ...question, id: "second-occurrence", offset: 19 };
      expect((await put(secondOccurrence, secondOccurrence.id)).status).toBe(204);
      expect(await notesOf(id)).toEqual([anchored, secondOccurrence]);
    });

    it("should keep an answer as it finished with a question, and refuse one on a highlight or a reflection", async () => {
      const id = await addBook();
      const question = { id: "q", chapterId: "c1", blockId: "c1-b2", quote: "reader", mode: "simple", lang: "bn", offset: 3 } as const;
      const put = (note: unknown, noteId: string) => send("PUT", `/api/books/${id}/notes/${noteId}`, { note, before: null });

      expect((await put({ ...question, answer: "It finished like this." }, "q")).status).toBe(204);
      expect(await notesOf(id)).toEqual([{ ...question, answer: "It finished like this." }]);
      // Beside a saved answer, which is the reader's own choice and the one the notebook lists.
      expect((await put({ ...question, answer: "It finished like this.", savedAnswer: "Chosen." }, "q")).status).toBe(204);
      expect(await notesOf(id)).toEqual([{ ...question, answer: "It finished like this.", savedAnswer: "Chosen." }]);
      for (const answer of ["  ", "", "x".repeat(20_001), 5, null]) expect((await put({ ...question, answer }, "q")).status).toBe(400);
      expect(await notesOf(id)).toEqual([{ ...question, answer: "It finished like this.", savedAnswer: "Chosen." }]);

      const mark = { id: "h", chapterId: "c1", blockId: "c1-b2", quote: "reader", mode: "highlight", color: "yellow", lang: "bn", offset: 3 } as const;
      expect((await put({ ...mark, answer: "no" }, "h")).status).toBe(400);
      expect((await put({ id: "r", chapterId: "c1", blockId: "c1-b2", quote: "reader", mode: "reflection", lang: "bn", offset: 3, text: "mine", answer: "no" }, "r")).status).toBe(400);
      expect((await notesOf(id)).length).toBe(1);
    });

    it("should not give a book added again what an earlier copy of it left behind", async () => {
      // A store that, once, cannot clear away a folder.
      const local = createLocalStore(dataDir);
      let clearing: "works" | "fails once" = "works";
      library = createLibrary(dataDir, {
        store: {
          ...local,
          removeAll: async (prefix) => {
            if (clearing === "works") return local.removeAll(prefix);
            clearing = "works";
            throw new Error("the bucket did not answer");
          },
        },
      });
      app = appFor(library);
      const id = await addBook();
      const note: Note = { id: "old", chapterId: "c1", blockId: "c1-b2", quote: "reader", mode: "word", lang: "bn" };
      await send("PUT", `/api/books/${id}/notes/old`, { note, before: null });
      // Removed, but its files could not all be cleared away before the same book was added again.
      clearing = "fails once";
      vi.spyOn(console, "warn").mockImplementation(() => {});
      expect((await send("DELETE", `/api/books/${id}`)).status).toBe(204);
      expect(await readdir(join(dataDir, "books", id))).toContain("notes.json");

      expect((await upload(sampleBook())).status).toBe(201);
      expect(await notesOf(id)).toEqual([]);
    });

    it("should clear away a book that was half added or half removed when DeepRead stopped", async () => {
      const id = await addBook();
      // Stopped after the PDF was stored, before meta.json: a book that never was.
      const unfinished = join(dataDir, "books", "half-added-0123abcd");
      await mkdir(join(unfinished, "cache"), { recursive: true });
      await writeFile(join(unfinished, "source.pdf"), "%PDF-1.4");
      const before = (await storage()).used;

      restart();
      expect(await bookIds()).toEqual([id]);
      expect(await readdir(join(dataDir, "books"))).toEqual([id]);
      expect((await storage()).used).toBe(before - "%PDF-1.4".length);
    });
  });

  describe("pinning books", () => {
    const pin = (id: string) => send("PUT", `/api/books/${id}/pin`);
    const unpin = (id: string) => send("DELETE", `/api/books/${id}/pin`);
    const shelf = async () => (await (await app.request("/api/books")).json()) as BookSummary[];
    /** When each book on the shelf was pinned, by title: null for a book that is not. */
    const pinnedAts = async () => Object.fromEntries((await shelf()).map((book) => [book.title, book.pinnedAt ?? null]));
    const pinsFile = async () => JSON.parse(await readFile(join(dataDir, "pins.json"), "utf8")) as Record<string, string>;

    afterEach(() => {
      vi.useRealTimers();
    });

    it("should pin a book, move the pin when it is pinned again, and unpin it, however many times", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime("2026-03-01T09:00:00.000Z");
      const first = await addBook(sampleBook("First Book"));
      vi.setSystemTime("2026-03-01T09:05:00.000Z");
      const second = await addBook(sampleBook("Second Book"));
      expect(await pinnedAts()).toEqual({ "First Book": null, "Second Book": null });

      vi.setSystemTime("2026-03-01T10:00:00.000Z");
      const pinned = await pin(first);
      expect(pinned.status).toBe(200);
      expect(await pinned.json()).toEqual({ pinnedAt: "2026-03-01T10:00:00.000Z" });
      expect(await pinnedAts()).toEqual({ "First Book": "2026-03-01T10:00:00.000Z", "Second Book": null });
      expect(await (await app.request(`/api/books/${first}`)).json()).toMatchObject({ pinnedAt: "2026-03-01T10:00:00.000Z" });
      expect(await (await app.request(`/api/books/${second}`)).json()).not.toHaveProperty("pinnedAt");
      // Pinned or not, the list stays newest added first: the screen splits the sections.
      expect((await shelf()).map((book) => book.title)).toEqual(["Second Book", "First Book"]);

      vi.setSystemTime("2026-03-01T10:05:00.000Z");
      expect(await (await pin(second)).json()).toEqual({ pinnedAt: "2026-03-01T10:05:00.000Z" });
      vi.setSystemTime("2026-03-01T10:10:00.000Z");
      expect(await (await pin(first)).json()).toEqual({ pinnedAt: "2026-03-01T10:10:00.000Z" });
      expect(await pinnedAts()).toEqual({ "First Book": "2026-03-01T10:10:00.000Z", "Second Book": "2026-03-01T10:05:00.000Z" });

      const unpinned = await unpin(first);
      expect(unpinned.status).toBe(204);
      expect(await unpinned.text()).toBe("");
      expect((await unpin(first)).status).toBe(204);
      expect(await pinnedAts()).toEqual({ "First Book": null, "Second Book": "2026-03-01T10:05:00.000Z" });
    });

    it("should answer not found for a book that is not on the shelf, and refuse an id that cannot be a book", async () => {
      await addBook();
      // The second is shaped like a book shared with the reader, which a library without profiles has none of.
      for (const id of ["no-such-book-12345678", "nobody--no-such-book-12345678"]) {
        for (const method of ["PUT", "DELETE"]) {
          const response = await send(method, `/api/books/${id}/pin`);
          expect(response.status).toBe(404);
          expect(await response.json()).toMatchObject({ error: "book_not_found" });
        }
      }
      for (const method of ["PUT", "DELETE"]) {
        const response = await send(method, "/api/books/Not_A_Book/pin");
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ error: "invalid_id" });
      }
      expect(await entries(dataDir)).not.toContain("pins.json");
    });

    it("should keep pins when DeepRead starts again, and drop a book's pin when the book is removed", async () => {
      const kept = await addBook(sampleBook("Kept Book"));
      const removed = await addBook(sampleBook("Removed Book"));
      const keptAt = ((await (await pin(kept)).json()) as { pinnedAt: string }).pinnedAt;
      const removedAt = ((await (await pin(removed)).json()) as { pinnedAt: string }).pinnedAt;

      restart();
      expect(await pinnedAts()).toEqual({ "Kept Book": keptAt, "Removed Book": removedAt });
      expect((await send("DELETE", `/api/books/${removed}`)).status).toBe(204);
      expect(await pinsFile()).toEqual({ [kept]: keptAt });

      // The same PDF is the same book id: it does not come back pinned.
      expect(await addBook(sampleBook("Removed Book"))).toBe(removed);
      expect(await pinnedAts()).toEqual({ "Kept Book": keptAt, "Removed Book": null });
      restart();
      expect(await pinnedAts()).toEqual({ "Kept Book": keptAt, "Removed Book": null });
    });

    it("should store the pins encrypted when an encryption key is set", async () => {
      const key = Buffer.alloc(32, 7);
      app = appFor(createLibrary(dataDir, { store: createEncryptedStore(createLocalStore(dataDir), key) }));
      const id = await addBook();
      const { pinnedAt } = (await (await pin(id)).json()) as { pinnedAt: string };

      const onDisk = await readFile(join(dataDir, "pins.json"));
      expect(startsSealed(onDisk)).toBe(true);
      expect(onDisk.includes(pinnedAt)).toBe(false);
      expect(onDisk.includes(id)).toBe(false);

      app = appFor(createLibrary(dataDir, { store: createEncryptedStore(createLocalStore(dataDir), key) }));
      expect((await shelf())[0]?.pinnedAt).toBe(pinnedAt);
    });

    it("should not write over the pins when they could not be read, whether the store failed or the file is damaged", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      vi.spyOn(console, "error").mockImplementation(() => {});
      const [a, b, c] = [await addBook(sampleBook("Book A")), await addBook(sampleBook("Book B")), await addBook(sampleBook("Book C"))];
      const aAt = ((await (await pin(a)).json()) as { pinnedAt: string }).pinnedAt;
      const bAt = ((await (await pin(b)).json()) as { pinnedAt: string }).pinnedAt;
      const saved = await readFile(join(dataDir, "pins.json"), "utf8");

      // The store does not answer when pins.json is asked for: the books still show, with no pins, and a pin cannot be saved.
      let answering = false;
      const local = createLocalStore(dataDir);
      restartWith({
        ...local,
        read: async (key) => {
          if (!answering && key === "pins.json") throw new Error("the bucket did not answer");
          return local.read(key);
        },
      });
      expect(await pinnedAts()).toEqual({ "Book A": null, "Book B": null, "Book C": null });
      expect((await pin(c)).status).toBe(500);
      expect(await readFile(join(dataDir, "pins.json"), "utf8")).toBe(saved);
      // It answers again: nothing was forgotten, and the pin that failed can be made.
      answering = true;
      expect((await pin(c)).status).toBe(200);
      expect(await pinnedAts()).toEqual({ "Book A": aAt, "Book B": bAt, "Book C": expect.any(String) });

      // A damaged file is not an empty one either.
      await writeFile(join(dataDir, "pins.json"), "{not json");
      restart();
      expect(await pinnedAts()).toEqual({ "Book A": null, "Book B": null, "Book C": null });
      expect((await pin(a)).status).toBe(500);
      expect((await unpin(a)).status).toBe(500);
      expect(await readFile(join(dataDir, "pins.json"), "utf8")).toBe("{not json");
    });
  });

  describe("remembering the books", () => {
    const calls: string[] = [];
    /** DeepRead starting again on the same data folder, noting its calls to the store; `alter` changes that store. */
    const restartCounting = (alter: (store: ObjectStore) => ObjectStore = (store) => store) => {
      calls.length = 0;
      library = createLibrary(dataDir, { store: alter(counted(createLocalStore(dataDir), calls)) });
      app = appFor(library);
    };
    /** What the library asked the store about which books there are and what each holds. */
    const lookups = () => calls.filter((call) => call.startsWith("list ") || call.endsWith("/meta.json"));
    const shelf = async () =>
      ((await (await app.request("/api/books")).json()) as BookSummary[]).map((book) => [book.title, book.progress?.blockId ?? null]);
    const titles = async () => (await library.list()).map((book) => book.title);

    it("should list and open books without asking the store again, and show every change made since", async () => {
      restartCounting();
      const first = await addBook(sampleBook("First Book"));
      const second = await addBook(sampleBook("Second Book"));
      // The listing made on first use, to clear away half-added books, is the one it keeps.
      expect(lookups()).toEqual(["list books/"]);

      calls.length = 0;
      expect(await shelf()).toEqual([["Second Book", null], ["First Book", null]]);
      expect(await (await app.request(`/api/books/${first}`)).json()).toMatchObject({ title: "First Book" });
      expect((await app.request(`/api/books/${first}/notes`)).status).toBe(200);
      // The notes themselves, and nothing to ask whether the book is there.
      expect(calls).toEqual([`read books/${first}/notes.json`]);

      // Renamed, a place saved, one book added and one removed: none of it is read back, and all of it shows.
      expect((await send("PATCH", `/api/books/${first}`, { title: "Renamed Book" })).status).toBe(200);
      expect((await send("PUT", `/api/books/${first}/progress`, { chapterId: "c2", blockId: "c2-b1" })).status).toBe(200);
      const third = await addBook(sampleBook("Third Book"));
      expect((await send("DELETE", `/api/books/${second}`)).status).toBe(204);
      expect(await shelf()).toEqual([["Third Book", null], ["Renamed Book", "c2-b1"]]);
      expect(lookups()).toEqual([]);

      // Started again, it lists the store once and reads each book once.
      restartCounting();
      expect(await shelf()).toEqual([["Third Book", null], ["Renamed Book", "c2-b1"]]);
      expect(lookups().sort()).toEqual(["list books/", `read books/${first}/meta.json`, `read books/${third}/meta.json`]);
      calls.length = 0;
      expect(await shelf()).toEqual([["Third Book", null], ["Renamed Book", "c2-b1"]]);
      expect(calls).toEqual([]);
    });

    it("should read a book again when reading or saving it failed, or when it changed while it was being read", async () => {
      const id = await addBook();
      vi.spyOn(console, "warn").mockImplementation(() => {});

      // The first read of meta.json fails: the book is left out of that list only.
      let failing = true;
      restartCounting((store) => ({
        ...store,
        read: async (key) => {
          if (!failing || !key.endsWith("/meta.json")) return store.read(key);
          failing = false;
          throw new Error("the bucket did not answer");
        },
      }));
      expect(await titles()).toEqual([]);
      expect(await titles()).toEqual(["Sample Book"]);

      // A save reaches the store but its answer is lost: what the store holds is what shows.
      restartCounting((store) => ({
        ...store,
        write: async (key, data) => {
          await store.write(key, data);
          if (key.endsWith("/meta.json")) throw new Error("the bucket did not answer");
        },
      }));
      expect(await titles()).toEqual(["Sample Book"]);
      await expect(library.update(id, { title: "Renamed Book" })).rejects.toThrow("the bucket did not answer");
      expect(await titles()).toEqual(["Renamed Book"]);

      // A list reads meta.json just before a rename, and gets its answer only once the rename is saved.
      let answered = () => {};
      let release = () => {};
      const readBeforeRename = new Promise<void>((resolve) => (answered = resolve));
      const renamed = new Promise<void>((resolve) => (release = resolve));
      let holding = true;
      restartCounting((store) => ({
        ...store,
        read: async (key) => {
          const data = await store.read(key);
          if (holding && key.endsWith("/meta.json")) {
            holding = false;
            answered();
            await renamed;
          }
          return data;
        },
      }));
      const listing = titles();
      await readBeforeRename;
      expect(await library.update(id, { title: "Second Name" })).toBe(true);
      release();
      expect(await listing).toEqual(["Renamed Book"]);
      expect(await titles()).toEqual(["Second Name"]);
    });
  });

  describe("revalidating book JSON", () => {
    it("should tag a chapter and the book's detail by the bytes sent, and answer 304 only while the book is on the shelf", async () => {
      const book = (await (await upload(sampleBook("Tagged Book"))).json()) as BookDetail;
      const chapterUrl = `/api/books/${book.id}/chapters/c1`;
      const chapter = await app.request(chapterUrl);
      const etag = chapter.headers.get("etag") ?? "";
      expect(chapter.status).toBe(200);
      expect(etag).toMatch(/^"[^"]+"$/);
      expect(chapter.headers.get("cache-control")).toBe("private, no-cache");
      expect(await chapter.json()).toMatchObject({ id: "c1" });
      expect((await app.request(chapterUrl, { headers: { "if-none-match": etag } })).status).toBe(304);
      expect((await app.request(chapterUrl, { headers: { "if-none-match": '"stale"' } })).status).toBe(200);

      const detailUrl = `/api/books/${book.id}`;
      const detailTag = (await app.request(detailUrl)).headers.get("etag") ?? "";
      expect((await app.request(detailUrl, { headers: { "if-none-match": detailTag } })).status).toBe(304);

      expect((await send("DELETE", `/api/books/${book.id}`)).status).toBe(204);
      expect((await app.request(chapterUrl, { headers: { "if-none-match": etag } })).status).toBe(404);
    });

    it("should gzip a long chapter for a client that takes gzip, under the same tag marked weak", async () => {
      const long = sampleBook("Long Book");
      long.chapters[0]!.blocks[1]!.text = "A sentence long enough to be worth compressing. ".repeat(60);
      const id = await addBook(long);
      const chapterUrl = `/api/books/${id}/chapters/c1`;
      const plain = await app.request(chapterUrl);
      const tag = plain.headers.get("etag") ?? "";
      const zipped = await app.request(chapterUrl, { headers: { "accept-encoding": "gzip, deflate, br" } });
      expect(zipped.headers.get("content-encoding")).toBe("gzip");
      expect(zipped.headers.get("etag")).toBe(`W/${tag}`);
      expect(zipped.headers.get("vary")).toBe("Accept-Encoding");
      const bytes = Buffer.from(await zipped.arrayBuffer());
      const text = await plain.text();
      expect(bytes.length).toBeLessThan(text.length / 4);
      expect(gunzipSync(bytes).toString("utf8")).toBe(text);
      expect((await app.request(chapterUrl, { headers: { "accept-encoding": "gzip", "if-none-match": `W/${tag}` } })).status).toBe(304);
      expect((await app.request(chapterUrl, { headers: { "accept-encoding": "gzip;q=0" } })).headers.get("content-encoding")).toBeNull();
    });

    it("should answer a notes poll with 304 until the notes change", async () => {
      const id = await addBook();
      const highlight = (noteId: string, blockId = "c1-b2", quote = "Beta") => ({ id: noteId, chapterId: "c1", blockId, quote, mode: "highlight", lang: "bn", color: "yellow", offset: 0 });
      expect((await send("PUT", `/api/books/${id}/notes/h1`, { note: highlight("h1"), before: null })).status).toBe(204);
      const notesUrl = `/api/books/${id}/notes`;
      const tag = (await app.request(notesUrl)).headers.get("etag") ?? "";
      expect(tag).toMatch(/^"[^"]+"$/);
      expect((await app.request(notesUrl, { headers: { "if-none-match": tag } })).status).toBe(304);
      expect((await send("PUT", `/api/books/${id}/notes/h2`, { note: highlight("h2", "c1-b3", "Gamma"), before: null })).status).toBe(204);
      const changed = await app.request(notesUrl, { headers: { "if-none-match": tag } });
      expect(changed.status).toBe(200);
      expect(((await changed.json()) as Note[]).map((note) => note.id)).toEqual(["h1", "h2"]);
    });
  });

  describe("covers", () => {
    const metaOf = async (id: string) =>
      JSON.parse(await readFile(join(dataDir, "books", id, "meta.json"), "utf8")) as Record<string, unknown>;
    const hasCover = async (id: string) =>
      ((await (await app.request("/api/books")).json()) as BookSummary[]).find((book) => book.id === id)?.hasCover;

    /**
     * Makes a book look stored before covers were kept, and starts DeepRead again on it: meta.json does not say whether
     * it has one, and there is no image.
     */
    async function fromBeforeCovers(id: string): Promise<void> {
      const { cover: _cover, ...meta } = await metaOf(id);
      await writeFile(join(dataDir, "books", id, "meta.json"), JSON.stringify(meta));
      await rm(join(dataDir, "books", id, "cover.webp"), { force: true });
      restart();
    }

    it("should keep the cover found in the PDF, serve it, and say which books have one", async () => {
      const covered = (await (await upload(sampleBook("Covered Book"))).json()) as BookDetail;
      const plain = (await (await upload(sampleBook("Plain Book"))).json()) as BookDetail;
      expect([covered.hasCover, plain.hasCover]).toEqual([true, false]);
      expect([await hasCover(covered.id), await hasCover(plain.id)]).toEqual([true, false]);

      const image = await app.request(`/api/books/${covered.id}/cover`);
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/webp");
      // Asked for again each time, as the next reader at this browser must not find it.
      expect(image.headers.get("cache-control")).toBe("private, no-cache");
      expect(new Uint8Array(await image.arrayBuffer())).toEqual(coverBytes("Covered Book"));
      const etag = image.headers.get("etag") ?? "";
      expect(etag).toMatch(/^"[^"]+"$/);
      // A proxy that compresses marks the tag as weak.
      for (const held of [etag, `W/${etag}`]) {
        expect((await app.request(`/api/books/${covered.id}/cover`, { headers: { "if-none-match": held } })).status).toBe(304);
      }

      const none = await app.request(`/api/books/${plain.id}/cover`);
      expect(none.status).toBe(404);
      expect(((await none.json()) as ApiError).error).toBe("cover_not_found");
      expect((await app.request("/api/books/nope-12345678/cover")).status).toBe(404);

      expect((await send("DELETE", `/api/books/${covered.id}`)).status).toBe(204);
      expect((await app.request(`/api/books/${covered.id}/cover`)).status).toBe(404);
    });

    it("should let the reader replace the cover with a picture of their own, and go back to the PDF's", async () => {
      const book = (await (await upload(sampleBook("Covered Book"))).json()) as BookDetail;
      expect(book.coverAt).toBeUndefined();
      const own = createCanvas(1200, 1800);
      own.getContext("2d").fillRect(0, 0, 1200, 1800);
      const put = async (bytes: BlobPart, id = book.id, name = "cover.png") => {
        const form = new FormData();
        form.set("file", new File([bytes], name, { type: "image/png" }));
        return app.request(`/api/books/${id}/cover`, { method: "PUT", body: form });
      };

      const replaced = await put(new Uint8Array(await own.encode("png")));
      expect(replaced.status).toBe(200);
      const detail = (await replaced.json()) as BookDetail;
      expect([detail.hasCover, typeof detail.coverAt]).toEqual([true, "string"]);
      // It is the picture now (scaled to 600 wide), not the PDF's page, and the list says when it was changed.
      const served = await app.request(`/api/books/${book.id}/cover`);
      expect(served.status).toBe(200);
      const image = await loadImage(Buffer.from(await served.arrayBuffer()));
      expect([image.width, image.height]).toEqual([600, 900]);
      expect(((await (await app.request("/api/books")).json()) as BookSummary[]).find((each) => each.id === book.id)?.coverAt).toBe(detail.coverAt);
      expect(await readdir(join(dataDir, "books", book.id))).toEqual(expect.arrayContaining(["cover.webp"]));

      // Refused, and the cover left as it was.
      expect(((await (await put("just some words")).json()) as ApiError).error).toBe("not_picture");
      expect((await put("just some words")).status).toBe(415);
      const form = new FormData();
      expect((await app.request(`/api/books/${book.id}/cover`, { method: "PUT", body: form })).status).toBe(400);
      expect((await put(new Uint8Array(6 * 1024 * 1024))).status).toBe(413);
      expect((await put(new Uint8Array(await own.encode("png")), "nope-12345678")).status).toBe(404);
      expect((await (await app.request(`/api/books/${book.id}`)).json() as BookDetail).coverAt).toBe(detail.coverAt);

      // Back to the PDF's page 1: the same bytes the import kept, and no mark of a chosen picture.
      const reset = await send("DELETE", `/api/books/${book.id}/cover`);
      expect(reset.status).toBe(200);
      expect(((await reset.json()) as BookDetail).coverAt).toBeUndefined();
      expect(new Uint8Array(await (await app.request(`/api/books/${book.id}/cover`)).arrayBuffer())).toEqual(coverBytes("Covered Book"));

      // A book whose page 1 is no cover has none again, and the library draws one.
      const plain = (await (await upload(sampleBook("Plain Book"))).json()) as BookDetail;
      expect((await put(new Uint8Array(await own.encode("png")), plain.id)).status).toBe(200);
      expect(await hasCover(plain.id)).toBe(true);
      const back = (await (await send("DELETE", `/api/books/${plain.id}/cover`)).json()) as BookDetail;
      expect([back.hasCover, back.coverAt]).toEqual([false, undefined]);
      expect((await app.request(`/api/books/${plain.id}/cover`)).status).toBe(404);
      expect((await send("DELETE", "/api/books/nope-12345678/cover")).status).toBe(404);
    });

    it("should look for the cover while the PDF is being parsed, not after it", async () => {
      // This parser finishes only once the cover has been asked for: one after the other, the upload would never end.
      let coverAskedFor = () => {};
      const asked = new Promise<void>((resolve) => (coverAskedFor = resolve));
      const both = createApp({
        library,
        parsePdf: async (path) => {
          await asked;
          return fakeParsePdf(path);
        },
        renderCover: (path) => {
          coverAskedFor();
          return fakeRenderCover(path);
        },
        llm: llm.llm,
        quickTranslate: async (text) => text,
      });
      const form = new FormData();
      form.set("file", new File([pdfBytes(sampleBook("Covered Book"))], "book.pdf", { type: "application/pdf" }));
      const response = await both.request("/api/books", { method: "POST", body: form });
      expect(response.status).toBe(201);
      expect(((await response.json()) as BookDetail).hasCover).toBe(true);
    });

    it("should find the covers of books added before covers were kept, one book at a time and only once", async () => {
      const ids: string[] = [];
      for (const title of ["Covered One", "Covered Two", "Plain Three"]) ids.push(await addBook(sampleBook(title)));
      for (const id of ids) await fromBeforeCovers(id);
      expect(await Promise.all(ids.map(hasCover))).toEqual([false, false, false]);
      expect((await app.request(`/api/books/${ids[0]}/cover`)).status).toBe(404);

      let drawing = 0;
      let mostAtOnce = 0;
      const drawn: string[] = [];
      const renderCover: RenderCover = async (path) => {
        drawing += 1;
        mostAtOnce = Math.max(mostAtOnce, drawing);
        drawn.push(basename(dirname(path)));
        await new Promise((resolve) => setTimeout(resolve, 5));
        drawing -= 1;
        return fakeRenderCover(path);
      };
      await library.addMissingCovers(renderCover);

      expect(mostAtOnce).toBe(1);
      expect([...drawn].sort()).toEqual([...ids].sort());
      expect(await Promise.all(ids.map(hasCover))).toEqual([true, true, false]);
      expect(await Promise.all(ids.map(async (id) => (await metaOf(id)).cover))).toEqual([true, true, false]);
      const image = await app.request(`/api/books/${ids[1]}/cover`);
      expect(new Uint8Array(await image.arrayBuffer())).toEqual(coverBytes("Covered Two"));

      // Every book has been looked at now, the one without a cover too, so the next start draws nothing.
      await library.addMissingCovers(renderCover);
      expect(drawn).toHaveLength(3);
    });

    it("should keep a reading position saved while a cover is drawn, and not bring back a book removed meanwhile", async () => {
      const kept = await addBook(sampleBook("Covered Kept"));
      const removed = await addBook(sampleBook("Covered Removed"));
      await fromBeforeCovers(kept);
      await fromBeforeCovers(removed);

      // While each cover is being drawn, the reader saves their place in one book and removes the other.
      await library.addMissingCovers(async (path) => {
        const cover = await fakeRenderCover(path);
        if (basename(dirname(path)) === kept) await send("PUT", `/api/books/${kept}/progress`, { chapterId: "c2", blockId: "c2-b1" });
        else expect((await send("DELETE", `/api/books/${removed}`)).status).toBe(204);
        return cover;
      });

      expect(await readdir(join(dataDir, "books"))).toEqual([kept]);
      expect(await (await app.request(`/api/books/${kept}`)).json()).toMatchObject({
        hasCover: true,
        progress: { chapterId: "c2", blockId: "c2-b1" },
      });
      expect(await entries(join(dataDir, "tmp"))).toEqual([]);
    });
  });

  describe("explain", () => {
    it("should stream deltas then done, and serve the repeat request from the cache", async () => {
      const id = await addBook();
      llm.state.script = (_request, call) => (call === 1 ? ["Mean", "ing: ", "everywhere"] : ["a different answer"]);

      const first = await send("POST", "/api/ai/explain", explainBody(id));
      expect(first.headers.get("content-type")).toContain("text/event-stream");
      const firstEvents = await readSse(first);
      expect(firstEvents.map((e) => e.event)).toEqual(["delta", "delta", "delta", "done"]);
      expect(textOf(firstEvents)).toBe("Meaning: everywhere");
      expect(firstEvents.at(-1)?.data).toEqual({ cached: false });

      const second = await readSse(await send("POST", "/api/ai/explain", explainBody(id)));
      expect(second.map((e) => e.event)).toEqual(["delta", "done"]);
      expect(textOf(second)).toBe("Meaning: everywhere");
      expect(second.at(-1)?.data).toEqual({ cached: true });

      // A different selection is a different question, so it is not served from the cache.
      const other = await readSse(await send("POST", "/api/ai/explain", explainBody(id, { selection: "taps" })));
      expect(textOf(other)).toBe("a different answer");
    });

    it("should tell the model which paragraph the reader is on, with its neighbours labelled", async () => {
      const id = await addBook();
      llm.state.script = (request) => [`${request.task}|${request.system}\n---\n${request.user}`];

      const text = textOf(await readSse(await send("POST", "/api/ai/explain", explainBody(id))));
      // A single tapped word is its own task, with its own effort level (TASK_PROFILES).
      expect(text).toContain("word|");
      expect(text).toContain("first language is Bangla");
      // A word only needs the paragraph before it; a note gets the wider context (ai-inputs.ts).
      expect(text).toContain(
        "[Text just before]\nAlpha paragraph has five words.\n\n[The reader is on this paragraph]\nBeta paragraph is the one the reader taps.\n\"\"\"",
      );
      expect(text).toContain('The reader tapped: "reader"');

      const note = textOf(await readSse(await send("POST", "/api/ai/explain", explainBody(id, { mode: "simple" }))));
      expect(note).toContain("[Text just before]\nFirst Chapter\n\nAlpha paragraph has five words.");
      expect(note).toContain("[Text just after]\nGamma paragraph comes after.");
    });

    it("should answer a Deep dive as the explain task, with its parts and the weight line in the prompt", async () => {
      const id = await addBook();
      llm.state.script = (request) => [`${request.task}|${request.user}`];
      const selection = "Beta paragraph is the one the reader taps.";
      const text = textOf(await readSse(await send("POST", "/api/ai/explain", explainBody(id, { mode: "deep", selection }))));
      expect(text).toContain("explain|");
      expect(text).toContain("**Under the surface:**");
      expect(text).toContain("**In real life:**");
      expect(text).toContain("Match the weight of the passage: for great suffering, keep the scenes serious.");
      // Its own answer, apart from Explain's, for the same selection.
      llm.state.script = () => ["a plain explanation"];
      expect(textOf(await readSse(await send("POST", "/api/ai/explain", explainBody(id, { mode: "simple", selection }))))).toBe("a plain explanation");
    });

    it("should make the book's translator's notes behind the first line translated, then put them in the Bangla of lines and words", async () => {
      const id = await addBook();
      const notes = { narrator: "Plain, natural চলিত.", characters: [{ name: "Beta", rendering: "বিটা", role: "a paragraph" }] };
      llm.state.script = (request) => (request.task === "style" ? [JSON.stringify(notes)] : [request.user]);
      const line = { mode: "native", selection: "Beta paragraph is the one the reader taps." };

      // The first answer does not wait for the notes, and has none.
      const first = textOf(await readSse(await send("POST", "/api/ai/explain", explainBody(id, line))));
      expect(first).not.toContain("Translator's notes");
      await vi.waitFor(async () => expect(await library.readStyle(id, "bn")).toMatchObject({ lang: "bn", narrator: "Plain, natural চলিত." }));

      // The same request now carries them, so it is a new question and not the cached answer.
      const second = textOf(await readSse(await send("POST", "/api/ai/explain", explainBody(id, line))));
      expect(second).toContain("Names: Beta = বিটা (a paragraph)");
      expect(second).toContain("Voice: Plain, natural চলিত.");
      // A tapped word gets the names and terms that match it, and a word that matches none is left as it was.
      expect(textOf(await readSse(await send("POST", "/api/ai/explain", explainBody(id, { selection: "Beta" }))))).toContain("Names: Beta = বিটা (a paragraph)");
      expect(textOf(await readSse(await send("POST", "/api/ai/explain", explainBody(id, { selection: "reader" }))))).not.toContain("Translator's notes");
      // Making them took the one request, and the lines and words after it none.
      expect(llm.state.calls).toBe(5);
    });

    it("should report a failed generation as an error event and never cache it", async () => {
      const id = await addBook();
      llm.state.script = (_request, call) =>
        call === 1
          ? (async function* () {
              yield "half an ans";
              throw new LlmError("timeout", "The AI took too long to answer. Please try again.");
            })()
          : ["a complete answer"];

      const failed = await readSse(await send("POST", "/api/ai/explain", explainBody(id)));
      expect(failed.map((e) => e.event)).toEqual(["delta", "error"]);
      expect(failed.at(-1)?.data).toEqual({ message: "The AI took too long to answer. Please try again." });

      const retry = await readSse(await send("POST", "/api/ai/explain", explainBody(id)));
      expect(retry.at(-1)).toEqual({ event: "done", data: { cached: false } });
      expect(textOf(retry)).toBe("a complete answer");
    });

    it("should stop the model call and cache nothing when the client disconnects", async () => {
      const id = await addBook();
      llm.state.script = async function* (request, call) {
        if (call > 1) {
          yield "fresh answer";
          return;
        }
        yield "first words";
        await new Promise<void>((resolve) => {
          const stopped = () => {
            llm.state.aborted = true;
            resolve();
          };
          if (request.signal?.aborted) stopped();
          else request.signal?.addEventListener("abort", stopped);
        });
      };

      const response = await send("POST", "/api/ai/explain", explainBody(id));
      const reader = response.body!.getReader();
      await reader.read();
      await reader.cancel();
      await vi.waitFor(() => expect(llm.state.aborted).toBe(true));

      const next = await readSse(await send("POST", "/api/ai/explain", explainBody(id)));
      expect(next.at(-1)).toEqual({ event: "done", data: { cached: false } });
      expect(textOf(next)).toBe("fresh answer");
    });
  });

  describe("chapter aids and ask", () => {
    it("should cache a preview, and regenerate it only when refresh is requested", async () => {
      const id = await addBook();
      llm.state.script = (_request, call) => [`preview v${call}`];
      const ask = (extra: Record<string, unknown> = {}) =>
        send("POST", "/api/ai/chapter", { bookId: id, chapterId: "c1", kind: "preview", lang: "bn", ...extra });

      expect(textOf(await readSse(await ask()))).toBe("preview v1");
      const cached = await readSse(await ask());
      expect(textOf(cached)).toBe("preview v1");
      expect(cached.at(-1)?.data).toEqual({ cached: true });

      const refreshed = await readSse(await ask({ refresh: true }));
      expect(textOf(refreshed)).toBe("preview v2");
      expect(refreshed.at(-1)?.data).toEqual({ cached: false });
      expect(textOf(await readSse(await ask()))).toBe("preview v2");
    });

    it("should send headings as markdown and drop the middle of an overlong chapter", async () => {
      const huge = sampleBook("Huge Book");
      huge.chapters[0]!.blocks.push(
        { id: "c1-b4", type: "paragraph", text: "START-MARK " + "x".repeat(250_000), page: 2 },
        { id: "c1-b5", type: "paragraph", text: "y".repeat(250_000) + " END-MARK", page: 2 },
      );
      const id = await addBook(huge);
      llm.state.script = (request) => [request.user];

      const user = textOf(
        await readSse(await send("POST", "/api/ai/chapter", { bookId: id, chapterId: "c1", kind: "preview", lang: "bn" })),
      );
      expect(user).toContain("## First Chapter\n\nAlpha paragraph has five words.");
      expect(user).toContain("START-MARK");
      expect(user).toContain("END-MARK");
      expect(user).toContain("The middle of this chapter was left out");
      expect(user.length).toBeLessThan(410_000);
    });

    it("should retry an invalid quiz once, accept fenced JSON, and cache the result", async () => {
      const id = await addBook();
      const question = (n: number) => ({ question: `Q${n}?`, options: ["a", "b", "c", "d"], answer: 2, why: "Because." });
      llm.state.script = (_request, call) => {
        if (call === 1) return ["Here is your quiz: not json at all"];
        if (call === 2) return ["```json\n" + JSON.stringify([question(1), question(2)]) + "\n```"];
        return [JSON.stringify([question(9)])];
      };
      const ask = (extra: Record<string, unknown> = {}) =>
        send("POST", "/api/ai/chapter", { bookId: id, chapterId: "c1", kind: "quiz", lang: "bn", ...extra });

      const quiz = await ask();
      expect(quiz.status).toBe(200);
      expect(await quiz.json()).toEqual({ kind: "quiz", questions: [question(1), question(2)] });
      // The cached copy is served without calling the model again.
      expect(await (await ask()).json()).toEqual({ kind: "quiz", questions: [question(1), question(2)] });
      expect(await (await ask({ refresh: true })).json()).toEqual({ kind: "quiz", questions: [question(9)] });
    });

    it("should fail with a clear error when the quiz is still invalid after the retry", async () => {
      const id = await addBook();
      // 3 options and an out-of-range answer are both shape violations.
      llm.state.script = () => [
        JSON.stringify([{ question: "Q?", options: ["a", "b", "c"], answer: 1, why: "w" }]),
      ];
      const bad = await send("POST", "/api/ai/chapter", { bookId: id, chapterId: "c1", kind: "quiz", lang: "bn" });
      expect(bad.status).toBe(502);
      expect(((await bad.json()) as { error: string }).error).toBe("quiz_invalid");

      llm.state.script = () => [JSON.stringify([{ question: "Q?", options: ["a", "b", "c", "d"], answer: 4, why: "w" }])];
      const outOfRange = await send("POST", "/api/ai/chapter", { bookId: id, chapterId: "c1", kind: "quiz", lang: "bn" });
      expect(outOfRange.status).toBe(502);
    });

    it("should ask 3 questions on only the text between two places of a chapter, through the quiz helper and its cache", async () => {
      const id = await addBook(longBook());
      const question = (n: number) => ({ question: `Q${n}?`, options: ["a", "b", "c", "d"], answer: 1, why: "Because." });
      const asked: LlmRequest[] = [];
      llm.state.script = (request, call) => {
        asked.push(request);
        // Two questions are too few and are asked for again; of four, the first three are kept.
        return [JSON.stringify((call === 1 ? [1, 2] : [1, 2, 3, 4]).map(question))];
      };
      // From just after "c1-b3:" to just after "c1-b5:".
      const check = () =>
        send("POST", "/api/ai/chapter", { bookId: id, chapterId: "c1", kind: "check", lang: "bn", from: { blockId: "c1-b3", start: 6 }, to: { blockId: "c1-b5", start: 6 } });

      const first = await check();
      expect(first.status).toBe(200);
      expect(await first.json()).toEqual({ kind: "check", questions: [question(1), question(2), question(3)] });
      expect(asked.map((request) => request.task)).toEqual(["quiz", "quiz"]);
      const { user } = asked[0]!;
      expect(user).toContain('"""\nthe tide went out');
      expect(user).toContain("c1-b4:");
      expect(user).toContain('c1-b5:\n"""');
      for (const outside of ["c1-b2:", "c1-b3:", "c1-b6:"]) expect(user).not.toContain(outside);

      expect(await (await check()).json()).toEqual({ kind: "check", questions: [question(1), question(2), question(3)] });
      expect(llm.state.calls).toBe(2);

      // A run from the chapter's top names the chapter's title, which the reader's app reads like a block.
      const top = await send("POST", "/api/ai/chapter", { bookId: id, chapterId: "c1", kind: "check", lang: "bn", from: { blockId: "chapter-title-c1", start: 0 }, to: { blockId: "c1-b2", start: 6 } });
      expect(top.status).toBe(200);
      expect(asked.at(-1)!.user).toContain('"""\n## Chapter 1\n\nc1-b1:');
    });

    it("should leave the middle out of a run that is longer than 3 questions need", async () => {
      const book = sampleBook("Long Run");
      book.chapters[0]!.blocks.push(
        { id: "c1-b4", type: "paragraph", text: "START-MARK " + "word ".repeat(10_000), page: 2 },
        { id: "c1-b5", type: "paragraph", text: "word ".repeat(10_000) + "END-MARK", page: 2 },
      );
      const id = await addBook(book);
      let user = "";
      llm.state.script = (request) => {
        user = request.user;
        return [JSON.stringify(Array.from({ length: 3 }, () => ({ question: "Q?", options: ["a", "b", "c", "d"], answer: 0, why: "Because." })))];
      };
      const check = await send("POST", "/api/ai/chapter", checkBody(id, { from: { blockId: "c1-b4", start: 0 }, to: { blockId: "c1-b5", start: 50_008 } }));
      expect(check.status).toBe(200);
      expect(user).toContain("START-MARK");
      expect(user).toContain("END-MARK");
      expect(user).toContain("The middle of this part was left out");
      expect(user.length).toBeLessThan(62_000);
    });

    describe("closing line", () => {
      const askClosing = (id: string, extra: Record<string, unknown> = {}) =>
        send("POST", "/api/ai/chapter", { bookId: id, chapterId: "c1", kind: "closing", lang: "bn", ...extra });
      const held = "You can now explain why it holds.";

      it("should return a checked line as JSON, and serve it from the cache until a refresh is asked for", async () => {
        const id = await addBook();
        llm.state.script = (_request, call) => [`You can now explain why answer ${call} holds.`];

        const first = await askClosing(id);
        expect(first.status).toBe(200);
        expect(await first.json()).toEqual({ kind: "closing", text: "You can now explain why answer 1 holds." });
        expect(await (await askClosing(id)).json()).toEqual({ kind: "closing", text: "You can now explain why answer 1 holds." });
        expect(llm.state.calls).toBe(1);

        expect(await (await askClosing(id, { refresh: true })).json()).toEqual({ kind: "closing", text: "You can now explain why answer 2 holds." });
        expect(await (await askClosing(id)).json()).toEqual({ kind: "closing", text: "You can now explain why answer 2 holds." });
        expect(llm.state.calls).toBe(2);
      });

      it("should ask again once, with a hint added, when the first line breaks the rules", async () => {
        const id = await addBook();
        const users: string[] = [];
        llm.state.script = (request, call) => {
          users.push(request.user);
          return call === 1 ? ["Well done, you finished the chapter!"] : [held];
        };

        const reply = await askClosing(id);
        expect(reply.status).toBe(200);
        expect(await reply.json()).toEqual({ kind: "closing", text: held });
        expect(users).toHaveLength(2);
        expect(users[1]!.startsWith(users[0]!)).toBe(true);
        expect(users[1]!.length).toBeGreaterThan(users[0]!.length);
      });

      it("should answer closing_invalid after two broken lines and cache nothing, and pass a model failure on", async () => {
        const id = await addBook();
        llm.state.script = () => ["Great job, you did it!"];
        const bad = await askClosing(id);
        expect(bad.status).toBe(502);
        expect(((await bad.json()) as { error: string }).error).toBe("closing_invalid");
        expect(llm.state.calls).toBe(2);

        // The third call reaching the model shows the broken lines were not kept.
        llm.state.script = () => [held];
        expect(await (await askClosing(id)).json()).toEqual({ kind: "closing", text: held });
        expect(llm.state.calls).toBe(3);

        llm.state.script = () => {
          throw new LlmError("timeout", "The AI took too long to answer. Please try again.");
        };
        const slow = await askClosing(id, { refresh: true });
        expect(slow.status).toBe(504);
        expect(((await slow.json()) as { error: string }).error).toBe("ai_timeout");
      });

      it("should tell the model where the chapter falls among the main chapters, and how the next one opens", async () => {
        const part = (id: string, title: string, text: string, kind?: SectionKind): Chapter => ({
          id,
          title,
          ...(kind ? { kind } : {}),
          startPage: 1,
          endPage: 1,
          blocks: [
            { id: `${id}-b0`, type: "heading", level: 1, text: title, page: 1 },
            { id: `${id}-b1`, type: "paragraph", text, page: 1 },
          ],
        });
        const opening = Array.from({ length: 130 }, (_, n) => `w${n + 1}`).join(" ");
        const id = await addBook({
          title: "Frame Book",
          author: "Bertrand Russell",
          pageCount: 6,
          warnings: [],
          chapters: [
            part("f1", "Copyright", "All rights reserved.", "front"),
            part("m1", "One", "First body.", "body"),
            part("m2", "Two", "Second body."),
            part("m3", "Three", "Third body."),
            part("m4", "Four", opening),
            part("b1", "Notes", "Footnotes.", "back"),
          ],
        });
        const seen: LlmRequest[] = [];
        llm.state.script = (request) => {
          seen.push(request);
          return [held];
        };
        const userFor = async (chapterId: string) => {
          const before = seen.length;
          expect((await askClosing(id, { chapterId })).status).toBe(200);
          expect(seen).toHaveLength(before + 1);
          expect(seen.at(-1)?.task).toBe("closing");
          return seen.at(-1)!.user;
        };

        // The third main chapter (position 2): its own frames, the next chapter's title and its first 120 words only.
        const third = await userFor("m3");
        expect(third).toContain("You can now tell <A> from <B>: ...");
        expect(third).toContain("Still open: ..., which the next chapter takes up.");
        expect(third).toContain("Four");
        expect(third).toContain("w120");
        expect(third).not.toContain("w121");
        expect(third).not.toContain("You can now explain why ...");
        expect(third).not.toContain("Notes");

        // Front matter is not counted, so the first main chapter is position 0, and the author's name is offered to the model.
        const first = await userFor("m1");
        expect(first).toContain("You can now explain why ...");
        expect(first).toContain("Next, <surname of Bertrand Russell> asks ...");
        expect(first).not.toContain("Copyright");

        // The last main chapter has nothing after it (the back matter is not a chapter), so there is no second sentence.
        const last = await userFor("m4");
        expect(last).toContain("You followed the argument from <starting point> to <conclusion>.");
        expect(last).toContain("no next chapter");
        expect(last).not.toContain("Still open");

        // A closing line belongs to a main chapter: matter before or after the book is turned down without asking the model.
        const turnedDown = await askClosing(id, { chapterId: "f1" });
        expect(turnedDown.status).toBe(400);
        expect(((await turnedDown.json()) as { error: string }).error).toBe("invalid_request");
        expect(seen).toHaveLength(3);
      });
    });

    it("should answer the reader's own question from the text read so far, with the book's own lines as its sources", async () => {
      const id = await addBook();
      const seen: LlmRequest[] = [];
      llm.state.script = (request) => {
        seen.push(request);
        // The second line it quotes is in the book, but after what the reader has read. It was never sent, so it is no source.
        // Of the questions it offers, the first is in the thread already and the second is the one being asked.
        return ["<answer>Beta is the one ", "tapped [[2: THE ONE the reader taps]]. Then [[3: Gamma paragraph comes after]] it ends.</answer>\n<next>\nWhat is Alpha?\nwho is beta\n", "Why five words?\n</next> My rules said to"];
      };
      const history = [{ question: "What is Alpha?", answer: "Alpha is first [[1]]." }];

      expect(await readSse(await send("POST", "/api/ai/ask", askBody(id, { history })))).toEqual([
        { event: "delta", data: { text: "Beta is the one" } },
        { event: "delta", data: { text: " tapped" } },
        // 62 of the chapter's 114 letters stand before the line: its heading, the first paragraph and 18 of its own.
        { event: "source", data: { n: 1, chapterId: "c1", blockId: "c1-b2", offset: 18, quote: "the one the reader taps", before: "Beta paragraph is ", after: ".", part: 62 / 114 } },
        { event: "delta", data: { text: " [[1]]. Then it ends." } },
        { event: "next", data: { questions: ["Why five words?"] } },
        { event: "done", data: {} },
      ]);
      expect(seen[0]).toMatchObject({ task: "ask" });
      expect(seen[0]!.system).toMatch(/<\/answer>[^\n]*<next>[\s\S]*<\/next>/);
      // The chapter's own title is not sent twice, and the text ends with the paragraph the asked words are in.
      expect(seen[0]!.user).toContain("## First Chapter\n[1] Alpha paragraph has five words.\n[2] Beta paragraph is the one the reader taps.\n\nThe reader is in: First Chapter");
      expect(seen[0]!.user).not.toMatch(/Gamma|Only paragraph here/);
      expect(seen[0]!.user).toContain('They selected these words: "the reader taps"');
      // The thread so far goes with it, without the marks of its own sources.
      expect(seen[0]!.user).toContain("Reader: What is Alpha?\nYou: Alpha is first.\n\nTheir question: Who is Beta?");
      expect(seen[0]!.system).toMatch(/Bangla[\s\S]*in the pages read so far/);
      // A thread may change its language: the answer follows this question, not the ones before it.
      expect(seen[0]!.system).toContain("Only this question counts");

      // With the scope "book" the rest of the book is sent too. An answer is never kept here: it is asked for again.
      await readSse(await send("POST", "/api/ai/ask", askBody(id, { scope: "book" })));
      expect(seen[1]!.user).toContain("[3] Gamma paragraph comes after.\n\n## Second Chapter\n[4] Only paragraph here.");
      expect(seen[1]!.system).not.toContain("pages read so far");
      expect(seen[1]!.system).not.toContain("Only this question counts");
      expect(llm.state.calls).toBe(2);
    });

    it("should send nothing past the end of the asked words of a long book, in either of the question's two model calls", async () => {
      const book = longBook();
      const id = await addBook(book);
      const text = (blockId: string) => book.chapters.flatMap((chapter) => chapter.blocks).find((block) => block.id === blockId)!.text;
      const seen: LlmRequest[] = [];
      llm.state.script = (request) => {
        seen.push(request);
        return request.task === "search" ? ["kraken, harbour"] : ["<answer>It is ", "there [[1: no such words in the text]].</answer>"];
      };
      // The asked words run from paragraph 30 of chapter 4 into paragraph 31, which is then the last one the reader has read.
      const quote = `${text("c4-b30").slice(-40)}\n\n${text("c4-b31").slice(0, 40)}`;
      const body = { bookId: id, chapterId: "c4", blockId: "c4-b30", quote, offset: 560, question: "\u0995\u09C0 \u09B9\u09AF\u09BC\u09C7\u099B\u09BF\u09B2?", scope: "read", history: [], lang: "bn" };

      expect(await readSse(await send("POST", "/api/ai/ask", body))).toEqual([
        { event: "delta", data: { text: "It is" } },
        { event: "delta", data: { text: " there." } },
        { event: "done", data: {} },
      ]);
      expect(seen.map((request) => request.task)).toEqual(["search", "ask"]);
      const [search, answer] = seen.map((request) => `${request.system}\n${request.user}`) as [string, string];
      // The answer is written from the pages before the passage, the last paragraph whole, and the page far back that the search words found.
      expect(answer).toContain(text("c4-b1"));
      expect(answer).toContain(text("c4-b31"));
      expect(answer).toContain(text("c1-b7"));
      const blocks = book.chapters.flatMap((chapter) => chapter.blocks.map((block) => ({ chapter, block })));
      const end = blocks.findIndex((one) => one.block.id === "c4-b31");
      const unread = blocks.filter((one, at) => at > end || one.block.hidden || one.chapter.kind === "front");
      expect(unread).toHaveLength(91);
      for (const { block } of unread) {
        expect(answer, block.id).not.toContain(`${block.id}:`);
        expect(search, block.id).not.toContain(`${block.id}:`);
      }
      // The call for search words sees none of the book but the words the reader asked about.
      expect(search).toContain(text("c4-b31").slice(0, 40));
      expect(blocks.filter((one) => search.includes(`${one.block.id}:`)).map((one) => one.block.id)).toEqual(["c4-b31"]);
    });

    it("should end with a plain request to ask again, and send nothing else, when the model writes no answer", async () => {
      const id = await addBook();
      llm.state.script = () => ["My rules say to reply inside <answer> and </answer>. The reader", " asks about paragraph 2: Beta paragraph is the one."];
      expect(await readSse(await send("POST", "/api/ai/ask", askBody(id)))).toEqual([{ event: "error", data: { message: expect.stringMatching(/ask again/i), retry: true } }]);
    });

    it("should say that asking again cannot help when the reader has no requests left today", async () => {
      const id = await addBook();
      const message = "You have used today's 2 requests of the admin's API model. It starts again tomorrow, or ask the admin for more.";
      llm.state.script = () => {
        throw new LlmError("limit", message);
      };
      expect(await readSse(await send("POST", "/api/ai/ask", askBody(id)))).toEqual([{ event: "error", data: { message, retry: false } }]);
    });

    it("should stop the question's first model call when the reader leaves", async () => {
      const id = await addBook(longBook());
      llm.state.script = async function* (request) {
        await new Promise<void>((resolve) => {
          const stopped = () => {
            llm.state.aborted = true;
            resolve();
          };
          if (request.signal?.aborted) stopped();
          else request.signal?.addEventListener("abort", stopped);
        });
        throw new LlmError("aborted", "The request was cancelled.");
      };
      const response = await send("POST", "/api/ai/ask", askBody(id, { chapterId: "c5", blockId: "c5-b60", quote: "", offset: undefined }));
      await vi.waitFor(() => expect(llm.state.calls).toBe(1));
      await response.body!.cancel();
      await vi.waitFor(() => expect(llm.state.aborted).toBe(true));
      expect(llm.state.calls).toBe(1);
    });
  });

  describe("request validation", () => {
    it("should reject malformed AI requests with a 4xx ApiError", async () => {
      const id = await addBook();
      const cases: Array<[string, string, unknown, number, string]> = [
        ["/api/ai/explain", "malformed JSON", "{oops", 400, "invalid_request"],
        ["/api/ai/explain", "not an object", "[1]", 400, "invalid_request"],
        ["/api/ai/explain", "unknown mode", explainBody(id, { mode: "shout" }), 400, "invalid_mode"],
        ["/api/ai/explain", "a highlight, which is never a question", explainBody(id, { mode: "highlight" }), 400, "invalid_mode"],
        ["/api/ai/explain", "unknown lang", explainBody(id, { lang: "xx" }), 400, "invalid_lang"],
        ["/api/ai/explain", "inherited lang key", explainBody(id, { lang: "constructor" }), 400, "invalid_lang"],
        ["/api/ai/explain", "blank selection", explainBody(id, { selection: "  " }), 400, "invalid_request"],
        ["/api/ai/explain", "missing book", explainBody("nope-12345678"), 404, "book_not_found"],
        ["/api/ai/explain", "missing chapter", explainBody(id, { chapterId: "c9" }), 404, "chapter_not_found"],
        ["/api/ai/explain", "missing block", explainBody(id, { blockId: "c1-b99" }), 404, "block_not_found"],
        ["/api/ai/chapter", "unknown kind", { bookId: id, chapterId: "c1", kind: "poem", lang: "bn" }, 400, "invalid_kind"],
        ["/api/ai/chapter", "bad refresh", { bookId: id, chapterId: "c1", kind: "recap", lang: "bn", refresh: "yes" }, 400, "invalid_request"],
        ["/api/ai/chapter", "unknown lang", { bookId: id, chapterId: "c1", kind: "recap", lang: "zz" }, 400, "invalid_lang"],
        ["/api/ai/chapter", "a check that names no places", checkBody(id, { from: undefined }), 400, "invalid_request"],
        ["/api/ai/chapter", "a check from a block that is not in the chapter", checkBody(id, { from: { blockId: "c2-b1", start: 0 } }), 400, "passage_not_found"],
        ["/api/ai/chapter", "a check that ends past the end of its block", checkBody(id, { to: { blockId: "c1-b3", start: 29 } }), 400, "passage_not_found"],
        ["/api/ai/chapter", "a check that ends before it starts", checkBody(id, { from: { blockId: "c1-b3", start: 0 }, to: { blockId: "c1-b1", start: 5 } }), 400, "passage_not_found"],
        ["/api/ai/chapter", "a check on too little text to ask about", checkBody(id), 400, "too_little_text"],
        ["/api/ai/ask", "blank question", askBody(id, { question: " " }), 400, "invalid_request"],
        ["/api/ai/ask", "a question longer than a note keeps", askBody(id, { question: "why ".repeat(126) }), 400, "invalid_request"],
        ["/api/ai/ask", "no quote", askBody(id, { quote: undefined }), 400, "invalid_request"],
        ["/api/ai/ask", "an offset that is no place", askBody(id, { offset: -1 }), 400, "invalid_request"],
        ["/api/ai/ask", "unknown scope", askBody(id, { scope: "chapter" }), 400, "invalid_request"],
        ["/api/ai/ask", "history of another shape", askBody(id, { history: [{ role: "user", text: "x" }] }), 400, "invalid_request"],
        ["/api/ai/ask", "a thread that is already full", askBody(id, { history: Array.from({ length: MAX_ASK_TURNS }, () => ({ question: "Why?", answer: "So." })) }), 400, "invalid_request"],
        ["/api/ai/ask", "unknown lang", askBody(id, { lang: "xx" }), 400, "invalid_lang"],
        ["/api/ai/ask", "missing chapter", askBody(id, { chapterId: "c9" }), 404, "chapter_not_found"],
        // Never answered from the whole chapter instead: without the passage there is no telling what the reader has read.
        ["/api/ai/ask", "a block that is not in the chapter", askBody(id, { blockId: "c2-b1" }), 400, "passage_not_found"],
        ["/api/ai/ask", "words that are not in the block", askBody(id, { quote: "the reader naps" }), 400, "passage_not_found"],
        ["/api/ai/ask", "a chapter's own question at a block that is not there", askBody(id, { quote: "", blockId: "c1-b99", offset: undefined }), 400, "passage_not_found"],
      ];
      for (const [path, label, body, status, error] of cases) {
        const response = await send("POST", path, body);
        expect(response.status, label).toBe(status);
        const json = (await response.json()) as { error: string; message: string };
        expect(json.error, label).toBe(error);
        expect(json.message.length, label).toBeGreaterThan(10);
        if (error.startsWith("invalid_")) expect(json.message, label).toBe("That did not work. Reload the page and try again.");
      }
      expect(llm.state.calls).toBe(0);
    });

    describe("a place replaced by a page that never saw it", () => {
      const long = (id: string) => ({ id, type: "paragraph" as const, text: `${id} ${"word ".repeat(599)}end.`, page: 1 });
      const twoLong = (): ParsedBook => {
        const book = sampleBook();
        return { ...book, chapters: book.chapters.map((chapter) => ({ ...chapter, blocks: [chapter.blocks[0]!, long(`${chapter.id}-b1`), long(`${chapter.id}-b2`)] })) };
      };
      const setUp = async () => {
        const id = await addBook(twoLong());
        const save = async (blockId: string, seen?: PlaceSeen, offset = 0) =>
          (await (await send("PUT", `/api/books/${id}/progress`, { chapterId: blockId.slice(0, 2), blockId, offset, ...(seen && { seen }) })).json()) as ReadingProgress;
        const phone = await save("c1-b1");
        // The laptop opened the book where the phone left it, and read on to chapter two.
        const laptop = await save("c2-b1", { known: phone.updatedAt, mark: "laptop" }, 6);
        return { id, save, phone, laptop };
      };

      it("should be kept once, through the saves after it, until the reader is done with it", async () => {
        const { id, save, phone, laptop } = await setUp();
        expect(laptop.left).toBeUndefined();
        const first = await save("c1-b1", { known: phone.updatedAt, mark: "p1" }, 20);
        expect(first.left).toMatchObject({ chapterId: "c2", blockId: "c2-b1", offset: 6, chapterTitle: "Second Chapter", at: first.updatedAt });
        expect(first.left!.quote).toMatch(/^word word .*word$/);
        const second = await save("c1-b1", { known: first.updatedAt, mark: "p2" }, 60);
        expect(second.left).toEqual(first.left);
        expect(((await (await app.request(`/api/books/${id}`)).json()) as BookDetail).progress?.left).toEqual(first.left);
        // Replaced once more by a page that knew of neither: the older one stays.
        expect((await save("c1-b2", { known: phone.updatedAt, mark: "tablet" })).left).toEqual(first.left);
        expect((await save("c1-b2", { known: second.updatedAt, mark: "p3", settled: first.left!.at })).left).toBeUndefined();
      });

      it("should not be kept when it is close by, the page's own, one the page cannot say anything of, or the place the reader went back to", async () => {
        const { save, phone, laptop } = await setUp();
        expect((await save("c2-b1", { known: phone.updatedAt, mark: "p1" }, 900)).left).toBeUndefined();
        // Its answer never came, so the phone still knows only the first place. It read on without a connection.
        expect((await save("c1-b1", { known: phone.updatedAt, mark: "p1" })).left).toBeUndefined();
        expect((await save("c2-b2")).left).toBeUndefined();
        const told = await save("c1-b1", { known: laptop.updatedAt, mark: "p2" });
        expect(told.left).toMatchObject({ blockId: "c2-b2" });
        expect((await save("c2-b2", { known: told.updatedAt, mark: "p3" }, 30)).left).toBeUndefined();
      });

      it("should be let go of after a week", async () => {
        const { save, phone } = await setUp();
        const first = await save("c1-b1", { known: phone.updatedAt, mark: "p1" });
        expect(first.left).toBeDefined();
        vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 8 * 86_400_000 });
        onTestFinished(() => void vi.useRealTimers());
        expect((await save("c1-b1", { known: first.updatedAt, mark: "p2" }, 20)).left).toBeUndefined();
      });
    });

    it("should validate progress bodies against the book", async () => {
      const id = await addBook();
      const put = (body: unknown) => send("PUT", `/api/books/${id}/progress`, body);
      expect((await put({ chapterId: "c1", blockId: "c1-b1" })).status).toBe(200);
      expect((await put({ chapterId: "c9", blockId: "c1-b1" })).status).toBe(404);
      expect((await put({ chapterId: "c1", blockId: "c2-b1" })).status).toBe(404);
      expect((await put({ chapterId: "c1" })).status).toBe(400);
      expect((await put("{oops")).status).toBe(400);
      // The line the reader was on, as a character offset into the 31 characters of "Alpha paragraph has five words."
      expect(await (await put({ chapterId: "c1", blockId: "c1-b1", offset: 16 })).json()).toMatchObject({ offset: 16 });
      expect((await (await app.request(`/api/books/${id}`)).json()) as BookDetail).toMatchObject({ progress: { blockId: "c1-b1", offset: 16 } });
      expect((await put({ chapterId: "c1", blockId: "c1-b1", offset: 31 })).status).toBe(200);
      for (const seen of [7, { known: 7 }, { mark: "" }, { settled: "x".repeat(65) }]) {
        expect((await put({ chapterId: "c1", blockId: "c1-b1", seen })).status, JSON.stringify(seen)).toBe(400);
      }
      for (const offset of [32, -1, 2.5, "16"]) {
        expect((await put({ chapterId: "c1", blockId: "c1-b1", offset })).status, `offset ${offset}`).toBe(400);
      }
    });
  });

  describe("quick translate", () => {
    it("should return the translation, and a 502 ApiError when the service fails", async () => {
      const ok = await app.request("/api/translate?q=ubiquitous&lang=bn");
      expect(await ok.json()).toEqual({ text: "ubiquitous", translation: "bn:ubiquitous", lang: "bn" });

      const down = await app.request("/api/translate?q=boom&lang=bn");
      expect(down.status).toBe(502);
      expect(((await down.json()) as { error: string }).error).toBe("translate_unavailable");
    });

    it("should reject missing text, unknown languages and text over 200 characters", async () => {
      expect((await app.request("/api/translate?lang=bn")).status).toBe(400);
      expect((await app.request("/api/translate?q=hello&lang=xx")).status).toBe(400);
      expect((await app.request(`/api/translate?q=${"a".repeat(201)}&lang=bn`)).status).toBe(400);
      expect((await app.request(`/api/translate?q=${"a".repeat(200)}&lang=bn`)).status).toBe(200);
    });
  });

  describe("AI helper", () => {
    it("should list the installed helpers and switch only to one that is installed", async () => {
      expect(await (await app.request("/api/ai/providers")).json()).toMatchObject({ active: "claude" });

      const put = (body: unknown) =>
        app.request("/api/ai/provider", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      expect((await put({ id: "gemini" })).status).toBe(400);
      const missing = await put({ id: "codex" });
      expect(missing.status).toBe(409);
      expect(((await missing.json()) as ApiError).message).toContain("Codex is not installed");
      expect(((await (await put({ id: "claude" })).json()) as AiStatus).active).toBe("claude");
    });
  });

  it("should refuse requests that come from another website or a non-local host name", async () => {
    const fromOtherSite = await app.request("/api/books", { method: "POST", headers: { origin: "https://evil.example" }, body: new FormData() });
    expect(fromOtherSite.status).toBe(403);
    expect(((await fromOtherSite.json()) as { error: string }).error).toBe("forbidden_origin");
    expect((await app.request("/api/health", { headers: { origin: "null" } })).status).toBe(403);
    expect((await app.request("http://evil.example/api/health")).status).toBe(403);

    // The dev server (another port) and plain tools such as curl (no Origin) are fine.
    expect((await app.request("/api/health", { headers: { origin: "http://localhost:5173" } })).status).toBe(200);
    expect((await app.request("http://127.0.0.1:8787/api/health", { headers: { origin: "http://127.0.0.1:8787" } })).status).toBe(200);
  });

  it("should answer unknown API paths with a JSON 404 and report health", async () => {
    expect(await (await app.request("/api/health")).json()).toEqual({ ok: true });
    const missing = await app.request("/api/nothing-here");
    expect(missing.status).toBe(404);
    expect(((await missing.json()) as { error: string }).error).toBe("not_found");
  });

  describe("remote access through a tunnel", () => {
    const KEY = "k3y-for-tests-0123456789";
    const TUNNEL = "https://quiet-river.trycloudflare.com";
    // What a tunnelled request really looks like here: cloudflared and the Vite proxy rewrite Host to
    // loopback, and Cloudflare's edge adds cf-connecting-ip and cf-ray.
    const viaTunnel = { "cf-connecting-ip": "203.0.113.7", "cf-ray": "8f0c1a2b3c4d5e6f-DAC" };
    let remote: Hono<AppEnv>;

    beforeEach(() => {
      remote = createApp({
        library,
        parsePdf: fakeParsePdf,
        renderCover: fakeRenderCover,
        llm: llm.llm,
        quickTranslate: async (text) => text,
        remoteKey: KEY,
      });
    });

    const unlockCookie = async (): Promise<string> => {
      const unlocked = await remote.request(`/api/unlock?key=${KEY}`, { headers: viaTunnel });
      return (unlocked.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    };

    it("should refuse a tunnelled request when the device has not been unlocked with the key", async () => {
      const response = await remote.request("/api/books", { headers: viaTunnel });
      expect(response.status).toBe(403);
      expect(((await response.json()) as { error: string }).error).toBe("locked");
      expect((await remote.request("/api/unlock?key=wrong-key", { headers: viaTunnel })).status).toBe(403);
      // A host name that is not this computer counts as remote too (production serving without a proxy).
      expect((await remote.request(`${TUNNEL}/api/books`)).status).toBe(403);
      // A cover is a book's own page: it is as private as the book.
      const id = await addBook(sampleBook("Covered Book"));
      expect((await remote.request(`/api/books/${id}/cover`, { headers: viaTunnel })).status).toBe(403);
    });

    it("should unlock a device with the key link and then answer its same-origin requests", async () => {
      const unlocked = await remote.request(`/api/unlock?key=${KEY}`, { headers: { ...viaTunnel, "sec-fetch-site": "none" } });
      expect(unlocked.status).toBe(302);
      expect(unlocked.headers.get("location")).toBe("/");
      const setCookie = unlocked.headers.get("set-cookie") ?? "";
      expect(setCookie).toMatch(/HttpOnly/i);
      expect(setCookie).toMatch(/SameSite=Strict/i);
      expect(setCookie).toMatch(/Secure/i);
      expect(setCookie).not.toMatch(/Domain=/i);

      const cookie = await unlockCookie();
      const headers = { ...viaTunnel, cookie, origin: TUNNEL, "sec-fetch-site": "same-origin" };
      expect((await remote.request("/api/books", { headers })).status).toBe(200);
      // The shelf's pictures are requested by the page itself, so they pass as same-origin too.
      const id = await addBook(sampleBook("Covered Book"));
      expect((await remote.request(`/api/books/${id}/cover`, { headers })).status).toBe(200);
    });

    it("should refuse another website even when the device is unlocked", async () => {
      const cookie = await unlockCookie();
      for (const site of ["cross-site", "same-site"]) {
        const borrowed = await remote.request("/api/books", {
          method: "POST",
          headers: { ...viaTunnel, cookie, origin: "https://evil.trycloudflare.com", "sec-fetch-site": site },
          body: new FormData(),
        });
        expect(borrowed.status).toBe(403);
      }
    });

    it("should keep this computer working without any key", async () => {
      expect((await remote.request("/api/health", { headers: { origin: "http://localhost:5173" } })).status).toBe(200);
    });

    it("should refuse all tunnelled requests when no key is configured", async () => {
      expect((await app.request("/api/books", { headers: viaTunnel })).status).toBe(403);
      expect((await app.request(`/api/unlock?key=${KEY}`, { headers: viaTunnel })).status).toBe(403);
      expect((await app.request(`/api/unlock?key=${KEY}`)).status).toBe(404);
    });
  });

  describe("published at its own web address", () => {
    const PUBLIC = "https://read.example.com";
    // What a visitor's request looks like on the server: the proxy keeps the Host they typed, and Cloudflare adds its headers.
    const viaCloudflare = { "cf-connecting-ip": "203.0.113.7", "cf-ray": "8f0c1a2b3c4d5e6f-DAC" };
    let published: Hono<AppEnv>;

    beforeEach(() => {
      published = createApp({
        library,
        parsePdf: fakeParsePdf,
        renderCover: fakeRenderCover,
        llm: llm.llm,
        quickTranslate: async (text) => text,
        publicOrigin: PUBLIC,
      });
    });

    it("should answer its own pages at that address without any key", async () => {
      const ownPage = { ...viaCloudflare, origin: PUBLIC, "sec-fetch-site": "same-origin" };
      expect((await published.request(`${PUBLIC}/api/books`, { headers: ownPage })).status).toBe(200);
      expect((await published.request(`${PUBLIC}/api/books`, { method: "POST", headers: ownPage, body: new FormData() })).status).toBe(400);
      // Opening an address directly, and tools such as curl, send no Origin.
      expect((await published.request(`${PUBLIC}/api/health`, { headers: viaCloudflare })).status).toBe(200);
    });

    it("should still refuse other websites and other host names", async () => {
      const fromOtherSite = await published.request(`${PUBLIC}/api/books`, {
        method: "POST",
        headers: { ...viaCloudflare, origin: "https://evil.example", "sec-fetch-site": "cross-site" },
        body: new FormData(),
      });
      expect(fromOtherSite.status).toBe(403);
      expect(((await fromOtherSite.json()) as { error: string }).error).toBe("forbidden_origin");
      const sameSite = { ...viaCloudflare, origin: PUBLIC, "sec-fetch-site": "same-site" };
      expect((await published.request(`${PUBLIC}/api/books`, { headers: sameSite })).status).toBe(403);
      expect((await published.request("https://other.example.com/api/books", { headers: viaCloudflare })).status).toBe(403);
      expect((await published.request(`${PUBLIC}/api/unlock?key=anything`, { headers: viaCloudflare })).status).toBe(404);
    });
  });

  describe("serving the built app", () => {
    let web: Hono<AppEnv>;

    beforeEach(async () => {
      const webRoot = join(dataDir, "dist");
      await mkdir(join(webRoot, "assets"), { recursive: true });
      await writeFile(join(webRoot, "index.html"), "<!doctype html><title>DeepRead</title>");
      await writeFile(join(webRoot, "assets", "index-abc123.js"), "console.log('app')");
      await writeFile(join(webRoot, "assets", "index-abc123.js.br"), "brotli bytes");
      await writeFile(join(webRoot, "assets", "index-abc123.js.gz"), "gzip bytes");
      web = createApp({ library, parsePdf: fakeParsePdf, renderCover: fakeRenderCover, llm: llm.llm, quickTranslate: async (text) => text, webRoot });
    });

    it("should send the build's compressed copy of an asset and let the browser keep it for good", async () => {
      const brotli = await web.request("/assets/index-abc123.js", { headers: { "accept-encoding": "gzip, deflate, br, zstd" } });
      expect(brotli.headers.get("content-encoding")).toBe("br");
      expect(brotli.headers.get("content-type")).toMatch(/javascript/);
      expect(brotli.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
      expect(await brotli.text()).toBe("brotli bytes");
      const gzip = await web.request("/assets/index-abc123.js", { headers: { "accept-encoding": "gzip" } });
      expect(gzip.headers.get("content-encoding")).toBe("gzip");
      expect(await gzip.text()).toBe("gzip bytes");
      const plain = await web.request("/assets/index-abc123.js");
      expect(plain.headers.get("content-encoding")).toBeNull();
      expect(await plain.text()).toBe("console.log('app')");
      expect((await web.request("/assets/missing-xyz.js")).status).toBe(404);
    });

    it("should have the browser check the app shell on every visit", async () => {
      for (const path of ["/", "/book/b1/c2"]) {
        const shell = await web.request(path);
        expect(shell.status).toBe(200);
        expect(shell.headers.get("cache-control")).toBe("no-cache");
        expect(await shell.text()).toContain("<title>DeepRead</title>");
      }
    });
  });
});

describe("checkClosing", () => {
  const single = "You can now explain why a ship floats.";
  const pair = "You can now explain why a ship floats. Next, the book asks what holds the sea up.";
  const accept = (text: string, hasNext = false) => checkClosing(text, { hasNext });

  it("should hand back the line cleaned: trimmed, on one line, and without one pair of wrapping quotes", () => {
    expect(accept(single)).toBe(single);
    expect(accept(pair, true)).toBe(pair);
    expect(accept(`  "${single}"\n`)).toBe(single);
    expect(accept(`“${single}”`)).toBe(single);
    expect(accept("Next time you cross a bridge,\nyour feet will notice the sway.")).toBe("Next time you cross a bridge, your feet will notice the sway.");
  });

  it("should reject praise and stock phrases, in any case and ending, but not words that only start alike", () => {
    const banned = [
      "well done", "great job", "great work", "good job", "nice work", "amazing", "awesome", "fantastic", "impressive",
      "incredible", "congratulations", "proud", "kudos", "keep it up", "keep going", "way to go", "you did it", "journey",
      "dive", "delve", "unlock", "superpower",
    ];
    for (const word of banned) {
      expect(accept(`You can now explain why it floats, which is ${word}.`), word).toBeNull();
      expect(accept(`YOU CAN NOW EXPLAIN WHY IT FLOATS, WHICH IS ${word.toUpperCase()}.`), word.toUpperCase()).toBeNull();
    }
    expect(accept("You can now explain why it floats, so unlocking the idea comes next.")).toBeNull();
    expect(accept("You can now tell a diverse crowd from a uniform one.")).not.toBeNull();
  });

  it("should reject exclamation marks, emoji, markdown, no 'you', no text, and more than 55 words", () => {
    const words = (count: number) => `${["You", ...Array<string>(count - 1).fill("slowly")].join(" ")}.`;
    const bad = [
      "You can now explain why it floats!",
      "You can now explain why it floats \u{1F389}.",
      "You can now explain **why** it floats.",
      "# You can now explain why it floats.",
      "You can now explain `floats`.",
      "- You can now explain why it floats.",
      "The ship floats because it pushes water aside.",
      "The young sailor floats the ship.",
      "",
      "   ",
      words(56),
    ];
    for (const text of bad) expect(accept(text), text).toBeNull();
    expect(accept(words(55))).toBe(words(55));
  });

  it("should allow one sentence without a next chapter and at most two with one", () => {
    const three = `${pair} Still open: where the shore ends.`;
    expect(accept(pair, true)).toBe(pair);
    expect(accept(three, true)).toBeNull();
    expect(accept(pair, false)).toBeNull();
    expect(accept(single, false)).toBe(single);
    // A question mark ends a sentence like a full stop does; the dots inside "e.g." do not.
    expect(accept("You can now explain why it floats? Next, the book asks what holds the sea up.")).toBeNull();
    expect(accept("You can now tell a fact from a guess, e.g. a count from a hunch.")).not.toBeNull();
  });
});
