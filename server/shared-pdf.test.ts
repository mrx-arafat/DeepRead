// Functional test of who may take a book's PDF away: its owner can, while a profile it is shared with reads every word
// of it in DeepRead but never gets the owner's file. Real routes and disk storage in a temp dir, fake parser and model.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookDiagnostics } from "../shared/diagnostics.ts";
import type { AdminProfile, ApiError, BookSummary, Chapter, ParsedBook, PublicProfile } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import type { ParsePdf } from "./deps.ts";
import { createProfiles } from "./profiles.ts";
import type { Profiles } from "./profiles.ts";
import { sessionKey } from "./session-token.ts";
import { loadSessionSecret } from "./sessions.ts";
import { createLocalStore } from "./storage.ts";

const PASSKEY = "a long admin passkey for tests, ".repeat(3);
vi.mock("./source-page.ts", () => ({ renderSourcePageIsolated: async () => ({
  data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), type: "image/png", width: 600, height: 800,
  text: { width: 600, height: 800, runs: [{ text: "Printed words", x: 0.1, y: 0.2, width: 0.4, height: 0.03, fontSize: 0.03, angle: 0, dir: "ltr" }] },
}) }));

const book = (title: string): ParsedBook => ({
  title,
  author: null,
  pageCount: 1,
  warnings: [],
  chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [
    { id: "c1-b0", type: "paragraph", text: `${title} text.`, page: 1 },
    { id: "c1-b1", type: "image", text: "", page: 1, image: {
      src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      width: 1, height: 1, alt: "A book figure",
    } },
  ] }],
});
// The fake parser reads the uploaded file from disk, so these bytes stand in for a real PDF.
const pdfBytes = (title: string): string => `%PDF-1.4\n${JSON.stringify(book(title))}\n`;
const diagnostics: BookDiagnostics = { version: 1, pages: [{ page: 1, source: "native", coverage: 1, flags: [] }], blocks: {} };
const fakeParsePdf: ParsePdf = async (path) => {
  const parsed = JSON.parse((await readFile(path, "utf8")).split("\n")[1] ?? "") as ParsedBook;
  return { ...parsed, diagnostics };
};
const fakeParseEpub = async (path: string) => ({ ...JSON.parse((await readFile(path, "utf8")).split("\n")[1] ?? "") as ParsedBook, epubCover: null });
const fakeLlm: Ai = {
  streamText: () =>
    (async function* () {
      yield "An answer.";
    })(),
  model: () => "fake-model",
  status: async () => ({ active: null, providers: [] }),
  ensureStatus: async () => {},
  statusFor: async () => ({ active: null, providers: [] }),
  for: () => fakeLlm,
  answerer: () => null,
  translators: () => [],
  translator: () => null,
  choose: async () => ({ active: null, providers: [] }),
  close() {},
};

const cookieFrom = (response: Response): string => (response.headers.get("set-cookie") ?? "").split(";")[0] ?? "";

