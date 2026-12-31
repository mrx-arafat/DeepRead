import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookDetail, BookSummary } from "../../shared/types.ts";
import { api } from "../api.ts";
import { setReader } from "../library/shelfCache.ts";
import { bookStore, READER_HEADER } from "./bookStore.ts";
import { fakeCaches } from "./fakeCaches.ts";
import { createKeeper } from "./keepBooks.ts";

const signedIn = (id: string | null) => ({ mode: "profiles", session: id && { profile: { id }, admin: false, impersonatedBy: null, expiresAt: "2099-01-01T00:00:00Z" } });
const CHAPTERS = ["c1", "c2", "c3"];

/** The server: who its cookie names, the book as it is there now, and what was asked of it. */
let cookie: string | null;
let book: BookDetail;
let text: string;
let calls: string[];
/** Runs before an answer; may be slow, or throw as a lost connection does. */
let before: (path: string) => unknown;
let caches: ReturnType<typeof fakeCaches>;
/** This device has no room for another chapter. */
let full: boolean;
let open: number;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { [READER_HEADER]: cookie!, "content-type": "application/json" } });

async function answer(path: string, init?: RequestInit): Promise<Response> {
  await before(path);
  init?.signal?.throwIfAborted();
  if (path === "/api/session") return json(signedIn(cookie));
  if (init?.method === "DELETE") return new Response(null, { status: ((cookie = null), 204) });
  const meant = (init?.headers as Record<string, string> | undefined)?.[READER_HEADER];
  if (path !== "/api/books/b1/cover" && meant !== undefined && meant !== cookie) return json({ error: "reader_changed", message: "Someone else is signed in now." }, 409);
  if (path === "/api/books/b1") return json(book);
  const [, chapter, translation] = /\/chapters\/(c\d)(\/translation\/kept\?lang=bn)?$/.exec(path) ?? [];
  if (translation) return chapter === "c2" ? json({ lang: "bn", blocks: { x: text }, engine: "ai" }) : new Response(null, { status: 204 });
  if (chapter) return json({ id: chapter, blocks: [{ text }, ...(chapter === "c2" ? [{ text: "", image: { src: "figures/f1" } }] : [])] });
  return new Response("picture", { headers: { [READER_HEADER]: cookie!, "content-type": "image/png" } });
}

beforeEach(async () => {
  cookie = "ana";
  text = "old";
  calls = [];
  before = () => {};
  open = 0;
  book = { id: "b1", title: "Walden", addedAt: "2026-01-01", chapterCount: 3, hasCover: true, progress: { chapterId: "c2" }, chapters: CHAPTERS.map((id) => ({ id })) } as BookDetail;
  caches = fakeCaches();
  full = false;
  const { open: openCache } = caches.storage;
  caches.storage.open = async (name) => {
    const cache = await openCache(name);
    const put = cache.put;
    cache.put = (path, response) => (full && String(path).includes("/chapters/") ? Promise.reject(new DOMException("No room", "QuotaExceededError")) : put(path, response));
    return cache;
  };
  vi.stubGlobal("caches", caches.storage);
  const local = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => void local.set(key, value) });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    calls.push(path);
    expect((open += 1)).toBe(1);
    try {
      return await answer(path, init);
    } finally {
      open -= 1;
    }
  });
  setReader("ana");
  await api.session();
  calls = [];
});
afterEach(() => vi.unstubAllGlobals());

/** The library as it opens: a new page of the app, so nothing is known but what is on the device. */
function page(retry = new Promise<void>(() => {})) {
  const keeper = createKeeper({ able: () => true, nextTry: (signal) => Promise.race([retry, new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()))]) });
  const look = () => keeper.look("ana", [book as BookSummary], "bn");
  const shown = () => keeper.read("ana")?.books.get("b1");
  const until = (state: string) => vi.waitFor(() => expect(shown()?.state).toBe(state));
  return { keeper, look, shown, until, keep: () => keeper.keep("ana", book as BookSummary) };
}
const chapterText = async (id: string, reader = "ana") => (await bookStore.read(reader, `/api/books/b1/chapters/${id}`))?.text();
const chaptersAsked = () => calls.flatMap((path) => /\/chapters\/(c\d)$/.exec(path)?.[1] ?? []);
const offline = () => {
  throw new TypeError("Failed to fetch");
};

