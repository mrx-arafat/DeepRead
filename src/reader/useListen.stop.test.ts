import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block } from "../../shared/types.ts";
import type { SpeakOptions } from "./speech.ts";
import { useListen, type Listen, type NextChapter } from "./useListen.ts";

/** Just enough of React to run one hook: its state is kept, and its effects run again when what they watch changes. */
const react = vi.hoisted(() => ({ cells: [] as Array<Record<string, unknown>>, next: 0, dirty: false, effects: [] as Array<{ stop?: () => void; run: () => void }> }));
vi.mock("react", () => {
  const cell = (first: Record<string, unknown> = {}) => (react.cells[react.next++] ??= first);
  const changed = (kept: Record<string, unknown>, deps?: unknown[]) => {
    const before = kept.deps as unknown[] | undefined;
    kept.deps = deps;
    return !before || !deps || deps.some((value, at) => !Object.is(value, before[at]));
  };
  const useMemo = (make: () => unknown, deps?: unknown[]) => {
    const kept = cell();
    if (changed(kept, deps)) kept.value = make();
    return kept.value;
  };
  return {
    useMemo,
    useCallback: (callback: unknown, deps?: unknown[]) => useMemo(() => callback, deps),
    useRef: (current: unknown) => cell({ current }),
    useState: (value: unknown) => {
      const kept = cell({ value });
      const set = (to: unknown) => {
        const next = typeof to === "function" ? (to as (from: unknown) => unknown)(kept.value) : to;
        if (Object.is(next, kept.value)) return;
        kept.value = next;
        react.dirty = true;
      };
      return [kept.value, set];
    },
    useEffect: (effect: () => (() => void) | undefined, deps?: unknown[]) => {
      const kept = cell();
      if (changed(kept, deps)) react.effects.push({ stop: kept.stop as () => void, run: () => void (kept.stop = effect()) });
    },
  };
});
vi.mock("./paging.ts", () => ({ inPages: () => true, showOnPage: () => false }));
vi.mock("./mountRegistry.ts", () => ({ useMountVersion: () => 0, blockElement: () => null, ensureMounted: () => {}, pin: () => {} }));
/** Where each sentence is in the window, by the place in its block it starts at; a sentence not named here is not drawn. */
const drawn = vi.hoisted(() => ({ tops: {} as Record<string, number> }));
vi.mock("./textRanges.ts", async (original) => ({
  ...(await original<typeof import("./textRanges.ts")>()),
  rangeInBlock: (blockId: string, { start }: { start: number }) => {
    const top = drawn.tops[`${blockId}:${start}`];
    return top === undefined ? null : { getBoundingClientRect: () => ({ top, bottom: top + 30 }) };
  },
  setHighlight: () => {},
}));

/** What was read aloud, in order, the silence before the last of it, and how to say that the voice has finished it. */
const voice = vi.hoisted(() => ({ said: [] as string[], silence: 0, end: () => {}, options: {} as SpeakOptions, woken: 0 }));
vi.mock("./speech.ts", () => ({
  speak: (text: string, options: SpeakOptions) => {
    voice.said.push(text);
    voice.silence = options.silence ?? 0;
    voice.end = () => options.onEnd?.();
    voice.options = options;
    return () => {};
  },
  prepareSpeech: () => {},
  changeRate: () => true,
  whenVoiceFree: () => () => {},
  wakeSound: () => void voice.woken++,
}));

const chapter = (id: string, text: string): Block[] => [
  { id: `chapter-title-${id}`, type: "heading", text: `Chapter ${id}`, page: 1 },
  { id: `${id}-b1`, type: "paragraph", text, page: 1 },
];
const one = chapter("1", "First line. Last line.");
const both = [...one, ...chapter("2", "Next one.")];

let now = 0;
let page: { blocks: Block[]; next: NextChapter };
let listen: Listen;
/** Draws until nothing changes any more, as React does. */
function draw(): void {
  do {
    react.dirty = false;
    react.next = 0;
    react.effects = [];
    listen = useListen(page.blocks, 1, page.next);
    for (const { stop } of react.effects) stop?.();
    for (const { run } of react.effects) run();
  } while (react.dirty);
}
const press = (what: () => void) => (what(), draw());
/** The voice takes `seconds` over the sentence it is on, and ends it. */
const read = (seconds = 1) => press(() => ((now += seconds * 1000), voice.end()));

