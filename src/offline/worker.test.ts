import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { fakeCaches } from "./fakeCaches.ts";

const ORIGIN = "http://deepread";
const source = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");

/** public/sw.js as the browser runs it, with `windows` tabs open and `fetch` as its network. */
function worker(fetch: () => Promise<Response>, windows = 1) {
  const listeners = new Map<string, (event: unknown) => void>();
  const caches = fakeCaches();
  const self = {
    addEventListener: (type: string, listener: (event: unknown) => void) => void listeners.set(type, listener),
    clients: { claim: async () => {}, matchAll: async () => Array(windows).fill({}) },
    location: { origin: ORIGIN },
    skipWaiting: () => {},
  };
  new Function("self", "caches", "fetch", source)(self, caches.storage, fetch);
  const run = async (type: string, event: object = {}) => {
    const waiting: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    listeners.get(type)!({ ...event, waitUntil: (work: Promise<unknown>) => waiting.push(work), respondWith: (work: Promise<Response>) => (answer = work) });
    const response = await answer;
    await Promise.all(waiting);
    return response;
  };
  return { caches, run, get: (path: string, mode = "no-cors") => run("fetch", { request: { method: "GET", url: ORIGIN + path, mode } }) };
}

const COVER = "/api/books/b1/cover";
const keepCover = ({ all }: ReturnType<typeof fakeCaches>, expiresAt = "2099-01-01T00:00:00Z") => {
  all.set("deepread-books", new Map([["/offline/session", Response.json({ mode: "profiles", session: { profile: { id: "ana" }, expiresAt } })]]));
  all.set("deepread-books:ana", new Map([[COVER, new Response("kept")]]));
};

describe("the service worker", () => {
  let fetch: ReturnType<typeof vi.fn<() => Promise<Response>>>;
  beforeEach(() => void (fetch = vi.fn(async () => new Response("from the server"))));

  it.each([[1, ["deepread-books", "deepread-shell:dev"]], [2, ["deepread-books", "deepread-shell:1", "deepread-shell:2", "deepread-shell:dev"]]])(
    "should, with %i tab(s) open as an update is taken, keep the files %j", async (windows, left) => {
      const { caches, run } = worker(fetch, windows);
      for (const name of ["deepread-books", "deepread-shell:1", "deepread-shell:2", "deepread-shell:dev"]) caches.all.set(name, new Map());
      await run("activate");
      expect([...caches.all.keys()]).toEqual(left);
    });

  it("should give the page a file there is no room left to keep", async () => {
    const { caches, get } = worker(fetch);
    const { open } = caches.storage;
    caches.storage.open = async (name) => Object.assign(await open(name), { put: () => Promise.reject(new DOMException("full", "QuotaExceededError")) });
    expect(await (await get("/assets/bengali.woff2"))!.text()).toBe("from the server");
  });

  it("should show a kept picture when no DeepRead answers, and the server's answer otherwise", async () => {
    const { caches, get } = worker(fetch);
    keepCover(caches);
    expect(await (await get(COVER))!.text()).toBe("from the server");
    fetch.mockResolvedValue(new Response("no share", { status: 404 }));
    expect((await get(COVER))!.status).toBe(404);
    fetch.mockResolvedValue(new Response("tunnel down", { status: 530 }));
    expect(await (await get(COVER))!.text()).toBe("kept");
    fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await (await get(`${COVER}?v=1`))!.text()).toBe("kept");
    keepCover(caches, "2000-01-01T00:00:00Z");
    await expect(get(COVER)).rejects.toThrow("Failed to fetch");
  });

  it("should show a kept picture after 6 seconds without an answer, and wait for one that is not kept", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const { caches, get } = worker(fetch);
    keepCover(caches);
    let answer!: (response: Response) => void;
    fetch.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const [kept, other] = [get(COVER), get("/api/books/b2/cover")];
    await vi.advanceTimersByTimeAsync(6000);
    expect(await (await kept)!.text()).toBe("kept");
    answer(new Response("from the server"));
    expect(await (await other)!.text()).toBe("from the server");
  });

  it("should leave every other address of the server's alone", async () => {
    const { get } = worker(fetch);
    for (const path of ["/api/books", "/api/books/b1/chapters/c1", "/api/books/b1/pdf"]) expect(await get(path)).toBeUndefined();
    expect(await get("/api/unlock?key=k", "navigate")).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
});
