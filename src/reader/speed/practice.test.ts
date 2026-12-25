import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setReader } from "../../library/shelfCache.ts";
import { ownSpeed, saveRun, scoreRun, speedRuns, suggestedSpeed, useSpeedRuns, type SpeedRun } from "./practice.ts";

// Just enough of React for the hook: what it would read, and the way it is told of a change.
const react = vi.hoisted(() => ({ subscribe: null as ((watcher: () => void) => () => void) | null }));
vi.mock("react", () => ({
  useSyncExternalStore: (subscribe: (watcher: () => void) => () => void, read: () => unknown) => {
    react.subscribe = subscribe;
    return read();
  },
}));

/** A run of one minute, so its words are its speed. */
const run = (at: number, wpm: number, more: Partial<SpeedRun> = {}): Omit<SpeedRun, "wpm"> => ({ at, bookId: "book", mode: "pacer", words: wpm, ms: 60_000, ...more });
/** Runs as they are kept, newest last: [speed, right, asked], or a speed alone for a run that was not scored. */
const kept = (...runs: Array<[number, number, number] | number>): SpeedRun[] =>
  runs.map((one, at) => (typeof one === "number" ? { ...run(at, one), wpm: one } : { ...run(at, one[0]), wpm: one[0], right: one[1], asked: one[2] }));
const measured = (...speeds: number[]): SpeedRun[] => speeds.map((wpm, at) => ({ ...run(at, wpm, { mode: "measure" }), wpm }));

describe("the runs kept on this device", () => {
  let store: Map<string, string>;
  let reader = 0;

  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
    });
    // A reader of their own for each test: nothing kept for one test is there in the next.
    setReader(`reader-${++reader}`);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("should keep a run with its honest speed, newest last, and no more than 60 of them", () => {
    expect(saveRun({ at: 1, bookId: "book", mode: "flash", words: 450, ms: 90_000 })).toEqual({ at: 1, bookId: "book", mode: "flash", words: 450, ms: 90_000, wpm: 300 });
    // Too short to mean anything, and a run that took no time has no speed.
    expect(saveRun(run(2, 49))).toBeNull();
    expect(saveRun(run(3, 300, { ms: 0 }))).toBeNull();
    // A timed reading faster than anyone reads every word was not read: it is given back, so the card can say so, and not kept.
    expect(saveRun(run(4, 1800, { mode: "measure" }))).toMatchObject({ wpm: 1800 });
    expect(speedRuns().map((one) => one.at)).toEqual([1]);
    // The same run kept twice is one run.
    saveRun(run(1, 280));
    expect(speedRuns()).toEqual([{ ...run(1, 280), wpm: 280 }]);

    for (let at = 2; at <= 62; at += 1) saveRun(run(at, 300));
    expect(speedRuns()).toHaveLength(60);
    expect(speedRuns()[0]!.at).toBe(3);
    expect(speedRuns().at(-1)!.at).toBe(62);
    expect(JSON.parse(store.get(`deepread.speed:reader-${reader}`)!)).toHaveLength(60);
  });

  it("should put the answers on the run they were given after, and on no other", () => {
    saveRun(run(1, 300));
    saveRun(run(2, 320));
    scoreRun(2, 2, 3);
    // No such run, more right than asked, and nothing asked: none of them is a score.
    scoreRun(9, 3, 3);
    scoreRun(1, 4, 3);
    scoreRun(1, 0, 0);
    expect(speedRuns()).toEqual([{ ...run(1, 300), wpm: 300 }, { ...run(2, 320), wpm: 320, right: 2, asked: 3 }]);
  });

  it("should read whatever is in storage without failing, and keep only what is a run", () => {
    const key = `deepread.speed:reader-${reader}`;
    for (const broken of ["{not json", "null", '"runs"', '{"runs":[]}', "[1,null,[]]"]) {
      store.set(key, broken);
      expect(speedRuns(), broken).toEqual([]);
    }
    store.set(key, JSON.stringify([
      // An older shape with no speed worked out, a score that cannot be, a mode that never was, and a time that is no time.
      { at: 1, bookId: "book", mode: "pacer", words: 600, ms: 120_000 },
      { ...run(2, 250), wpm: 9999, right: 5, asked: 3 },
      { ...run(3, 250), mode: "sprint" },
      { ...run(4, 250), ms: "60000" },
      { at: 5, words: 300 },
    ]));
    expect(speedRuns()).toEqual([{ at: 1, bookId: "book", mode: "pacer", words: 600, ms: 120_000, wpm: 300 }, { ...run(2, 250), wpm: 250 }]);
    // The next run is kept after the two that were good.
    saveRun(run(6, 400));
    expect(speedRuns().map((one) => one.at)).toEqual([1, 2, 6]);
  });

  it("should keep the runs for as long as the page lives when storage is turned off", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new DOMException("denied", "SecurityError"); },
      setItem: () => { throw new DOMException("denied", "SecurityError"); },
    });
    expect(speedRuns()).toEqual([]);
    expect(saveRun(run(1, 300))).toMatchObject({ wpm: 300 });
    scoreRun(1, 3, 3);
    expect(speedRuns()).toEqual([{ ...run(1, 300), wpm: 300, right: 3, asked: 3 }]);
  });

  it("should keep two readers on one device apart", () => {
    setReader("ana");
    saveRun(run(1, 300));
    setReader("ben");
    expect(speedRuns()).toEqual([]);
    saveRun(run(2, 500));
    setReader("ana");
    expect(speedRuns().map((one) => one.wpm)).toEqual([300]);
    expect(Object.keys(Object.fromEntries(store)).sort()).toEqual(["deepread.speed:ana", "deepread.speed:ben"]);
  });

  it("should hand a component the same list until a run is kept or scored, and tell it then", () => {
    const empty = useSpeedRuns();
    expect(useSpeedRuns()).toBe(empty);
    const told = vi.fn();
    const stop = react.subscribe!(told);
    saveRun(run(1, 300));
    const one = useSpeedRuns();
    expect(one).toHaveLength(1);
    expect(useSpeedRuns()).toBe(one);
    scoreRun(1, 3, 3);
    expect(useSpeedRuns()).not.toBe(one);
    expect(told).toHaveBeenCalledTimes(2);
    stop();
    saveRun(run(2, 300));
    expect(told).toHaveBeenCalledTimes(2);
  });
});