beforeEach(() => {
  now = 0;
  react.cells = [];
  voice.said = [];
  voice.woken = 0;
  drawn.tops = {};
  page = { blocks: both, next: { coming: false, error: null, open: vi.fn() } };
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("window", { innerHeight: 720, setTimeout: () => 0, clearTimeout: () => {}, addEventListener: () => {}, removeEventListener: () => {} });
  draw();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("should stop at the end of the chapter, and go on with the next one at Play, also when it is not on the page yet", () => {
  page = { blocks: one, next: { coming: true, error: null, open: vi.fn() } };
  draw();
  press(() => listen.startAt("1-b1"));
  press(() => listen.setStopAt("chapter"));
  read();
  read();
  expect(voice.said).toEqual(["First line.", "Last line."]);
  expect(listen).toMatchObject({ active: true, playing: false, waiting: null, stopAt: null, stopped: "chapter" });

  // The sentence it stopped after is not read a second time.
  press(() => listen.toggle());
  expect(page.next.open).toHaveBeenCalledOnce();
  expect(listen).toMatchObject({ playing: true, waiting: "opening", stopped: null });
  expect(voice.said).toHaveLength(2);
  page = { ...page, blocks: both };
  draw();
  // Asked for by the reader, so it comes at once, without the silence that goes before a new chapter.
  expect(voice.silence).toBe(0);
  read();
  expect(voice.said.slice(2)).toEqual(["Chapter 2", "Next one."]);
});

it("should finish the sentence it is on when the time is up, and count only the time it reads", () => {
  press(() => listen.startAt("1-b1"));
  press(() => listen.setStopAt(15));
  now += 10 * 60_000;
  press(() => listen.toggle());
  now += 60 * 60_000;
  press(() => listen.toggle());
  read(60);
  expect(listen).toMatchObject({ playing: true, stopAt: 4 });
  read(5 * 60);
  expect(voice.said).toEqual(["First line.", "First line.", "Last line."]);
  expect(listen).toMatchObject({ playing: false, stopAt: null, stopped: 15 });

  press(() => listen.toggle());
  expect(voice.said.at(-1)).toBe("Chapter 2");
});

it("should start again at the sentence it was stopped on while that is in view, and else where the reader is", () => {
  const LINE = 96;
  drawn.tops = { "1-b1:0": 100, "1-b1:12": 400 };
  press(() => listen.startAtLine("1-b1", LINE));
  read();
  expect(voice.said).toEqual(["First line.", "Last line."]);

  press(() => listen.stop());
  press(() => listen.startAtLine("1-b1", LINE));
  expect(voice.said.at(-1)).toBe("Last line.");

  press(() => listen.stop());
  drawn.tops = { "1-b1:0": 100, "1-b1:12": 2000 };
  press(() => listen.startAtLine("1-b1", LINE));
  expect(voice.said.at(-1)).toBe("First line.");
});

it("should say that the sound was cut off, and go on with the same sentence at Play", () => {
  press(() => listen.startAt("1-b1"));
  press(() => listen.setStopAt(15));
  press(() => voice.options.onCut?.(true));
  expect(listen).toMatchObject({ active: true, playing: false, cut: true });

  // A long call is not listening: it takes nothing off the timer.
  now += 60 * 60_000;
  press(() => listen.toggle());
  expect(voice.woken).toBe(1);
  press(() => voice.options.onCut?.(false));
  expect(listen).toMatchObject({ playing: true, cut: false });
  // The sentence was waiting in the speakers: it is not said again.
  expect(voice.said).toEqual(["First line."]);
  read();
  expect(listen).toMatchObject({ playing: true, stopAt: 15 });
});

it("should tell once that another voice has taken over, not at every sentence it reads", () => {
  press(() => listen.startAt("1-b1"));
  // The reader waits for the natural voice, and is told so until it comes or the other one reads.
  press(() => voice.options.onLate?.(true));
  expect(listen).toMatchObject({ playing: true, late: true });
  press(() => voice.options.onLate?.(false));
  expect(listen.late).toBe(false);
  press(() => voice.options.onInstead?.("The natural voice cannot be reached."));
  expect(listen.instead).toBe("The natural voice cannot be reached.");
  read();
  press(() => voice.options.onInstead?.("The natural voice cannot be reached."));
  expect(listen.instead).toBeNull();
});
