import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyReadingChange, NO_READING } from "../../../shared/readingDays.ts";
import type { ReadingDay, ReadingRecord } from "../../../shared/readingDays.ts";
import { api, ApiFailure } from "../../api.ts";
import { setReader } from "../../library/shelfCache.ts";
import { markStoredCopy } from "../../offline/bookStore.ts";
import { createCounter } from "./counter.ts";
import { addReading, allDays, countsReading, learnReading, readingHere, resetReading, sendReading } from "./days.ts";
import { counted, latestRead, nextRead, spent, weeksOf } from "./summary.ts";

vi.mock("../../api.ts", async (original) => ({ ...(await original<typeof import("../../api.ts")>()), api: { getReading: vi.fn(), sendReadingDays: vi.fn() } }));

const MINUTE = 60_000;

describe("counting", () => {
  /** A reader with a screen of 300 words, which takes three minutes at the slowest pace, looked at every 15 seconds. */
  function reading() {
    const counter = createCounter(0);
    counter.room(300);
    let now = 0;
    return {
      counter,
      pass(minutes: number) {
        for (const end = now + minutes * MINUTE; now < end; ) counter.run((now += 15_000));
      },
      sleep(minutes: number) {
        counter.run((now += minutes * MINUTE));
      },
      act: () => counter.acted(now),
      set: (state: { seen?: boolean; voice?: boolean }) => counter.set(now, state),
    };
  }

  it("should count for as long as the screen takes to read after the reader last did something, and no sleep", () => {
    const { counter, pass, sleep, act } = reading();
    pass(2);
    expect(counter.take()).toEqual({ read: 120, listened: 0, words: 0 });
    pass(8);
    expect(counter.take().read).toBe(60);
    // Back at the page after seven minutes away from it: those are not made up for.
    act();
    pass(1);
    expect(counter.take().read).toBe(60);
    act();
    sleep(480);
    expect(counter.take().read).toBeLessThanOrEqual(120);
  });

  it("should count the voice as listening, with the page out of sight too, and nothing else out of sight", () => {
    const { counter, pass, set } = reading();
    set({ voice: true });
    pass(2);
    set({ seen: false });
    pass(5);
    set({ voice: false });
    pass(5);
    set({ seen: true });
    pass(1);
    expect(counter.take()).toEqual({ read: 60, listened: 420, words: 0 });
  });

  it("should count the words read on past, once, and none of a jump or of what the voice read", () => {
    const { counter, pass, act, set } = reading();
    const goTo = (word: number) => {
      act();
      counter.at(word);
      return counter.take().words;
    };
    goTo(1_000);
    pass(1);
    expect(goTo(1_250)).toBe(250);
    pass(1);
    // Back a little, and over the same lines again before going on.
    expect(goTo(1_100)).toBe(0);
    pass(1);
    expect(goTo(1_300)).toBe(50);
    // To another chapter, on through it faster than anyone reads, and then reading there.
    pass(1);
    expect([goTo(9_000), goTo(9_300)]).toEqual([0, 0]);
    pass(1);
    expect(goTo(9_500)).toBe(200);
    set({ voice: true });
    pass(2);
    expect(goTo(9_700)).toBe(0);
  });
});

