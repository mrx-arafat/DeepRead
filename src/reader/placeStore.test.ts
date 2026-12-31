import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { api, ofAnotherReader } from "../api.ts";
import { setReader } from "../library/shelfCache.ts";
import { flushPlaces, forgetPlace, onLeftPlace, opensElsewhere, resetPlaces, resumeAt, retryPlace, savePlace, sawPlace, settleLeft, worthTelling } from "./placeStore.ts";

vi.mock("../api.ts", () => ({ api: { saveProgress: vi.fn() }, ofAnotherReader: vi.fn(() => false) }));

const A = { chapterId: "c1", blockId: "c1-b4", offset: 120 };
const B = { chapterId: "c2", blockId: "c2-b9", offset: 0 };
const KEY = "deepread.place::book";
const save = vi.mocked(api.saveProgress);
const progress = (place: typeof A, updatedAt: string) => ({ ...place, updatedAt });

describe("placeStore", () => {
  let store: Map<string, string>;
  const kept = () => (store.has(KEY) ? JSON.parse(store.get(KEY)!) : null);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-27T12:00:00Z"));
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
      removeItem: (key: string) => void store.delete(key),
    });
    save.mockReset();
    save.mockResolvedValue({} as never);
  });
  afterEach(() => {
    resetPlaces();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("opens the book anew at what the server says late, unless this device has the newer place or the address names another chapter", () => {
    const shown = { id: "book", progress: progress(A, "2026-11-20T00:00:00Z") };
    const newer = { id: "book", progress: progress(B, "2026-11-26T00:00:00Z") };
    expect(opensElsewhere(shown, { ...shown }, null)).toBe(false);
    expect(opensElsewhere(shown, newer, null)).toBe(true);
    expect(opensElsewhere(shown, newer, "c1")).toBe(false);
    expect(opensElsewhere(shown, { ...shown, textVersion: "2" }, "c1")).toBe(true);
    save.mockRejectedValue(new Error("offline"));
    savePlace("book", A);
    expect(opensElsewhere(shown, newer, null)).toBe(false);
  });

  it("does not open or send a place kept in an older text of the book", async () => {
    save.mockRejectedValue(new Error("offline"));
    savePlace("book", A);
    const server = progress(B, "2026-11-01T00:00:00Z");
    expect(resumeAt("book", server)?.place).toEqual(A);
    expect(resumeAt("book", server, "2")).toEqual({ place: B, fromDevice: false, unsynced: false });
    savePlace("book", B, false, "2");
    await vi.runOnlyPendingTimersAsync();
    expect(save).toHaveBeenLastCalledWith("book", "c2", "c2-b9", 0, "2");
    expect(resumeAt("book", null, "2")?.place).toEqual(B);
  });

  it("lets go of a place the server refuses because the text has changed", async () => {
    save.mockRejectedValue(Object.assign(new Error("changed"), { code: "text_changed" }));
    savePlace("book", A);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(kept()).toBeNull();
  });

  it("keeps the place on the device before the server has it, and says so until it does", async () => {
    let answer!: () => void;
    save.mockReturnValueOnce(new Promise((resolve) => { answer = () => resolve({} as never); }));
    savePlace("book", A);
    expect(kept()).toMatchObject({ ...A, synced: false });
    expect(resumeAt("book", null)).toEqual({ place: A, fromDevice: true, unsynced: true });
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(kept()).toMatchObject({ ...A, synced: true });
    // The server has it: it is not sent again.
    savePlace("book", A);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("sends a place again after a failure instead of dropping it: when the page is back, and on its own with a growing wait", async () => {
    save.mockRejectedValue(new Error("offline"));
    savePlace("book", A);
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    expect(kept()).toMatchObject({ ...A, synced: false });
    // The same place again (the page came back): sent, not skipped as already tried.
    retryPlace("book");
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    // Left alone, it goes again by itself, waiting longer each time: 4 s, then 8 s, then 16 s.
    await vi.advanceTimersByTimeAsync(3_999);
    expect(save).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(7_999);
    expect(save).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(16_000);
    expect(save).toHaveBeenCalledTimes(5);
    // The network is back: the next try gets through, and then nothing is left to send.
    save.mockResolvedValue({} as never);
    await vi.advanceTimersByTimeAsync(32_000);
    expect(save).toHaveBeenCalledTimes(6);
    expect(save).toHaveBeenLastCalledWith("book", "c1", "c1-b4", 120);
    expect(kept()).toMatchObject({ ...A, synced: true });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(save).toHaveBeenCalledTimes(6);
  });

  it("holds a place for its reader while someone else is signed in, and sends it once they are back", async () => {
    const theirs = (reader: string) => JSON.parse(store.get(`deepread.place:${reader}:book`) ?? "null");
    const list = (place: typeof A, updatedAt: string) => [{ id: "book", progress: progress(place, updatedAt) }];
    onTestFinished(() => setReader(""));
    setReader("ann");
    save.mockRejectedValue(Object.assign(new Error("someone else"), { code: "reader_changed" }));
    savePlace("book", A);
    // Ten minutes with Ben signed in in another tab: 4, 8, 16, 32 s apart, then once a minute.
    await vi.advanceTimersByTimeAsync(600_000);
    expect(save.mock.calls.length).toBeLessThan(16);
    expect(theirs("ann")).toMatchObject({ ...A, synced: false });

    // This page still takes Ann for its reader, and is given Ben's shelf, where he read on in the same book just now.
    vi.mocked(ofAnotherReader).mockReturnValueOnce(true);
    flushPlaces(list(B, "2026-11-27T12:10:00Z"));
    expect(theirs("ann")).toMatchObject({ ...A, synced: false });

    // Ben stops on the very same line while Ann's place is still on its way: only his own answer says it is saved.
    let answer!: () => void;
    save.mockReset();
    save.mockReturnValueOnce(new Promise((resolve) => { answer = () => resolve({} as never); }));
    save.mockRejectedValue(new Error("offline"));
    retryPlace("book");
    setReader("ben");
    savePlace("book", A);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect([theirs("ann").synced, theirs("ben").synced]).toEqual([true, false]);
  });

  it("sends one request per book at a time, so an older place cannot land after a newer one", async () => {
    let answer!: () => void;
    save.mockReturnValueOnce(new Promise((resolve) => { answer = () => resolve({} as never); }));
    savePlace("book", A);
    savePlace("book", B);
    expect(save).toHaveBeenCalledTimes(1);
    expect(kept()).toMatchObject({ ...B, synced: false });
    answer();
    await vi.advanceTimersByTimeAsync(0);
    // The older place was acknowledged, the newer one went after it, in that order.
    expect(save.mock.calls.map((call) => call[1])).toEqual(["c1", "c2"]);
    expect(kept()).toMatchObject({ ...B, synced: true });
  });

  it("does not let a request that never answers hold the book's saves for good", async () => {
    save.mockReturnValueOnce(new Promise(() => {}));
    savePlace("book", A);
    await vi.advanceTimersByTimeAsync(19_000);
    savePlace("book", B);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    savePlace("book", B);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith("book", "c2", "c2-b9", 0);
  });

  it("says with each save which of the server's places it knows: the one the book opened at, then its own last answered", async () => {
    const seen = () => save.mock.lastCall?.[5];
    sawPlace("book", progress(A, "2026-11-27T10:00:00Z"));
    save.mockRejectedValueOnce(new Error("offline"));
    savePlace("book", B);
    const first = seen();
    expect(first).toEqual({ known: "2026-11-27T10:00:00Z", mark: expect.any(String) });
    await vi.advanceTimersByTimeAsync(0);
    // The shelf's list names another device's place. The reader has not been there, so it is not one this browser knows.
    save.mockResolvedValueOnce({ updatedAt: "2026-11-27T12:00:01Z" } as never);
    flushPlaces([{ id: "book", progress: progress(A, "2026-11-27T11:59:00Z") }]);
    expect(seen()).toEqual(first);
    await vi.advanceTimersByTimeAsync(0);
    // Still known once the shelf has let go of the place itself.
    flushPlaces([{ id: "book", progress: progress(B, "2026-11-27T12:00:01Z") }]);
    expect(kept()).toBeNull();
    savePlace("book", A);
    expect(seen()).toMatchObject({ known: "2026-11-27T12:00:01Z" });
    expect(seen()?.mark).not.toBe(first?.mark);
  });

  it("tells of a replaced place until the reader is done with it, then of no other for half an hour, and never of an old one", async () => {
    const left = (at: string) => ({ ...B, quote: "words", chapterTitle: "Two", at });
    const heard = vi.fn();
    onLeftPlace(heard);
    save.mockResolvedValue({ updatedAt: "2026-11-27T12:00:00Z", left: left("2026-11-27T12:00:00Z") } as never);
    savePlace("book", A);
    await vi.advanceTimersByTimeAsync(0);
    expect(heard).toHaveBeenLastCalledWith("book", left("2026-11-27T12:00:00Z"));
    expect(worthTelling("book", left("2026-11-27T12:00:00Z"))).toBe(true);
    settleLeft("book", left("2026-11-27T12:00:00Z"));
    expect(worthTelling("book", left("2026-11-27T12:10:00Z"))).toBe(false);
    savePlace("book", { ...A, offset: 200 });
    expect(save.mock.lastCall?.[5]).toMatchObject({ settled: "2026-11-27T12:00:00Z" });
    vi.setSystemTime(new Date("2026-11-27T12:31:00Z"));
    expect(worthTelling("book", left("2026-11-27T12:00:00Z"))).toBe(false);
    expect(worthTelling("book", left("2026-11-27T12:10:00Z"))).toBe(true);
    vi.setSystemTime(new Date("2026-12-04T12:11:00Z"));
    expect(worthTelling("book", left("2026-11-27T12:10:00Z"))).toBe(false);
  });

  describe("resumeAt", () => {
    it("opens at the place the server never got when the server's is not later", () => {
      savePlace("book", A);
      const server = progress(B, "2026-11-27T11:59:00Z");
      expect(resumeAt("book", server)).toEqual({ place: A, fromDevice: true, unsynced: true });
      // Within what two clocks may differ, the device's place still wins.
      expect(resumeAt("book", progress(B, "2026-11-27T12:01:30Z"))?.fromDevice).toBe(true);
    });

    it("opens at the server's place when another device saved a good while after, or this one's was sent", async () => {
      savePlace("book", A);
      expect(resumeAt("book", progress(B, "2026-11-27T12:10:00Z"))).toEqual({ place: B, fromDevice: false, unsynced: false });
      await vi.advanceTimersByTimeAsync(0);
      expect(kept()?.synced).toBe(true);
      expect(resumeAt("book", progress(B, "2026-11-27T11:00:00Z"))?.fromDevice).toBe(false);
    });

    it("falls back to what there is: the server's place alone, or the device's alone, or nothing", () => {
      expect(resumeAt("book", null)).toBeNull();
      expect(resumeAt("book", progress(A, "2026-11-27T11:00:00Z"))).toEqual({ place: A, fromDevice: false, unsynced: false });
      expect(resumeAt("book", { chapterId: "c1", blockId: "c1-b4", updatedAt: "" })?.place.offset).toBe(0);
      savePlace("book", B);
      forgetPlace("book");
      expect(resumeAt("book", null)).toBeNull();
    });
  });

  describe("flushPlaces", () => {
    const listed = (id: string, place: typeof A | null, updatedAt = "2026-11-27T11:00:00Z") => ({ id, progress: place && progress(place, updatedAt) });

    it("sends the places the server never got, for the books it lists, without the reader opening them", async () => {
      save.mockRejectedValueOnce(new Error("offline"));
      savePlace("book", A);
      savePlace("other", B);
      await vi.advanceTimersByTimeAsync(0);
      save.mockClear();
      // Another page, a day later: the list says the server has older places for both, and one book has none.
      flushPlaces([listed("book", B), listed("other", null), listed("unrelated", A)]);
      await vi.advanceTimersByTimeAsync(0);
      expect(save.mock.calls.map((call) => call.slice(0, 2))).toEqual([["book", "c1"]]);
    });

    it("lets go of a place the server has a later one for, and of one it already has, instead of sending it", async () => {
      savePlace("book", A);
      await vi.advanceTimersByTimeAsync(0);
      // `A` was acknowledged: nothing to send, and the kept copy is let go.
      save.mockClear();
      flushPlaces([listed("book", A)]);
      expect(save).not.toHaveBeenCalled();
      expect(kept()).toBeNull();
      // A place the server never got, with another device's save a good while later: the server's wins.
      save.mockRejectedValueOnce(new Error("offline"));
      savePlace("book", A);
      await vi.advanceTimersByTimeAsync(0);
      save.mockClear();
      flushPlaces([listed("book", B, "2026-11-27T12:30:00Z")]);
      await vi.advanceTimersByTimeAsync(0);
      expect(save).not.toHaveBeenCalled();
      expect(kept()).toBeNull();
    });
  });

  it("is not thrown by storage that is full, blocked, or holds something else", () => {
    store.set(KEY, "{not json");
    expect(resumeAt("book", null)).toBeNull();
    store.set(KEY, JSON.stringify({ chapterId: "c1", blockId: "", offset: -1, at: "x", synced: "no" }));
    expect(resumeAt("book", null)).toBeNull();
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("blocked"); } });
    save.mockRejectedValueOnce(new Error("offline"));
    expect(() => savePlace("book", A)).not.toThrow();
    // Nothing to keep it in, yet a failed save is still sent again, from memory, for as long as the page lives.
    return vi.advanceTimersByTimeAsync(0).then(async () => {
      expect(save).toHaveBeenCalledTimes(1);
      retryPlace("book");
      await vi.advanceTimersByTimeAsync(0);
      expect(save).toHaveBeenCalledTimes(2);
      expect(() => forgetPlace("book")).not.toThrow();
      expect(resumeAt("book", progress(B, "2026-11-27T11:00:00Z"))?.place).toEqual(B);
    });
  });
});
