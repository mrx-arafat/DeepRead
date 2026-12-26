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
vi.mock("./textRanges.ts", async (original) => ({ ...(await original<typeof import("./textRanges.ts")>()), rangeInBlock: () => null, setHighlight: () => {} }));

/** What was read aloud, in order, the silence before the last of it, and how to say that the voice has finished it. */
const voice = vi.hoisted(() => ({ said: [] as string[], silence: 0, end: () => {} }));
vi.mock("./speech.ts", () => ({
  speak: (text: string, options: SpeakOptions) => {
    voice.said.push(text);
    voice.silence = options.silence ?? 0;
    voice.end = () => options.onEnd?.();
    return () => {};
  },
  prepareSpeech: () => {},
  changeRate: () => true,
  whenVoiceFree: () => () => {},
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