describe("ownSpeed", () => {
  it("should be the middle of the reader's last three timed readings, and nothing without one", () => {
    expect(ownSpeed(kept(300, [320, 3, 3]))).toBeNull();
    expect(ownSpeed(measured(212))).toBe(212);
    expect(ownSpeed(measured(200, 231))).toBe(216);
    // One reading far off (the reader looked away) does not move it, and the oldest of four no longer counts.
    expect(ownSpeed(measured(900, 220, 90, 240))).toBe(220);
  });
});

describe("suggestedSpeed", () => {
  it("should go up about a tenth when most answers were right, down when few were, and stay between", () => {
    expect(suggestedSpeed(kept([300, 3, 3]))).toBe(330);
    expect(suggestedSpeed(kept([300, 2, 3]))).toBe(300);
    expect(suggestedSpeed(kept([300, 1, 3]))).toBe(270);
    // The edges: 4 of 5 is 80%, 3 of 5 is 60%.
    expect(suggestedSpeed(kept([300, 4, 5]))).toBe(330);
    expect(suggestedSpeed(kept([300, 3, 5]))).toBe(300);
    // A run that was not scored says nothing about what stayed.
    expect(suggestedSpeed(kept([300, 3, 3], 500))).toBe(330);
  });

  it("should count the answers of the last three scored runs together, and step from the latest one's speed", () => {
    // 2 of 3, then 3 of 3: 5 of 6 is over 80%.
    expect(suggestedSpeed(kept([300, 2, 3], [305, 3, 3]))).toBe(340);
    expect(suggestedSpeed(kept([300, 2, 3], [300, 1, 3]))).toBe(270);
    // 7 of 9 is between the two, and a fourth run back no longer counts.
    expect(suggestedSpeed(kept([250, 3, 3], [280, 3, 3], [340, 1, 3]))).toBe(340);
    expect(suggestedSpeed(kept([300, 0, 3], [300, 3, 3], [300, 3, 3], [300, 3, 3]))).toBe(330);
  });

  it("should always be a speed the reader can set: a multiple of 10 between 100 and 800", () => {
    expect(suggestedSpeed(kept([297, 2, 3]))).toBe(300);
    expect(suggestedSpeed(kept([780, 3, 3]))).toBe(800);
    expect(suggestedSpeed(kept([104, 0, 3]))).toBe(100);
    expect(suggestedSpeed(measured(1200))).toBe(800);
  });

  it("should start a little above the reader's own speed, and suggest nothing with nothing to go on", () => {
    expect(suggestedSpeed(measured(200))).toBe(230);
    expect(suggestedSpeed([...measured(200), ...kept(400)])).toBe(230);
    expect(suggestedSpeed(kept(400))).toBeNull();
    expect(suggestedSpeed([])).toBeNull();
  });
});
