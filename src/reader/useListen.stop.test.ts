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
const voice = vi.hoisted(() => ({
  said: [] as string[],
  silence: 0,
  end: () => {},
  options: {} as SpeakOptions,
  woken: 0,
  /** How often a sentence was taken from the voice before its end. */
  cuts: 0,
  /** The coming sentences the voice was last told of, how many of them to fetch, and how often reading was ended. */
  named: null as { texts: string[]; fetch: number | undefined } | null,
  ended: 0,
  /** What the voice was asked to have ready before Listen is pressed, each time. */
  warmed: [] as Array<{ texts: string[]; rate: number }>,
}));
/** The block at the reader's eye line, and what waits for the place to rest. */
const view = vi.hoisted(() => ({ block: undefined as { id: string } | undefined, resting: [] as Array<() => void> }));
vi.mock("./useReadingPosition.ts", () => ({ blockAtLine: () => view.block, eyeLine: () => 96 }));
vi.mock("./speech.ts", () => ({
  speak: (text: string, options: SpeakOptions) => {
    voice.said.push(text);
    voice.silence = options.silence ?? 0;
    voice.end = () => options.onEnd?.();
    voice.options = options;
    return () => void voice.cuts++;
  },
  prepareSpeech: (coming: Array<{ text: string }>, fetch?: number) => void (voice.named = { texts: coming.map((one) => one.text), fetch }),
  endSpeech: () => void voice.ended++,
  canWarm: () => true,
  warmSpeech: (texts: string[], rate: number) => (voice.warmed.push({ texts, rate }), true),
  restSound: () => {},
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
  voice.named = null;
  voice.ended = 0;
  voice.warmed = [];
  view.block = undefined;
  view.resting = [];
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} });
  drawn.tops = {};
  page = { blocks: both, next: { coming: false, error: null, open: vi.fn() } };
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("window", {
    innerHeight: 720,
    setTimeout: (run: () => void, ms: number) => (ms === 2000 ? view.resting.push(run) : 0),
    clearTimeout: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  });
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
  vi.mocked(page.next.open).mockClear();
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

it("should stop at once for a question and go on from the beginning of the same sentence, the time asked not counted, unless the reader has used the player meanwhile", () => {
  press(() => listen.startAt("1-b1"));
  press(() => listen.setStopAt(15));
  read(60);
  // Ten seconds into the next sentence, at its second word, the reader asks.
  now += 10_000;
  voice.options.onWord?.(5, 4);
  const before = { cuts: voice.cuts, woken: voice.woken };
  let answered!: (goOn: boolean) => void;
  press(() => (answered = listen.hold()));
  expect(voice.cuts).toBe(before.cuts + 1);
  // In the tap, so that what is said after the question needs none.
  expect(voice.woken).toBe(before.woken + 1);
  // The passage to ask about is the sentence it was stopped in.
  expect(listen).toMatchObject({ active: true, playing: false, stopAt: 14, sentence: { chapterId: "1", blockId: "1-b1", quote: "Last line.", offset: 12 } });

  // An hour of asking and of hearing the answer is no listening.
  now += 60 * 60_000;
  press(() => answered(true));
  expect(voice.said).toEqual(["First line.", "Last line.", "Last line."]);
  expect(voice.options.from).toBe(0);
  read(60);
  expect(voice.said.at(-1)).toBe("Chapter 2");
  expect(listen).toMatchObject({ playing: true, stopAt: 13, stopped: null });

  // A chapter's title is no passage of the book: a question there is about the first sentence under it.
  expect(listen.sentence).toEqual({ chapterId: "2", blockId: "2-b1", quote: "Next one.", offset: 0 });

  // Play meanwhile goes on at once: what was held for is told, and the answer's end starts nothing a second time.
  const taken = vi.fn();
  press(() => (answered = listen.hold(taken)));
  expect(taken).not.toHaveBeenCalled();
  press(() => listen.toggle());
  expect(taken).toHaveBeenCalledTimes(1);
  const said = voice.said.length;
  press(() => answered(true));
  expect(voice.said).toHaveLength(said);
  expect(listen.playing).toBe(true);

  // A second question before the first is answered: the voice goes on after the second, never over it.
  let first!: (goOn: boolean) => void;
  const replaced = vi.fn();
  press(() => (first = listen.hold(replaced)));
  press(() => (answered = listen.hold()));
  expect(replaced).toHaveBeenCalledTimes(1);
  press(() => first(true));
  expect(listen.playing).toBe(false);
  press(() => answered(true));
  expect(listen.playing).toBe(true);

  // Nothing heard or no answer: it waits for Play. And asked while it was paused, it stays paused after the answer.
  press(() => (answered = listen.hold()));
  press(() => answered(false));
  expect(listen.playing).toBe(false);
  press(() => (answered = listen.hold()));
  press(() => answered(true));
  expect(listen.playing).toBe(false);
});