describe("the PDF of a shared book", () => {
  let dataDir: string;
  let app: Hono<AppEnv>;
  let profiles: Profiles;
  let admin: string;

  const call = (method: string, path: string, cookie = "", body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(cookie && { cookie }), ...(body === undefined || body instanceof FormData ? {} : { "content-type": "application/json" }) },
      body: body === undefined || body instanceof FormData ? body : JSON.stringify(body),
    });
  const json = async <T>(response: Response | Promise<Response>): Promise<T> => (await (await response).json()) as T;

  async function signIn(profileId: string, code: string): Promise<string> {
    const response = await call("POST", "/api/session", "", { profileId, code });
    expect(response.status).toBe(200);
    return cookieFrom(response);
  }
  async function addProfile(adminCookie: string, name: string, code: string): Promise<AdminProfile> {
    const response = await call("POST", "/api/admin/profiles", adminCookie, { name, code, preset: "cat-rose" });
    expect(response.status).toBe(201);
    return json<AdminProfile>(response);
  }
  async function upload(cookie: string, title: string, format: "pdf" | "epub" = "pdf"): Promise<string> {
    const form = new FormData();
    const bytes = format === "pdf" ? pdfBytes(title) : `PK\u0003\u0004\n${JSON.stringify(book(title))}\n`;
    form.set("file", new File([bytes], `${title}.${format}`, { type: format === "pdf" ? "application/pdf" : "application/epub+zip" }));
    const response = await call("POST", "/api/books", cookie, form);
    expect(response.status).toBe(201);
    return (await json<BookSummary>(response)).id;
  }
  /** Rafi's book, shared with Mina: the id it goes by on her shelf, and everyone's cookies. */
  async function sharedFromRafiToMina(title: string, format: "pdf" | "epub" = "pdf") {
    const adminCookie = await signIn(admin, PASSKEY);
    const rafi = await addProfile(adminCookie, "Rafi", "135790");
    const mina = await addProfile(adminCookie, "Mina", "246810");
    const rafiCookie = await signIn(rafi.id, "135790");
    const minaCookie = await signIn(mina.id, "246810");
    const bookId = await upload(rafiCookie, title, format);
    expect((await call("PUT", `/api/books/${bookId}/shares/${mina.id}`, rafiCookie)).status).toBe(204);
    const sharedId = (await json<BookSummary[]>(call("GET", "/api/books", minaCookie)))[0]!.id;
    return { adminCookie, rafi, mina, rafiCookie, minaCookie, bookId, sharedId };
  }

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-shared-pdf-"));
    profiles = createProfiles({ store: createLocalStore(dataDir), dataDir, limit: null, adminPasskey: PASSKEY, adminName: "Arafat" });
    app = createApp({
      accounts: { profiles, sessionKey: sessionKey(await loadSessionSecret(dataDir), PASSKEY) },
      parsePdf: fakeParsePdf,
      parseEpub: fakeParseEpub,
      renderCover: async () => null,
      llm: fakeLlm,
      quickTranslate: async (text) => text,
    });
    admin = (await json<PublicProfile[]>(call("GET", "/api/profiles")))[0]!.id;
  });

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true });
  });

  it("serves diagnostics only to the owner, including after a share is revoked", async () => {
    const { mina, rafiCookie, minaCookie, bookId, sharedId } = await sharedFromRafiToMina("Evidence");
    const own = await call("GET", `/api/books/${bookId}/diagnostics`, rafiCookie);
    expect(own.status).toBe(200);
    expect(own.headers.get("Cache-Control")).toContain("private");
    expect(await own.json()).toEqual(diagnostics);
    expect((await call("GET", `/api/books/${sharedId}/diagnostics`, minaCookie)).status).toBe(403);
    expect(await profiles.shelf(mina.id).diagnostics(sharedId)).toBeNull();
    expect((await call("GET", `/api/books/${bookId}/diagnostics`, minaCookie)).status).toBe(404);
    expect((await call("DELETE", `/api/books/${bookId}/shares/${mina.id}`, rafiCookie)).status).toBe(204);
    expect((await call("GET", `/api/books/${sharedId}/diagnostics`, minaCookie)).status).toBe(404);
  });

  it("should give the owner their PDF, and the reader it is shared with every word of it but not the file", async () => {
    const { mina, rafiCookie, minaCookie, bookId, sharedId } = await sharedFromRafiToMina("Kokoro");

    const own = await call("GET", `/api/books/${bookId}/pdf`, rafiCookie);
    expect(own.status).toBe(200);
    expect(await own.text()).toBe(pdfBytes("Kokoro"));

    const refused = await call("GET", `/api/books/${sharedId}/pdf`, minaCookie);
    expect(refused.status).toBe(403);
    expect(await json<ApiError>(refused)).toEqual({
      error: "shared_pdf_owner_only",
      message: "Rafi shared this book with you to read here. The PDF file itself stays with them.",
    });
    // Nor from the shelf itself, for any caller other than the route.
    expect(await profiles.shelf(mina.id).pdf(sharedId)).toBeNull();

    // The reading is the point of sharing, and stays.
    const chapter = await call("GET", `/api/books/${sharedId}/chapters/c1`, minaCookie);
    expect(chapter.status).toBe(200);
    expect((await json<Chapter>(chapter)).blocks[0]?.text).toBe("Kokoro text.");

    // Once the share stops, the book is not on her shelf at all.
    expect((await call("DELETE", `/api/books/${bookId}/shares/${mina.id}`, rafiCookie)).status).toBe(204);
    const gone = await call("GET", `/api/books/${sharedId}/pdf`, minaCookie);
    expect(gone.status).toBe(404);
    expect(await json<ApiError>(gone)).toMatchObject({ error: "book_not_found" });
  });

  it("lets only the owner download an EPUB and hides an ended share", async () => {
    const { rafiCookie, minaCookie, mina, bookId, sharedId } = await sharedFromRafiToMina("Kokoro");
    const own = await call("GET", `/api/books/${bookId}/export.epub`, rafiCookie);
    expect(own.status).toBe(200);
    expect(own.headers.get("Content-Type")).toBe("application/epub+zip");
    expect(Buffer.from(await own.arrayBuffer()).readUInt32LE(0)).toBe(0x04034b50);
    const refused = await call("GET", `/api/books/${sharedId}/export.epub`, minaCookie);
    expect(refused.status).toBe(403);
    expect(await json<ApiError>(refused)).toEqual({
      error: "shared_epub_owner_only",
      message: "Rafi shared this book with you to read here. The EPUB download stays with them.",
    });
    expect((await call("GET", `/api/books/${bookId}/export.epub`, minaCookie)).status).toBe(404);
    expect((await call("DELETE", `/api/books/${bookId}/shares/${mina.id}`, rafiCookie)).status).toBe(204);
    expect((await call("GET", `/api/books/${sharedId}/export.epub`, minaCookie)).status).toBe(404);
  });

  it("should let a shared EPUB be read while every PDF and original-page route stays absent", async () => {
    const { rafiCookie, minaCookie, bookId, sharedId } = await sharedFromRafiToMina("EPUB Shared", "epub");
    expect(await json(call("GET", `/api/books/${sharedId}`, minaCookie))).toMatchObject({ sourceFormat: "epub" });
    expect((await call("GET", `/api/books/${sharedId}/chapters/c1`, minaCookie)).status).toBe(200);
    for (const [id, cookie] of [[bookId, rafiCookie], [sharedId, minaCookie]]) {
      expect((await call("GET", `/api/books/${id}/pdf`, cookie)).status).toBe(404);
      expect((await call("GET", `/api/books/${id}/pages/1`, cookie)).status).toBe(404);
      expect((await call("GET", `/api/books/${id}/pages/1/text`, cookie)).status).toBe(404);
    }
  });

  it("should show the admin reading as someone just what that someone gets, and the owner's PDF when reading as the owner", async () => {
    const { adminCookie, rafi, mina, bookId, sharedId } = await sharedFromRafiToMina("Kokoro");

    const asMina = cookieFrom(await call("POST", `/api/admin/impersonate/${mina.id}`, adminCookie));
    expect((await call("GET", `/api/books/${sharedId}/chapters/c1`, asMina)).status).toBe(200);
    const refused = await call("GET", `/api/books/${sharedId}/pdf`, asMina);
    expect(refused.status).toBe(403);
    expect(await json<ApiError>(refused)).toMatchObject({ error: "shared_pdf_owner_only" });

    const asRafi = cookieFrom(await call("POST", `/api/admin/impersonate/${rafi.id}`, adminCookie));
    const own = await call("GET", `/api/books/${bookId}/pdf`, asRafi);
    expect(own.status).toBe(200);
    expect(await own.text()).toBe(pdfBytes("Kokoro"));
  });

  it("serves stored figures to the owner and shared reader, and revokes access when sharing ends", async () => {
    const { mina, rafiCookie, minaCookie, bookId, sharedId } = await sharedFromRafiToMina("Illustrated");
    const chapter = await json<Chapter>(call("GET", `/api/books/${sharedId}/chapters/c1`, minaCookie));
    const src = chapter.blocks[1]!.image!.src;
    expect(src).toMatch(/^figures\/[0-9a-f]{64}\.png$/);
    for (const [id, cookie] of [[bookId, rafiCookie], [sharedId, minaCookie]]) {
      const response = await call("GET", `/api/books/${id}/${src}`, cookie);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/png");
      expect(response.headers.get("cache-control")).toBe("private, no-cache");
      expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(8);
    }
    expect((await call("GET", `/api/books/${bookId}/${src}`, minaCookie)).status).toBe(404);
    expect((await call("GET", `/api/books/${sharedId}/figures/source.pdf`, minaCookie)).status).toBe(404);
    const original = await call("GET", `/api/books/${sharedId}/pages/1`, minaCookie);
    expect(original.status).toBe(200);
    expect(original.headers.get("content-type")).toBe("image/png");
    const selectable = await call("GET", `/api/books/${sharedId}/pages/1/text`, minaCookie);
    expect(selectable.status).toBe(200);
    expect(selectable.headers.get("cache-control")).toBe("private, no-cache");
    expect(await selectable.json()).toMatchObject({ runs: [{ text: "Printed words" }] });
    expect((await call("GET", `/api/books/${bookId}/pages/1/text`, minaCookie)).status).toBe(404);
    expect((await call("GET", `/api/books/${sharedId}/pages/0/text`, minaCookie)).status).toBe(400);
    expect((await call("GET", `/api/books/${bookId}/pages/1`, minaCookie)).status).toBe(404);
    expect((await call("GET", `/api/books/${sharedId}/pages/2`, minaCookie)).status).toBe(404);
    expect((await call("GET", `/api/books/${sharedId}/pages/0`, minaCookie)).status).toBe(400);
    expect((await call("DELETE", `/api/books/${bookId}/shares/${mina.id}`, rafiCookie)).status).toBe(204);
    expect((await call("GET", `/api/books/${sharedId}/${src}`, minaCookie)).status).toBe(404);
    expect((await call("GET", `/api/books/${sharedId}/pages/1`, minaCookie)).status).toBe(404);
    expect((await call("GET", `/api/books/${sharedId}/pages/1/text`, minaCookie)).status).toBe(404);
  });
});
