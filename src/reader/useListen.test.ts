import { afterEach, describe, expect, it, vi } from "vitest";
import { showOnPage } from "./paging.ts";
import { useListen } from "./useListen.ts";
import { ensureMounted, pin } from "./mountRegistry.ts";
import { sentencesOf } from "./textRanges.ts";

const hook = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  refs: [] as Array<{ current: unknown }>,
  states: 0,
}));

vi.mock("react", () => ({
  useMemo: (make: () => unknown) => make(),
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void)) => hook.effects.push(effect),
  useRef: (current: unknown) => {
    const ref = { current };
    hook.refs.push(ref);
    return ref;
  },
  useState: (initial: unknown) => [hook.states++ === 0 ? { blockId: "b1", start: 0 } : initial, vi.fn()],
}));
vi.mock("./paging.ts", () => ({ inPages: () => true, showOnPage: vi.fn() }));
vi.mock("./mountRegistry.ts", () => ({
  useMountVersion: () => 0,
  blockElement: () => ({ closest: () => ({ dataset: { chapter: "c1" } }) }),
  ensureMounted: vi.fn(),
  pin: vi.fn(),
}));
vi.mock("./textRanges.ts", () => ({
  sentencesOf: vi.fn(() => [
    { blockId: "b1", start: 0, end: 11, text: "First line." },
    { blockId: "b2", start: 0, end: 12, text: "Second line." },
  ]),
  sentenceIndex: () => 0,
  rangeInBlock: () => ({ getBoundingClientRect: () => ({ top: 100, bottom: 120 }) }),
  setHighlight: vi.fn(),
}));

describe("useListen", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("should timestamp only a real voice-driven page turn", () => {
    vi.stubGlobal("window", { innerHeight: 720 });
    vi.spyOn(performance, "now").mockReturnValue(1234);
    const pageTurn = vi.mocked(showOnPage);

    for (const turned of [false, true]) {
      hook.effects = [];
      hook.refs = [];
      hook.states = 0;
      pageTurn.mockReturnValue(turned);
      useListen([], 1, { coming: false, error: null, open: vi.fn() });
      hook.effects[3]?.();

      expect(pageTurn).toHaveBeenCalled();
      expect(hook.refs[1]?.current).toBe(turned ? 1234 : -Infinity);
    }
  });

  it("should pin listening blocks until the player is released and mount before revealing", () => {
    hook.effects = [];
    hook.refs = [];
    hook.states = 0;
    vi.stubGlobal("window", { innerHeight: 720 });
    const blocks = ["chapter-title-c1", "b1", "chapter-title-c2", "b2"].map((id) => ({ id, type: "heading" as const, text: id, page: 1 }));
    const listen = useListen(blocks, 1, { coming: false, error: null, open: vi.fn() });
    hook.effects[3]?.();
    expect(ensureMounted).toHaveBeenCalledWith("c1", "b1");
    const release = hook.effects[5]?.();
    expect(pin).toHaveBeenLastCalledWith("listen", [
      { chapterId: "c1", blockId: "b1" },
      { chapterId: "c2", blockId: "b2" },
    ]);
    if (release) release();
    expect(pin).toHaveBeenLastCalledWith("listen", []);
    listen.stop();
    expect(pin).toHaveBeenLastCalledWith("listen", []);
  });

  it("should split the page into sentences only once the voice needs them", () => {
    hook.effects = [];
    hook.refs = [];
    hook.states = 1; // the player is closed: no sentence is being read
    vi.mocked(sentencesOf).mockClear();
    // The page waits for the reader's place to rest (to have the voice ready there): that alone splits nothing.
    const page = { setTimeout: () => 0, clearTimeout: () => {}, addEventListener: () => {}, removeEventListener: () => {} };
    vi.stubGlobal("window", page);
    vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} });
    try {
      const listen = useListen([{ id: "b1", type: "paragraph", text: "First line.", page: 1 }], 1, { coming: false, error: null, open: vi.fn() });
      for (const effect of hook.effects) effect();
      expect(sentencesOf).not.toHaveBeenCalled();
      listen.startAt("b1");
      expect(sentencesOf).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