describe("the days this browser counted", () => {
  const offline = (): Error => new ApiFailure("unreachable", "You are offline.", 0);
  const day = "2026-12-31";
  let server: ReadingRecord;
  let fails: (() => Error) | null;

  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) });
    resetReading();
    setReader("me");
    server = NO_READING;
    fails = null;
    vi.mocked(api.getReading).mockImplementation(async () => {
      if (fails) throw fails();
      return server;
    });
    vi.mocked(api.sendReadingDays).mockImplementation(async (clears, days) => {
      if (fails) throw fails();
      server = applyReadingChange(server, { kind: "days", clears, days }, day);
      return { on: server.on, clears: server.clears };
    });
  });
  afterEach(() => void vi.unstubAllGlobals());

  const add = (read: number, on = day) => addReading("me", { read, listened: 0, words: 0 }, on);
  const onServer = () => server.days.map((one) => [one.day, one.read]);

  it("should hold what was read offline, for its reader alone, and send each day's total once there is a connection", async () => {
    fails = offline;
    add(60, "2026-12-30");
    add(60);
    await sendReading("me");
    add(30);
    setReader("ana");
    fails = null;
    await sendReading("me");
    expect([onServer(), readingHere("ana")]).toEqual([[], []]);

    setReader("me");
    await sendReading("me");
    expect(onServer()).toEqual([["2026-12-30", 60], [day, 90]]);
    const sent = vi.mocked(api.sendReadingDays).mock.calls.length;
    await sendReading("me");
    expect(vi.mocked(api.sendReadingDays).mock.calls.length).toBe(sent);
    add(15);
    await sendReading("me");
    expect(onServer()).toEqual([["2026-12-30", 60], [day, 105]]);
  });

  it("should let go of what it holds when another device cleared it, and count on from nothing", async () => {
    add(60);
    await sendReading("me");
    server = applyReadingChange(server, { kind: "clear" }, day);
    add(60);
    await sendReading("me");
    expect([onServer(), readingHere("me")]).toEqual([[], []]);
    add(20);
    await sendReading("me");
    expect(onServer()).toEqual([[day, 20]]);
  });

  it("should not take an old copy kept on this device for what DeepRead says now", async () => {
    const old = { ...server, days: [{ day, device: "laptop-bbbb", read: 600, listened: 0, words: 0 }] };
    server = applyReadingChange(server, { kind: "clear" }, day);
    add(60);
    await sendReading("me");
    add(60);
    markStoredCopy(old);
    vi.mocked(api.getReading).mockResolvedValue(old);
    const copy = await learnReading("me");
    expect(allDays("me", copy).map(({ read }) => read)).toEqual([120]);
    await sendReading("me");
    expect(onServer()).toEqual([[day, 120]]);
  });

  it("should stop once another device turned it off, and add to what there was when it is on again", async () => {
    add(60);
    await sendReading("me");
    server = { ...server, on: false };
    add(40);
    await sendReading("me");
    expect([countsReading("me"), readingHere("me")]).toEqual([false, []]);
    add(60);
    expect(readingHere("me")).toEqual([]);
    server = { ...server, on: true };
    const record = await learnReading("me");
    add(20);
    const total = (days: readonly ReadingDay[]) => days.reduce((sum, { read }) => sum + read, 0);
    expect(total(allDays("me", record))).toBe(80);
    await sendReading("me");
    expect(total(server.days)).toBe(80);
  });
});

describe("the weeks", () => {
  const read = (day: string, seconds = 600): ReadingDay => ({ day, device: "phone-aaaa", read: seconds, listened: 0, words: 1_000 });

  it("should stop at the days that were read and at no other, the latest of them first", () => {
    // Monday to Sunday with today a Thursday: read on Tuesday, listened on Wednesday, nothing yet today.
    const week = [0, 600, 0, 0, 0, 0, 0].map((seconds, at) => ({ read: seconds, listened: at === 2 ? 90 : 0 }));
    expect(latestRead(week)).toBe(2);
    expect([nextRead(week, 2, -1), nextRead(week, 1, -1), nextRead(week, 1, 1), nextRead(week, 2, 1)]).toEqual([1, 1, 2, 2]);
    expect(latestRead(week.map(() => ({ read: 0, listened: 0 })))).toBe(-1);
  });

  it("should take a day of under a minute for an empty one: no bar, no stop, and not the day the page opens on", () => {
    const week = [{ read: 600, listened: 0 }, { read: 0, listened: 0 }, { read: 59, listened: 30 }];

    expect(counted(week[2]!)).toEqual({ read: 0, listened: 0 });
    expect(latestRead(week)).toBe(0);
    expect(nextRead(week, 0, 1)).toBe(0);
    // Of a day with more, only the part of under a minute is left out.
    expect(counted({ read: 3600, listened: 59 })).toEqual({ read: 3600, listened: 0 });
  });

  it("should add up the devices, day by day from Monday", () => {
    const [before, week] = weeksOf([read("2026-12-27"), read("2026-12-28"), { ...read("2026-12-28", 300), device: "laptop-bbbb", listened: 120 }], "2026-12-31", 2);
    expect([before!.start, before!.read]).toEqual(["2026-12-21", 600]);
    expect(week).toMatchObject({ start: "2026-12-28", read: 900, listened: 120, words: 2_000 });
    expect(week!.days.map(({ day }) => day.slice(-2))).toEqual(["28", "29", "30", "31", "01", "02", "03"]);
    expect([0, 59, 60, 2_400, 6_000, 7_200].map(spent)).toEqual(["0 min", "under 1 min", "1 min", "40 min", "1 h 40 min", "2 h"]);
  });
});
