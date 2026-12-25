import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block } from "../../../shared/types.ts";
import { ensureMounted, pin } from "../mountRegistry.ts";
import { showOnPage } from "../paging.ts";
import { setHighlight } from "../textRanges.ts";
import { createPacer, type PacerInput, type PacerState } from "./usePacer.ts";

/** The page: which blocks have their rows, and where every line of text is in the window. */
const page = vi.hoisted(() => ({ mounted: new Set<string>(), top: 300, lower: 0, turning: false }));

vi.mock("../mountRegistry.ts", () => ({
  blockElement: (id: string) => (page.mounted.has(id) ? {} : null),
  ensureMounted: vi.fn((_chapter: string, id: string) => void page.mounted.add(id)),
  pin: vi.fn(),
  subscribeMounts: () => () => {},
}));
vi.mock("../paging.ts", () => ({ inPages: () => page.turning, pageFrame: () => ({ top: 40, bottom: 700 }), footTop: () => 650, showOnPage: vi.fn() }));
vi.mock("../textRanges.ts", async (original) => ({
  ...(await original<typeof import("../textRanges.ts")>()),
  rangeInBlock: (blockId: string, span: { start: number; end: number }) => {
    const top = page.top + (blockId === "c1-b2" ? page.lower : 0);
    const box = { top, bottom: top + 20 };
    return page.mounted.has(blockId) ? { blockId, ...span, getBoundingClientRect: () => box, getClientRects: () => [{ ...box, width: 9 }] } : null;
  },
  setHighlight: vi.fn(),
}));

// A clock the test moves by hand, whose timers can come late as they do in a busy browser.
const clock = { now: 0, late: 0, timers: new Map<number, { at: number; run: () => void }>(), ids: 0 };

/** Lets the next timer run, late by `clock.late`. */
function tick(): void {
  const [id, timer] = [...clock.timers].sort((a, b) => a[1].at - b[1].at)[0]!;
  clock.timers.delete(id);
  clock.now = Math.max(clock.now, timer.at) + clock.late;
  timer.run();
}

const listeners = new Map<string, () => void>();
const fire = (name: string): void => listeners.get(name)?.();
const scrollTo = vi.fn(({ top }: { top: number }) => void (window.scrollY = top));

const block = (id: string, text: string, type: Block["type"] = "paragraph"): Block => ({ id, type, page: 1, text });
const chapter = (id: string, ...texts: string[]): Block[] => [
  block(`chapter-title-${id}`, `Chapter ${id}`, "heading"),
  ...texts.map((text, at) => block(`${id}-b${at + 1}`, text)),
];
const words = (count: number): string => `${Array.from({ length: count }, () => "word").join(" ")}.`;

function pacer(input: Partial<PacerInput> = {}) {
  let given: PacerInput = { blocks: chapter("c1", words(6), words(4)), wpm: 300, paint: true, nextChapter: { coming: false, error: null, open: vi.fn() }, ...input };
  const changed = vi.fn<(state: PacerState) => void>();
  const engine = createPacer(given, changed);
  return {
    engine,
    changed,
    state: () => changed.mock.lastCall![0],
    update: (next: Partial<PacerInput>) => engine.update((given = { ...given, ...next })),
  };
}

/** The place marked on the page now. */
const marked = () => vi.mocked(setHighlight).mock.lastCall as unknown as [string, { blockId: string; start: number; end: number } | null];

