import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api.ts";
import { fakeCaches } from "./fakeCaches.ts";
import { bookStore, isStoredCopy, READER_HEADER } from "./bookStore.ts";
import { lateAnswer } from "./weakLine.ts";

const session = (id: string) => ({ profile: { id }, admin: false, impersonatedBy: null, expiresAt: "2099-01-01T00:00:00Z" });
const signedIn = (id: string | null) => ({ mode: "profiles", session: id && session(id) });
const json = (body: unknown, reader?: string, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: reader ? { [READER_HEADER]: reader } : {} });
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Who the browser's cookie names, and the answers held back until the test lets them go. */
let cookie: string | null;
let calls: string[];
let respond: (call: string) => Promise<Response> | Response;
let caches: ReturnType<typeof fakeCaches>;

beforeEach(async () => {
  cookie = "ana";
  calls = [];
  respond = (call) => {
    if (call === "GET /api/session") return json(signedIn(cookie));
    if (call === "GET /api/books") return json([{ id: "b1", progress: null }], cookie!);
    return json({ id: "b1", hasCover: false, progress: null, blocks: [] }, cookie!);
  };
  caches = fakeCaches();
  vi.stubGlobal("caches", caches.storage);
  const local = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => local.get(key) ?? null, setItem: (key: string, value: string) => void local.set(key, value) });
  vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${path}`;
    calls.push(call);
    return Promise.resolve().then(() => respond(call));
  });
  await api.session();
  await api.getChapter("b1", "c1");
  await settle();
  calls = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const kept = () => bookStore.read("ana", "/api/books/b1/chapters/c1");

describe("who is reading, and the books kept for them", () => {
  it.each(["this tab", "another tab"])("should not bring a reader back from a session answer that comes after a sign-out in %s", async (where) => {
    expect(await kept()).toBeDefined();
    const usual = respond;
    let late: (answer: Response) => void = () => {};
    let first = true;
    respond = (call) => {
      if (call === "GET /api/session" && first) {
        first = false;
        return new Promise((resolve) => (late = resolve));
      }
      if (call.startsWith("DELETE")) {
        cookie = null;
        return new Response(null, { status: 204 });
      }
      return usual(call);
    };
    const asked = api.session();
    await settle();
    if (where === "this tab") await api.signOut();
    else {
      cookie = null;
      localStorage.setItem("deepread.sessionTurn", "another tab's");
      await bookStore.wipe();
    }
    late(json(signedIn("ana")));

    expect(await asked).toEqual(signedIn(null));
    expect(await bookStore.session()).toBeNull();
    expect([...caches.all.keys()]).toEqual([]);
  });

  it("should not store, nor drop the next reader's books for, an answer asked for by the last one", async () => {
    let late: (answer: Response) => void = () => {};
    const usual = respond;
    respond = (call) => {
      if (call.endsWith("/chapters/c2")) return new Promise((resolve) => (late = resolve));
      if (call.startsWith("POST")) return json(session((cookie = "ben")));
      return usual(call);
    };
    const asked = api.getChapter("b1", "c2");
    await settle();
    await api.signIn("ben", "1234");
    late(json({ blocks: [] }, "ana"));
    await asked;
    await settle();
    expect(await bookStore.owner()).toBe("ben");
  });

  it("should keep books for the same reader again after a wrong code", async () => {
    const usual = respond;
    respond = (call) => (call.startsWith("POST") ? json({ error: "wrong_code", message: "That code is not right." }, undefined, 401) : usual(call));
    await expect(api.signIn("ben", "0000")).rejects.toMatchObject({ code: "wrong_code" });
    await settle();
    expect(await kept()).toBeUndefined();
    await api.getChapter("b1", "c1");
    await settle();
    expect(await kept()).toBeDefined();
  });

  it("should ask for nothing more when an answer could not be kept", async () => {
    await bookStore.wipe();
    await api.getBook("b1");
    await settle();
    expect(calls).toEqual(["GET /api/books/b1"]);
  });
});

describe("the copy kept on this device", () => {
  it.each([
    ["Cloudflare finds no server", () => new Response("<html>1033</html>", { status: 530 })],
    ["the answer is cut off", () => new Response('{"blocks":[', { headers: { [READER_HEADER]: "ana" } })],
  ])("should answer when %s, marked as a copy", async (_, answer) => {
    respond = answer;
    const chapter = await api.getChapter("b1", "c1");
    expect(chapter).toMatchObject({ blocks: [] });
    expect(isStoredCopy(chapter)).toBe(true);
  });

  it("should say that no word was kept yet, but never that the shelf is empty", async () => {
    respond = () => json([], "ana");
    await api.getWords("ana");
    await api.listBooks();
    await settle();
    respond = () => Promise.reject(new TypeError("Failed to fetch"));
    const words = await api.getWords("ana");
    expect([words, isStoredCopy(words)]).toEqual([[], true]);
    await expect(api.listBooks()).rejects.toThrow("not answering");
  });

  it("should keep the shelf's covers as it loads: each once, again when it is replaced, and so many at most", async () => {
    const book = (id: string, hasCover = true, coverAt?: string) => ({ id, hasCover, coverAt, progress: null });
    const shelf = [book("b1", true, "1"), ...Array.from({ length: 250 }, (_, at) => book(`s${at}`, at > 0))];
    respond = (call) => (call === "GET /api/books" ? json(shelf, cookie!) : new Response("picture", { headers: { [READER_HEADER]: cookie! } }));
    const load = async () => {
      calls = [];
      await api.listBooks();
      await vi.waitFor(() => expect(calls.at(-1)).toBe(last));
      await settle();
      return calls.filter((call) => call.endsWith("/cover")).length;
    };
    let last = "GET /api/books/s199/cover";
    expect(await load()).toBe(200);
    // The book without a cover of its own is not asked about.
    expect(calls).not.toContain("GET /api/books/s0/cover");
    shelf[0]!.coverAt = "2";
    last = "GET /api/books/b1/cover";
    expect(await load()).toBe(1);

    // DeepRead went away after it sent the shelf, so the service worker answers with the copy kept here: it is not the new
    // picture, and the next shelf asks again.
    const online = respond;
    shelf[0]!.coverAt = "3";
    const copy = await bookStore.read("ana", "/api/books/b1/cover");
    respond = (call) => (call.endsWith("/cover") ? copy!.clone() : online(call));
    expect(await load()).toBe(1);
    respond = online;
    expect(await load()).toBe(1);
    expect((await Promise.all([api.listBooks(), settle()])) && calls.at(-1)).toBe("GET /api/books");
  });

  it("should take a replaced cover the next time the book is opened", async () => {
    const usual = respond;
    let cover = "old";
    respond = (call) => {
      if (call.endsWith("/cover")) return new Response(cover, { headers: { [READER_HEADER]: "ana" } });
      return call === "GET /api/books/b1" ? json({ id: "b1", hasCover: true, progress: null }, "ana") : usual(call);
    };
    for (cover of ["old", "new"]) {
      await api.getBook("b1");
      await settle();
      expect(await (await bookStore.read("ana", "/api/books/b1/cover"))!.text()).toBe(cover);
    }
  });
});

describe("a line so weak that nothing fails and nothing comes", () => {
  /** Every request waits until the test answers it. */
  const hold = () => {
    const usual = respond;
    const waiting: (() => void)[] = [];
    respond = (call) => new Promise((resolve) => waiting.push(() => resolve(usual(call))));
    return { answer: () => waiting.splice(0).forEach((go) => go()) };
  };
  const after = async (ms: number, asked: Promise<object>) => {
    let given: object | null = null;
    void asked.then((value) => (given = value));
    await vi.advanceTimersByTimeAsync(ms);
    return given as object | null;
  };

  it("should show what is kept here after 6 seconds, then after one, and still use and store the answer that comes", async () => {
    await api.listBooks();
    await settle();
    vi.useFakeTimers();
    const line = hold();
    const asked = api.getChapter("b1", "c1");
    expect(await after(5900, asked)).toBeNull();
    const copy = (await after(200, asked))!;
    expect(isStoredCopy(copy)).toBe(true);
    const shelf = await after(1000, api.listBooks());
    expect(shelf).toHaveLength(1);
    // Not kept here: there is nothing to show, and it waits as ever.
    const other = api.getChapter("b1", "c2");
    expect(await after(60_000, other)).toBeNull();

    const usual = { id: "c1", blocks: [{ text: "newer" }] };
    respond = () => json(usual, "ana");
    const late = lateAnswer(copy)!;
    line.answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(isStoredCopy(await late)).toBe(false);
    expect(await other).toMatchObject({ id: "b1" });
    expect(calls.filter((call) => call.endsWith("/chapters/c1"))).toHaveLength(1);
    expect(await bookStore.read("ana", "/api/books/b1/chapters/c2")).toBeDefined();
  });

  it("should not take a translation DeepRead is long in making for a weak line", async () => {
    await api.chapterTranslation("b1", "c1", "bn");
    await settle();
    vi.useFakeTimers();
    hold();
    expect(isStoredCopy((await after(6000, api.chapterTranslation("b1", "c1", "bn")))!)).toBe(true);
    expect(await after(5900, api.getChapter("b1", "c1"))).toBeNull();
  });

  it.each([["nobody", null], ["someone else", "ben"]])("should delete nothing when the late answer to who is signed in is %s", async (_, who) => {
    vi.useFakeTimers();
    const line = hold();
    const started = (await after(6000, api.startSession()))!;
    expect(started).toEqual(signedIn("ana"));
    cookie = who;
    line.answer();
    expect(await lateAnswer(started)).toEqual(signedIn(who));
    expect(await kept()).toBeDefined();
    expect(await bookStore.session()).toEqual(signedIn("ana"));
  });
});