it("should say that the sound was cut off, and go on with the same sentence at Play", () => {
  press(() => listen.startAt("1-b1"));
  press(() => listen.setStopAt(15));
  press(() => voice.options.onCut?.(true));
  expect(listen).toMatchObject({ active: true, playing: false, cut: true });

  // A long call is not listening: it takes nothing off the timer.
  now += 60 * 60_000;
  const woken = voice.woken;
  press(() => listen.toggle());
  expect(voice.woken).toBe(woken + 1);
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

it("should wake the speakers in the reader's tap, name the coming sentences, ask for the next chapter before the voice reaches it, and take the sentences back at Stop", () => {
  page = { blocks: one, next: { coming: true, error: null, open: vi.fn() } };
  draw();
  press(() => listen.startAt("1-b1"));
  // A phone allows sound only from a tap, and the first sentence may be seconds away.
  expect(voice.woken).toBe(1);
  expect(voice.named).toEqual({ texts: ["Last line."], fetch: 1 });
  // One sentence from the chapter's end: the next is asked for now, so its first sentences are made in time.
  expect(page.next.open).toHaveBeenCalledOnce();
  read();
  expect(page.next.open).toHaveBeenCalledOnce();

  press(() => listen.stop());
  expect(voice.ended).toBe(1);
});

it("should have the voice ready from where Listen would start once the place has rested, and not again until it has moved", () => {
  page = { blocks: both, next: { coming: false, error: null, open: vi.fn() } };
  view.block = both.find((block) => block.id === "1-b1");
  drawn.tops = { "1-b1:0": 40, "1-b1:12": 100 };
  draw();
  const rested = () => view.resting.at(-1)?.();
  // The first sentence ends above the reader's eye line: Listen would start at the second.
  rested();
  expect(voice.warmed).toEqual([{ texts: ["Last line.", "Chapter 2", "Next one."], rate: 1 }]);
  rested();
  expect(voice.warmed).toHaveLength(1);

  drawn.tops = { "1-b1:0": 100, "1-b1:12": 400 };
  now += 10_000;
  rested();
  expect(voice.warmed.at(-1)?.texts).toEqual(["First line.", "Last line.", "Chapter 2"]);

  // Nothing while the voice reads, and nothing in a tab nobody sees.
  const before = view.resting.length;
  press(() => listen.startAt("1-b1"));
  expect(view.resting).toHaveLength(before);
  // Paused is still being read: what was made ready for Play is not given up for another place.
  press(() => listen.toggle());
  expect(view.resting).toHaveLength(before);
  press(() => listen.stop());
  now += 10_000;
  vi.stubGlobal("document", { visibilityState: "hidden", addEventListener: () => {}, removeEventListener: () => {} });
  drawn.tops = { "1-b1:0": 40, "1-b1:12": 100 };
  rested();
  expect(voice.warmed).toHaveLength(2);
});