beforeEach(() => {
  Object.assign(clock, { now: 1000, late: 0, ids: 0 });
  clock.timers.clear();
  listeners.clear();
  Object.assign(page, { top: 300, lower: 0, turning: false });
  page.mounted = new Set(["chapter-title-c1", "c1-b1", "c1-b2"]);
  vi.clearAllMocks();
  vi.spyOn(performance, "now").mockImplementation(() => clock.now);
  vi.stubGlobal("setTimeout", (run: () => void, ms = 0) => (clock.timers.set(++clock.ids, { at: clock.now + ms, run }), clock.ids));
  vi.stubGlobal("clearTimeout", (id: number) => clock.timers.delete(id));
  const target = { addEventListener: (name: string, run: () => void) => listeners.set(name, run), removeEventListener: (name: string) => listeners.delete(name) };
  vi.stubGlobal("window", { ...target, innerHeight: 800, scrollY: 0, scrollTo });
  vi.stubGlobal("document", { ...target, hidden: false, documentElement: { dataset: {}, scrollHeight: 9000 }, querySelector: () => null });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("createPacer", () => {
  it("should keep to the clock however late the browser's timers are", () => {
    const { engine, state } = pacer();
    clock.late = 15;
    engine.startAt("c1-b1");
    while (state().playing) tick();
    // Ten words at 300 a minute are 2 s. Five timers 15 ms late must not make it 75 ms longer.
    expect(clock.now).toBeCloseTo(1000 + 2000 + 15, 6);
    expect(engine.stop()).toEqual({ words: 10, ms: expect.closeTo(2000, 6), from: { blockId: "c1-b1", start: 0 }, to: { blockId: "c1-b2", start: 20 } });
  });

  it("should not race through words to make up for a long stall", () => {
    const { engine } = pacer();
    engine.startAt("c1-b1");
    clock.late = 60_000;
    tick();
    clock.late = 0;
    const back = clock.now;
    expect(marked()[1]).toMatchObject({ start: 10 });
    tick();
    expect(clock.now - back).toBeGreaterThan(150);
    expect(engine.stop()!.ms).toBeLessThan(1200);
  });

  it("should take a new speed from the next step on, without starting the sentence again", () => {
    const { engine, update } = pacer();
    engine.startAt("c1-b1");
    update({ wpm: 600 });
    expect(marked()[1]).toMatchObject({ start: 0, end: 9 });
    tick();
    // Three words together at 600, from the third word of the six.
    expect(marked()[1]).toMatchObject({ start: 10, end: 19 });
    tick();
    expect(marked()[1]).toMatchObject({ start: 20, end: 30 });
  });

  it("should draw the page again for each sentence while it paints the mark, and for each step in Flash", () => {
    const { engine, changed, update, state } = pacer();
    engine.startAt("c1-b1");
    expect(state().step).toMatchObject({ text: "word word", words: 2 });
    changed.mockClear();
    tick();
    expect(changed).not.toHaveBeenCalled();
    engine.pause();
    expect(state().step).toMatchObject({ start: 10 });

    update({ paint: false });
    engine.toggle();
    expect(marked()).toEqual(["dr-pace", null]);
    tick();
    expect(state().step).toMatchObject({ start: 20, text: "word word." });
  });

  it("should give the whole sentence with each step, its spaces made single", () => {
    const { engine, state } = pacer({ blocks: [block("c1-b1", "Not this one. The  words of\u00a0this one.")], paint: false });
    engine.startAt("c1-b1", 20);
    tick();
    expect(state().step).toMatchObject({ text: "of this", sentence: "The words of this one." });
  });

  it("should count neither a step cut short by a pause nor the time of the pause", () => {
    const { engine } = pacer();
    engine.startAt("c1-b1");
    expect(engine.stop()).toBeNull();
    engine.startAt("c1-b1");
    tick();
    engine.pause();
    clock.now += 60_000;
    engine.toggle();
    tick();
    const run = engine.stop()!;
    expect(run.words).toBe(4);
    expect(run.ms).toBeLessThan(1200);
    expect(run.to).toEqual({ blockId: "c1-b1", start: 19 });
  });

  it("should wait for the next chapter, bring its text onto the page and carry on, with the run's place in the book's text", () => {
    const open = vi.fn();
    const first = chapter("c1", words(2));
    const { engine, state, update } = pacer({ blocks: first, nextChapter: { coming: true, error: null, open } });
    engine.startAt("c1-b1");
    tick();
    expect(open).toHaveBeenCalledOnce();
    expect(state()).toMatchObject({ playing: true, waiting: true });

    clock.now += 5000;
    update({ blocks: [...first, ...chapter("c2", "* * *", words(2))], nextChapter: { coming: false, error: null, open } });
    tick();
    expect(state()).toMatchObject({ waiting: false, step: { blockId: "chapter-title-c2", text: "Chapter c2" } });
    expect(pin).toHaveBeenLastCalledWith("pacer", [{ chapterId: "c2", blockId: "chapter-title-c2" }, { chapterId: "c2", blockId: "c2-b2" }]);
    tick();
    // The line of stars has nothing to read.
    expect(ensureMounted).toHaveBeenLastCalledWith("c2", "c2-b2");
    expect(marked()[1]).toMatchObject({ blockId: "c2-b2" });
    engine.pause();
    // The title was read, but it is not a place in the chapter's text.
    expect(engine.stop()).toMatchObject({ words: 4, ms: expect.closeTo(800, 6), to: { blockId: "c1-b1", start: 10 } });
    expect(pin).toHaveBeenLastCalledWith("pacer", []);
  });

  it("should not count the last step again when Play is pressed after it, at the end of the book or before a chapter arrives", () => {
    const { engine, state, update } = pacer();
    engine.startAt("c1-b1");
    while (state().playing) tick();
    engine.toggle();
    while (clock.timers.size) tick();
    expect(state()).toMatchObject({ active: true, playing: false, ended: true });

    const nextChapter = { coming: true, error: null, open: vi.fn() };
    update({ nextChapter });
    engine.toggle();
    expect(state()).toMatchObject({ playing: true, waiting: true, ended: false });
    engine.pause();
    update({ blocks: [...chapter("c1", words(6), words(4)), ...chapter("c2", words(2))], nextChapter: { ...nextChapter, coming: false } });
    engine.toggle();
    expect(state()).toMatchObject({ playing: true, waiting: false, step: { blockId: "chapter-title-c2" } });
    expect(engine.stop()!.words).toBe(10);
  });

  it("should say the book has ended only after its last words, until the reader goes back or starts again", () => {
    const { engine, state } = pacer();
    engine.startAt("c1-b2");
    engine.pause();
    expect(state()).toMatchObject({ playing: false, ended: false });
    engine.toggle();
    while (state().playing) tick();
    expect(state()).toMatchObject({ active: true, playing: false, ended: true });
    engine.previous();
    expect(state()).toMatchObject({ playing: false, ended: false, step: { blockId: "c1-b1" } });

    engine.next();
    engine.toggle();
    while (state().playing) tick();
    expect(state().ended).toBe(true);
    engine.startAt("c1-b2");
    expect(state()).toMatchObject({ playing: true, ended: false });
  });

  it("should pause when the reader scrolls the text away, and when the tab is hidden, but not for its own scrolling", () => {
    const { engine, state } = pacer();
    // The place is far below: the page glides to it, and says so with scroll events along the way.
    page.top = 1500;
    engine.startAt("c1-b1");
    const unwatch = engine.watch();
    expect(scrollTo).toHaveBeenCalledWith({ top: 1260, behavior: "smooth" });
    window.scrollY = 200;
    page.top = 1300;
    fire("scroll");
    while (marked()[1]?.start === 0) tick();
    expect(state()).toMatchObject({ playing: true, away: null });
    expect(scrollTo).toHaveBeenCalledOnce();
    window.scrollY = 1260;
    page.top = 240;
    fire("scroll");
    scrollTo.mockClear();

    // The reader's own finger, a little and then out of view: the page is not pulled back.
    window.scrollY = 1900;
    page.top = -400;
    fire("scroll");
    tick();
    expect(state()).toMatchObject({ active: true, playing: false, away: "above" });
    expect(scrollTo).not.toHaveBeenCalled();

    engine.showPlace();
    expect(scrollTo).toHaveBeenCalledWith({ top: 1260, behavior: "smooth" });
    expect(state()).toMatchObject({ playing: false, away: null });

    page.top = 300;
    engine.toggle();
    vi.stubGlobal("document", { ...document, hidden: true });
    fire("visibilitychange");
    expect(state().playing).toBe(false);
    unwatch();
    expect(listeners.size).toBe(0);
  });

  it("should not turn the page back on a reader who turned it, though the place is only just under the strip", () => {
    page.turning = true;
    const { engine, state } = pacer();
    engine.startAt("c1-b1");
    engine.watch();
    expect(showOnPage).toHaveBeenCalledOnce();
    tick();
    expect(showOnPage).toHaveBeenCalledTimes(2);
    page.top = 650;
    fire("scroll");
    while (clock.timers.size) tick();
    expect(showOnPage).toHaveBeenCalledTimes(2);
    expect(state()).toMatchObject({ playing: false, away: "below" });
    expect(engine.stop()!.words).toBe(2);
  });

  it("should follow the mark over a figure while something else moves the page, and read on to the last line of the book", () => {
    const { engine, state } = pacer();
    page.lower = 1000;
    engine.startAt("c1-b1");
    engine.watch();
    tick();
    tick();
    clock.now = Math.min(...[...clock.timers.values()].map((timer) => timer.at)) - 10;
    fire("scroll");
    tick();
    expect(scrollTo).toHaveBeenCalledWith({ top: 1060, behavior: "smooth" });
    expect(state()).toMatchObject({ playing: true, step: { blockId: "c1-b2" } });

    // Nothing under the last line lifts it over the foot of the window.
    window.scrollY = 8200;
    page.top = -240;
    fire("wheel");
    fire("scroll");
    while (state().playing) tick();
    expect(engine.stop()!.words).toBe(10);
  });

  it("should step by sentences, and close when its place leaves the page without losing what was read", () => {
    const { engine, state, update } = pacer();
    engine.startAt("c1-b1", 3);
    tick();
    engine.next();
    expect(state()).toMatchObject({ playing: true, step: { blockId: "c1-b2", start: 0 } });
    engine.next();
    expect(state()).toMatchObject({ step: { blockId: "c1-b2", start: 0 } });
    engine.previous();
    expect(state()).toMatchObject({ step: { blockId: "c1-b1", start: 0 } });
    update({ blocks: chapter("c9", words(4)) });
    expect(state()).toMatchObject({ active: false, playing: false, step: null });
    expect(clock.timers.size).toBe(0);
    expect(engine.stop()).toMatchObject({ words: 2 });
    expect(engine.stop()).toBeNull();
  });
});