describe("a book kept whole on this device", () => {
  it("should bring everything of it for its reader alone, one request at a time, from the chapter they are in", async () => {
    const { look, keep, until, shown, keeper } = page();
    await look();
    expect(shown()).toMatchObject({ state: "none", have: 0, of: 3 });
    await keep();
    await until("whole");
    expect(shown()).toMatchObject({ have: 3, of: 3 });
    expect(chaptersAsked()).toEqual(["c2", "c3", "c1"]);

    before = offline;
    expect(await api.getBook("b1")).toMatchObject({ title: "Walden" });
    for (const id of CHAPTERS) expect(await api.getChapter("b1", id)).toMatchObject({ id });
    expect(await api.chapterTranslation("b1", "c2", "bn")).toMatchObject({ blocks: { x: "old" } });
    for (const picture of ["figures/f1", "cover"]) expect(await bookStore.read("ana", `/api/books/b1/${picture}`)).toBeDefined();
    expect(keeper.read("ben")).toBeNull();
    expect(await chapterText("c2", "ben")).toBeUndefined();
  });

  it("should leave nothing behind when the reader signs out while it is on its way, and ask for nothing more", async () => {
    const { look, keep } = page();
    await look();
    let signOut: Promise<void> | undefined;
    before = (path) => {
      if (path.endsWith("/chapters/c3")) signOut ??= bookStore.wipe();
      return signOut;
    };
    await keep();
    await vi.waitFor(() => expect(chaptersAsked()).toContain("c3"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect([...caches.all.keys()]).toEqual([]);
    expect(chaptersAsked()).toEqual(["c2", "c3"]);
  });

  it("should store nothing of another reader's who was signed in meanwhile", async () => {
    const { look, keep } = page();
    await look();
    before = (path) => {
      if (path.endsWith("/chapters/c3")) cookie = "ben";
    };
    await keep();
    await vi.waitFor(() => expect(chaptersAsked()).toContain("c3"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(caches.all.has("deepread-books:ben")).toBe(false);
    expect(await chapterText("c3")).toBeUndefined();
  });

  it.each([
    ["a text check, chapter by chapter", () => (book = { ...book, review: { state: "done", done: 1, total: 1 } }), "old"],
    ["Fix broken text, letting go of the old text first", () => (book = { ...book, textVersion: "2" }), undefined],
  ])("should bring it again after %s", async (_, change, meanwhile) => {
    const first = page();
    await first.look();
    await first.keep();
    await first.until("whole");
    // Nothing changed: the library opens and asks for nothing.
    calls = [];
    const same = page();
    await same.look();
    expect([same.shown()?.state, calls]).toEqual(["whole", []]);

    text = "new";
    change();
    const next = page();
    let during: string | undefined | null = null;
    before = async (path) => {
      if (path.endsWith("/chapters/c2")) during = await chapterText("c1");
    };
    await next.look();
    await next.until("whole");
    expect(during === undefined ? undefined : JSON.parse(during!).blocks[0].text).toBe(meanwhile);
    for (const id of CHAPTERS) expect(await chapterText(id)).toContain("new");
    expect(await (await bookStore.read("ana", "/api/books/b1/chapters/c2/translation?lang=bn"))!.text()).toContain("new");
  });

  it("should go on where it was after the page was closed, or when the connection is back", async () => {
    const closed = page();
    await closed.look();
    before = (path) => (path.endsWith("/chapters/c3") ? offline() : undefined);
    await closed.keep();
    await closed.until("waiting");
    expect(closed.shown()).toMatchObject({ have: 1, of: 3 });
    expect(await chapterText("c2")).toBeDefined();

    let back!: () => void;
    const opened = page(new Promise((resolve) => (back = resolve)));
    calls = [];
    await opened.look();
    await opened.until("waiting");
    before = () => {};
    back();
    await opened.until("whole");
    expect(chaptersAsked()).toEqual(["c3", "c3", "c1"]);
  });

  it.each([
    ["the reader stopped it", false],
    ["there was no more room", true],
  ])("should keep what came when %s, and go on only when asked", async (_, noRoom) => {
    const { keeper, look, keep, until, shown } = page();
    await look();
    before = (path) => {
      if (!path.endsWith("/chapters/c3")) return;
      if (noRoom) full = true;
      else void keeper.stop("ana", "b1");
    };
    await keep();
    await until("stopped");
    expect(shown()).toMatchObject({ have: 1, of: 3 });
    expect(keeper.read("ana")?.noRoom).toBe(noRoom ? "b1" : null);

    before = () => {};
    full = false;
    calls = [];
    const later = page();
    await later.look();
    expect([later.shown()?.state, calls]).toEqual(["stopped", []]);
    await later.keep();
    await later.until("whole");
    expect(chaptersAsked()).toEqual(["c3", "c1"]);

    await later.keeper.remove("ana", "b1");
    expect(later.shown()).toMatchObject({ state: "none", have: 0 });
    expect(await chapterText("c2")).toBeUndefined();
    expect(await bookStore.note("ana", "b1")).toBeNull();
  });
});
