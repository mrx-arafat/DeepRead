import { beforeEach, describe, expect, it } from "vitest";
import type { SessionInfo } from "../../shared/types.ts";
import { createBookStore, READER_HEADER, readerCacheName } from "./bookStore.ts";

/** Cache Storage as far as the store uses it. */
function fakeCaches() {
  const all = new Map<string, Map<string, Response>>();
  const storage = {
    open: async (name: string) => {
      const entries = all.get(name) ?? new Map<string, Response>();
      all.set(name, entries);
      return {
        match: async (path: string) => entries.get(path)?.clone(),
        put: async (path: string, response: Response) => void entries.set(path, response),
        keys: async () => [...entries.keys()].map((path) => ({ url: `http://deepread${path}`, path })),
        delete: async (request: { path: string }) => entries.delete(request.path),
      };
    },
    match: async (path: string, { cacheName }: { cacheName: string }) => all.get(cacheName)?.get(path)?.clone(),
    keys: async () => [...all.keys()],
    delete: async (name: string) => all.delete(name),
  };
  return { all, storage: storage as unknown as CacheStorage };
}

const signedIn = (id: string, expiresAt = "2099-01-01T00:00:00Z"): SessionInfo => ({
  mode: "profiles",
  session: { profile: { id } as never, admin: false, impersonatedBy: null, expiresAt },
});
const answer = (reader: string) => new Response(`"${reader}'s chapter"`, { headers: { [READER_HEADER]: reader } });
const CHAPTER = "/api/books/b1/chapters/c1";

let caches: ReturnType<typeof fakeCaches>;
let store: ReturnType<typeof createBookStore>;

beforeEach(async () => {
  caches = fakeCaches();
  store = createBookStore(() => caches.storage);
  await store.remember(signedIn("ana"));
  await store.keep(CHAPTER, answer("ana"), true);
  caches.all.set("deepread-shell:1", new Map());
});

const kept = () => [...caches.all.keys()].filter((name) => name !== "deepread-shell:1");

describe("books kept for offline reading", () => {
  it("should file a book under the reader's own name, and give it to no one else", async () => {
    expect(caches.all.get(readerCacheName("ana"))?.has(CHAPTER)).toBe(true);
    expect(await store.read("ana", CHAPTER)).toBeDefined();
    expect(await store.read("ben", CHAPTER)).toBeUndefined();
  });

  it("should delete every reader's books on sign-out, and keep the app itself", async () => {
    await store.wipe();
    expect(kept()).toEqual([]);
    expect(caches.all.has("deepread-shell:1")).toBe(true);
    expect(await store.read("ana", CHAPTER)).toBeUndefined();
    // An answer that was on its way does not bring them back.
    await store.keep(CHAPTER, answer("ana"), true);
    expect(kept()).toEqual([]);
  });

  it.each([
    ["someone else signs in", signedIn("ben")],
    ["nobody is signed in", { mode: "profiles", session: null } satisfies SessionInfo],
  ])("should delete them when %s", async (_, info) => {
    await store.remember(info);
    expect(caches.all.has(readerCacheName("ana"))).toBe(false);
  });

  it("should never file another reader's answer as this one's: an authoritative one clears the device", async () => {
    await store.keep("/api/books/b2/cover", answer("ben"), false);
    expect(await store.read("ana", "/api/books/b2/cover")).toBeUndefined();
    expect(await store.read("ana", CHAPTER)).toBeDefined();
    await store.keep("/api/books/b2", answer("ben"), true);
    expect(kept()).toEqual([]);
  });

  it("should not start offline as a reader whose sign-in has run out", async () => {
    expect(await store.session()).toEqual(signedIn("ana"));
    await store.remember(signedIn("ana", "2000-01-01T00:00:00Z"));
    expect(await store.session()).toBeNull();
    expect(kept()).toEqual([]);
  });

  it("should drop a book that is no longer on the shelf", async () => {
    await store.keepOnly("ana", ["b2"]);
    expect(await store.read("ana", CHAPTER)).toBeUndefined();
  });
});
