import { beforeEach, describe, expect, it } from "vitest";
import type { SessionInfo } from "../../shared/types.ts";
import { fakeCaches } from "./fakeCaches.ts";
import { createBookStore, READER_HEADER, readerCacheName } from "./bookStore.ts";
import type { KeptNote } from "./bookStore.ts";

const signedIn = (id: string, expiresAt = "2099-01-01T00:00:00Z"): SessionInfo => ({
  mode: "profiles",
  session: { profile: { id } as never, admin: false, impersonatedBy: null, expiresAt },
});
const answer = (reader: string) => new Response(`"${reader}'s chapter"`, { headers: { [READER_HEADER]: reader } });
const CHAPTER = "/api/books/b1/chapters/c1";
const note: KeptNote = { state: "whole", text: "first", done: ["c1"] };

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

  it("should let go of the old chapters once the book's text has been read again", async () => {
    const detail = (textVersion?: string) => new Response(JSON.stringify({ id: "b1", progress: null, textVersion }), { headers: { [READER_HEADER]: "ana" } });
    await store.keep("/api/books/b1", detail(), true);
    expect(await store.read("ana", CHAPTER)).toBeDefined();
    await store.keep("/api/books/b1", detail("2"), true);
    expect(await store.read("ana", CHAPTER)).toBeUndefined();
    // The shelf can be the first to say so: the kept book goes whole, as its places are of the old text. That the reader
    // wants it here stays written down.
    await store.keep(CHAPTER, answer("ana"), true);
    await store.writeNote("ana", "b1", note);
    await store.freshenPlaces("ana", [{ id: "b1", progress: null, textVersion: "3" }] as never);
    expect(await store.read("ana", CHAPTER)).toBeUndefined();
    expect(await store.read("ana", "/api/books/b1")).toBeUndefined();
    expect(await store.note("ana", "b1")).toEqual(note);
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

  it("should drop a book that is no longer on the shelf, and that it was wanted here", async () => {
    await store.writeNote("ana", "b1", note);
    await store.keepOnly("ana", ["b2"]);
    expect(await store.read("ana", CHAPTER)).toBeUndefined();
    expect(await store.note("ana", "b1")).toBeNull();
  });

  it("should say whether an answer was kept", async () => {
    expect(await store.keep(CHAPTER, answer("ana"), true)).toBe(true);
    expect(await store.keep(CHAPTER, answer("ben"), false)).toBe(false);
    await store.wipe();
    expect(await store.keep(CHAPTER, answer("ana"), true)).toBe(false);
  });

  it("should bring a kept book's place up to the shelf's when that is newer, and never back", async () => {
    const at = (chapterId: string, updatedAt: string) => ({ chapterId, updatedAt });
    const place = async () => ((await (await store.read("ana", "/api/books/b1"))!.json()) as { progress: unknown }).progress;
    await store.keep("/api/books/b1", new Response(JSON.stringify({ id: "b1", progress: at("c3", "2026-01-02T00:00:00Z") }), { headers: { [READER_HEADER]: "ana" } }), true);

    await store.freshenPlaces("ana", [{ id: "b1", progress: at("c1", "2026-01-01T00:00:00Z") }, { id: "b2", progress: null }] as never);
    expect(await place()).toMatchObject({ chapterId: "c3" });
    await store.freshenPlaces("ana", [{ id: "b1", progress: at("c10", "2026-01-03T00:00:00Z") }] as never);
    expect(await place()).toMatchObject({ chapterId: "c10" });
  });
});
