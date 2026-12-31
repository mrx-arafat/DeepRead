import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block, BookDetail, Chapter } from "../../shared/types.ts";
import { api } from "../api.ts";
import { refreshDeviceTier } from "../deviceTier.ts";
import { markStoredCopy } from "../offline/bookStore.ts";
import { registerWindow } from "./mountRegistry.ts";
import { resetPlaces } from "./placeStore.ts";
import { blockAtLine, blockAtTop, detourIn, interpolatedOffset, keepingLine, placeIn, useReadingPosition } from "./useReadingPosition.ts";

const hooks = vi.hoisted(() => ({
  refs: [] as Array<{ current: unknown }>, states: [] as unknown[], effects: [] as Array<{ dependencies?: unknown[]; effect: () => void | (() => void); cleanup?: () => void; changed: boolean; layout: boolean }>,
  refAt: 0, stateAt: 0, effectAt: 0,
  pages: false, footTop: 800,
  navigate: vi.fn(),
}));
vi.mock("react", () => {
  const effect = (callback: () => void | (() => void), dependencies?: unknown[], layout = false) => {
    const index = hooks.effectAt++;
    const previous = hooks.effects[index];
    const changed = !previous || !dependencies || dependencies.some((value, at) => !Object.is(value, previous.dependencies?.[at]));
    hooks.effects[index] = { ...previous, effect: callback, dependencies, changed, layout };
  };
  return {
    useRef: (initial: unknown) => hooks.refs[hooks.refAt++] ?? (hooks.refs[hooks.refAt - 1] = { current: initial }),
    useState: (initial: unknown) => {
      const index = hooks.stateAt++;
      if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? initial() : initial;
      return [hooks.states[index], (value: unknown) => { hooks.states[index] = typeof value === "function" ? value(hooks.states[index]) : value; }];
    },
    useCallback: (callback: unknown) => callback,
    useEffect: (callback: () => void | (() => void), dependencies?: unknown[]) => effect(callback, dependencies),
    useLayoutEffect: (callback: () => void | (() => void), dependencies?: unknown[]) => effect(callback, dependencies, true),
  };
});
vi.mock("wouter", () => ({ useLocation: () => ["/book/book/c1", hooks.navigate] }));
vi.mock("react-dom", () => ({ flushSync: (change: () => void) => change() }));
vi.mock("wouter/use-browser-location", () => ({ useHistoryState: () => history.state }));
vi.mock("../api.ts", () => ({ api: { saveProgress: vi.fn().mockResolvedValue({}) }, ofAnotherReader: () => false }));
vi.mock("./paging.ts", () => ({ inPages: () => hooks.pages, pageFrame: () => ({ top: 50, bottom: 750 }), footTop: () => hooks.footTop }));

describe("interpolatedOffset", () => {
  it("takes the share of the block that lies above the eye line, and the ends for a block wholly on one side", () => {
    expect(interpolatedOffset(600, -50, 550, 96)).toBe(146);
    expect(interpolatedOffset(1000, 0, 1000, 333.7)).toBe(333);
    expect(interpolatedOffset(600, 200, 800, 96)).toBe(0);
    expect(interpolatedOffset(600, 200, 200, 96)).toBe(0);
    expect(interpolatedOffset(600, -700, 50, 96)).toBe(600);
  });
});

describe("placeIn", () => {
  it("should read the place kept with a page of history, alongside whatever else is there", () => {
    expect(placeIn({ other: 1, place: { chapterId: "c7", blockId: "c7-b6", offset: 569 } })).toEqual({
      chapterId: "c7",
      blockId: "c7-b6",
      offset: 569,
    });
  });

  it("should ignore a page of history with no place, or one written by something else", () => {
    expect(placeIn(null)).toBeNull();
    expect(placeIn("c7")).toBeNull();
    expect(placeIn({ place: "c7-b6" })).toBeNull();
    expect(placeIn({ place: { chapterId: "c7", blockId: "c7-b6" } })).toBeNull();
    expect(placeIn({ place: { chapterId: "c7", blockId: 6, offset: 0 } })).toBeNull();
    for (const offset of [-1, NaN, Infinity, 0.5]) expect(placeIn({ place: { chapterId: "c7", blockId: "c7-b6", offset } })).toBeNull();
  });
});

const returnTo = { chapterId: "c1", blockId: "return", offset: 80 };
const source = { chapterId: "c1", blockId: "source", offset: 0 };
const detourState = () => ({ place: source, readingDetour: { bookId: "book", returnTo } });

describe("reading detour history", () => {
  it("should validate the return position and keep detours scoped to their book", () => {
    expect(detourIn(detourState(), "book")).toEqual({ bookId: "book", returnTo });
    expect(detourIn(detourState(), "other")).toBeNull();
    expect(detourIn({ readingDetour: { bookId: "book", returnTo: { ...returnTo, offset: Infinity } } }, "book")).toBeNull();
    expect(detourIn({ readingDetour: { bookId: "book", returnTo: { ...returnTo, blockId: "" } } }, "book")).toBeNull();
  });

  it("should keep how the page stood when it was left, and nothing that is not a sound measure of it", () => {
    const stand = { above: 12, width: 1000, size: "20px" };
    expect(detourIn({ readingDetour: { bookId: "book", returnTo, stand } }, "book")).toEqual({ bookId: "book", returnTo, stand });
    // Under the eye line too: the first line of a paragraph, with the gap over it at the reader's eyes.
    expect(detourIn({ readingDetour: { bookId: "book", returnTo, stand: { ...stand, above: -24 } } }, "book")?.stand?.above).toBe(-24);
    for (const bad of [{ ...stand, above: 4000 }, { ...stand, above: Infinity }, { ...stand, width: "wide" }, { above: 12 }, "12"]) {
      expect(detourIn({ readingDetour: { bookId: "book", returnTo, stand: bad } }, "book")).toEqual({ bookId: "book", returnTo });
    }
  });
});

function reader(initialState: unknown = detourState()) {
  let scrollY = 0;
  let characterMeasurements = 0;
  let columns = 20;
  // Where scrollIntoView leaves a block: the page's scroll-padding-top (on a phone, a line below the eye line).
  let scrollPadding = 96;
  // The window's width and the size the book's text is set in.
  let width = 1000;
  let textSize = "20px";
  // The closing heading of the book, when it is on the page.
  let bookEnd: { getBoundingClientRect: () => { bottom: number } } | null = null;
  const windowEvents = new EventTarget();
  const documentEvents = new EventTarget();
  class FakeText {
    data = "a".repeat(600);
    length = this.data.length;
    block: FakeBlock;
    constructor(block: FakeBlock) { this.block = block; }
  }
  class FakeBlock {
    dataset: { block: string; charsBefore?: string };
    firstChild = new FakeText(this);
    textContent = this.firstChild.data;
    focus = vi.fn();
    isConnected = true;
    top: number;
    chapterId: string;
    rowTrailing = 0;
    constructor(id: string, top: number, chapterId = "c1") { this.dataset = { block: id }; this.top = top; this.chapterId = chapterId; }
    getBoundingClientRect() { return { top: this.top - scrollY, bottom: this.top + Math.ceil(600 / columns) * 20 - scrollY }; }
    closest(selector: string) { return selector === ".row" ? this.rowTrailing ? { getBoundingClientRect: () => ({ ...this.getBoundingClientRect(), bottom: this.getBoundingClientRect().bottom + this.rowTrailing }) } : this : chapters.find((chapter) => chapter.dataset.chapter === this.chapterId); }
    scrollIntoView() { scrollY = this.top - (hooks.pages ? 50 : scrollPadding); }
  }
  const sourceBlock = new FakeBlock("source", 1000);
  const returnBlock = new FakeBlock("return", 2000);
  let blocks = [sourceBlock, returnBlock];
  const section = (id: string) => ({ dataset: { chapter: id } as { chapter: string; chars?: string; lastBlock?: string }, lastElementChild: { getBoundingClientRect: () => ({ bottom: 3000 - scrollY }) }, querySelectorAll: (selector: string) => selector === "[data-block]" ? blocks.filter((block) => block.chapterId === id) : selector === ".text-chunk" ? chunks : [], querySelector: () => blocks.find((block) => block.chapterId === id) });
  let chapters = [section("c1")];
  let chunks: Array<{ dataset?: { placeholder?: string }; getBoundingClientRect: () => { height: number; bottom: number }; querySelectorAll: ReturnType<typeof vi.fn> }> = [];
  const historyMock = { state: initialState, scrollRestoration: "auto", replaceState: (state: unknown) => { historyMock.state = state; } };
  vi.stubGlobal("history", historyMock);
  // The device's own storage, where the place is kept before it is sent (placeStore.ts).
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, String(value)),
    removeItem: (key: string) => void storage.delete(key),
  });
  vi.stubGlobal("Text", FakeText);
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("window", {
    get scrollY() { return scrollY; }, innerHeight: 800, get innerWidth() { return width; },
    scrollBy: (left: number | { top: number }, top?: number) => { scrollY += typeof left === "number" ? top ?? 0 : left.top; },
    scrollTo: ({ top }: { top: number }) => { scrollY = top; },
    setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout,
    addEventListener: windowEvents.addEventListener.bind(windowEvents), removeEventListener: windowEvents.removeEventListener.bind(windowEvents),
  });
  vi.stubGlobal("getComputedStyle", () => ({ fontSize: textSize }));
  let visibilityState = "visible";
  vi.stubGlobal("document", {
    get visibilityState() { return visibilityState; },
    getElementById: () => null,
    querySelectorAll: (selector: string) => selector === "[data-chapter]" ? chapters : [],
    querySelector: (selector: string) => selector === "#book-end-title" ? bookEnd : selector.startsWith("[data-block=") ? blocks.find((block) => selector.includes(`"${block.dataset.block}"`)) ?? null : selector.startsWith("[data-chapter=") ? chapters.find((chapter) => selector.includes(`"${chapter.dataset.chapter}"`)) ?? null : null,
    addEventListener: documentEvents.addEventListener.bind(documentEvents), removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
    createRange: () => {
      let text: FakeText;
      let offset = 0;
      return { setStart: (node: FakeText, at: number) => { text = node; offset = at; }, setEnd: () => {}, getBoundingClientRect: () => { characterMeasurements++; return { top: text.block.top + Math.floor(offset / columns) * 20 - scrollY, bottom: text.block.top + Math.floor(offset / columns) * 20 + 20 - scrollY }; } };
    },
  });
  hooks.navigate.mockImplementation((_url: string, options: { state?: unknown } = {}) => { historyMock.state = options.state ?? null; });
  const chapter: Chapter = { id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [] };
  const book: BookDetail = { id: "book", title: "Book", author: null, pageCount: 2, chapterCount: 2, wordCount: 200, addedAt: "", hasCover: false, readingStatus: "reading", warnings: [], chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, wordCount: 100 }, { id: "c2", title: "Two", startPage: 2, endPage: 2, wordCount: 100 }], progress: { ...returnTo, updatedAt: "", chapterTitle: "One", percent: 30 } };
  const render = (start: Chapter | undefined = chapter, chapterId = start?.id ?? "c1") => {
    hooks.refAt = hooks.stateAt = hooks.effectAt = 0;
    const position = useReadingPosition("book", chapterId, book, start);
    for (const effect of [...hooks.effects].sort((a, b) => Number(b.layout) - Number(a.layout))) {
      if (!effect.changed) continue;
      effect.cleanup?.();
      effect.cleanup = effect.effect() || undefined;
      effect.changed = false;
    }
    return position;
  };
  return { render, book, chapter, sourceBlock, returnBlock, article: chapters[0]!,
    characterMeasurements: () => characterMeasurements,
    enableChunks: () => {
      chunks = blocks.map((block) => ({ getBoundingClientRect: () => ({ height: 600, bottom: block.top + 600 - scrollY }), querySelectorAll: vi.fn(() => [block]) }));
      return chunks;
    },
    resize: (width: number) => { columns = width; windowEvents.dispatchEvent(new Event("resize")); },
    layout: (wide: number, size: string) => { width = wide; textSize = size; },
    scroll: (to: number) => { scrollY = to; windowEvents.dispatchEvent(new Event("scroll")); },
    storage,
    online: () => windowEvents.dispatchEvent(new Event("online")),
    show: () => { visibilityState = "visible"; documentEvents.dispatchEvent(new Event("visibilitychange")); },
    hide: () => { visibilityState = "hidden"; documentEvents.dispatchEvent(new Event("visibilitychange")); },
    leave: () => windowEvents.dispatchEvent(new Event("pagehide")),
    // As React does: layout effects' cleanups first, while the page still holds the text, then the others'.
    unmount: () => [...hooks.effects].sort((a, b) => Number(b.layout) - Number(a.layout)).forEach((effect) => effect.cleanup?.()),
    setScrollPadding: (top: number) => { scrollPadding = top; },
    showBookEnd: (bottom: number) => { bookEnd = { getBoundingClientRect: () => ({ bottom }) }; },
    missingReturn: () => { blocks = [sourceBlock]; },
    hideSource: () => { blocks = [returnBlock]; },
    mountReturn: () => { blocks = [sourceBlock, returnBlock]; return true; },
    showReturnChapter: () => { blocks = [returnBlock]; chapters = [section("c2")]; },
    showSourceChapter: () => { blocks = [sourceBlock]; chapters = [section("c1")]; },
    showBothChapters: () => { blocks = [sourceBlock, returnBlock]; chapters = [section("c1"), section("c2")]; },
    clearChapters: () => { blocks = []; chapters = []; },
    clearText: () => { blocks = []; },
    wheel: () => windowEvents.dispatchEvent(new Event("wheel")),
    /** The browser's Back: its page of history is in place before anything on this page hears of it. */
    back: (state: unknown, pathname: string) => {
      historyMock.state = state;
      vi.stubGlobal("location", { pathname, hash: "" });
      windowEvents.dispatchEvent(new Event("popstate"));
    },
    lineOnScreen: (block: FakeBlock, offset: number) => block.top + Math.floor(offset / columns) * 20 - scrollY,
    currentOffset: () => Math.max(0, Math.floor((scrollY + (hooks.pages ? 52 : 96) - returnBlock.top) / 20) * columns),
  };
}

describe("useReadingPosition detours", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hooks.refs = []; hooks.states = []; hooks.effects = []; hooks.pages = false; hooks.footTop = 800;
    hooks.navigate.mockReset();
    vi.mocked(api.saveProgress).mockClear();
    resetPlaces();
  });
  afterEach(() => { refreshDeviceTier({ override: "auto" }); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("measures the logical character only once per scroll progress update", () => {
    const page = reader({ place: source });
    page.render();
    page.scroll(2050);
    const before = page.characterMeasurements();
    vi.advanceTimersByTime(150);
    expect(page.characterMeasurements() - before).toBeLessThanOrEqual(10);
  });

  it("uses full-chapter character metadata when earlier text is unmounted", () => {
    const page = reader({ place: returnTo });
    page.article.dataset.chars = "2400";
    page.returnBlock.dataset.charsBefore = "1800";
    page.hideSource();
    page.render();
    // Chapter one is half the book: (1800 + 80) / 2400 * 50 rounds to 39%.
    expect(page.render().percent).toBe(39);
  });

  it.each(["open", "return"])("mounts an evicted block before measuring a saved %s", (action) => {
    const page = reader(action === "open" ? { place: returnTo } : detourState());
    page.missingReturn();
    const unregister = registerWindow("c1", (blockId) => blockId === "return" && page.mountReturn());
    try {
      const position = page.render();
      if (action === "return") position.returnToPlace();
      expect(page.currentOffset()).toBe(80);
      expect(placeIn(history.state)).toEqual(returnTo);
    } finally {
      page.unmount();
      unregister();
    }
  });

  it("waits for the low-tier measurement delay after scrolling", () => {
    const page = reader({ place: source });
    refreshDeviceTier({ override: "on" });
    page.render();
    page.scroll(2050);
    const before = page.characterMeasurements();
    vi.advanceTimersByTime(249);
    expect(page.characterMeasurements()).toBe(before);
    vi.advanceTimersByTime(1);
    expect(page.characterMeasurements()).toBeGreaterThan(before);
  });

  describe("a place the server never got", () => {
    const KEY = "deepread.place::book";
    const sent = () => vi.mocked(api.saveProgress).mock.calls.map((call) => call.slice(1));

    it("is kept on the device and sent again when the network returns, not dropped", async () => {
      vi.mocked(api.saveProgress).mockRejectedValueOnce(new Error("offline"));
      const page = reader({ place: source });
      page.render();
      page.scroll(2050);
      await vi.advanceTimersByTimeAsync(1300);
      expect(sent()).toEqual([["c1", "return", 140]]);
      expect(JSON.parse(page.storage.get(KEY)!)).toMatchObject({ chapterId: "c1", blockId: "return", offset: 140, synced: false });
      // The reader has not moved, so there is no new place to send: the same one must go again.
      page.online();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent()).toEqual([["c1", "return", 140], ["c1", "return", 140]]);
      expect(JSON.parse(page.storage.get(KEY)!).synced).toBe(true);
      // And once the server has it, coming back to the page sends nothing.
      page.hide();
      page.show();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent()).toHaveLength(2);
    });

    it("opens the book there, over the server's older place, and sends it", async () => {
      const page = reader({});
      page.storage.set(KEY, JSON.stringify({ chapterId: "c1", blockId: "return", offset: 240, at: Date.now(), synced: false }));
      page.render();
      await vi.advanceTimersByTimeAsync(0);
      // The server's place is `return` at 80 (the line at 1984); the device's, a good deal further on, is the one at 2144.
      expect(window.scrollY).toBe(2144);
      expect(sent()).toEqual([["c1", "return", 240]]);
    });

    it("lets go of it when another device saved a good while later, and opens at the server's place", async () => {
      const page = reader({});
      page.book.progress!.updatedAt = new Date(Date.now() + 10 * 60_000).toISOString();
      page.storage.set(KEY, JSON.stringify({ chapterId: "c1", blockId: "return", offset: 240, at: Date.now(), synced: false }));
      page.render();
      await vi.advanceTimersByTimeAsync(0);
      expect(window.scrollY).toBe(1984);
      expect(page.storage.has(KEY)).toBe(false);
      expect(sent()).toEqual([]);
    });
  });

  describe("a book opened from the copy kept on this device", () => {
    const sent = () => vi.mocked(api.saveProgress).mock.calls.map((call) => call.slice(1));

    it("saves no place until the reader moves, as the server may have a later one", async () => {
      const page = reader({});
      markStoredCopy(page.book);
      page.render();
      expect(window.scrollY).toBe(1984);
      page.scroll(1984);
      await vi.advanceTimersByTimeAsync(3000);
      page.hide();
      page.leave();
      expect(sent()).toEqual([]);
      page.show();
      page.scroll(2050);
      await vi.advanceTimersByTimeAsync(1300);
      expect(sent()).toEqual([["c1", "return", 140]]);
    });

    it("saves nothing when it is closed where it opened, nor when it opened at a chapter with no place in it", async () => {
      for (const missing of [false, true]) {
        hooks.refs = []; hooks.states = []; hooks.effects = [];
        const page = reader({});
        if (missing) page.book.progress = null;
        markStoredCopy(page.book);
        page.render();
        await vi.advanceTimersByTimeAsync(3000);
        page.unmount();
        expect(sent()).toEqual([]);
      }
    });
  });

  it("measures no character ranges while the page moves, and the exact line once it stops", () => {
    const page = reader({ place: source });
    page.render();
    page.scroll(2050);
    vi.advanceTimersByTime(100);
    // Still moving: the tick (150ms after the first scroll) will run, but the settle waits again from here.
    page.scroll(2050);
    const before = page.characterMeasurements();
    vi.advanceTimersByTime(100);
    expect(page.characterMeasurements()).toBe(before);
    vi.advanceTimersByTime(100);
    expect(page.characterMeasurements()).toBeGreaterThan(before);
  });

  it("saves a page left in the middle of a scroll at the exact line, not the latest tick's estimate", () => {
    const page = reader({ place: source });
    page.render();
    page.scroll(2050);
    vi.advanceTimersByTime(100);
    page.scroll(2050);
    vi.advanceTimersByTime(100);
    vi.mocked(api.saveProgress).mockClear();
    page.unmount();
    // The block spans -50..550 on screen with the eye line at 96: the tick estimated 146 characters above it, but the
    // line crossing it is the eighth, which starts at character 140.
    expect(api.saveProgress).toHaveBeenCalledWith("book", "c1", "return", 140);
  });

  it("saves the place a page was scrolled to when it is left before the next tick", () => {
    const page = reader({ place: source });
    page.render();
    page.scroll(2050);
    vi.advanceTimersByTime(2000);
    page.scroll(2250);
    vi.mocked(api.saveProgress).mockClear();
    page.unmount();
    expect(api.saveProgress).toHaveBeenCalledWith("book", "c1", "return", 340);
  });

  it("reopens with the saved line on the eye line where scroll padding is lower, and saves it unchanged", () => {
    const page = reader(null);
    // A phone: scroll-padding-top under the taller bar is a line and a half below the eye line. Landing the saved
    // line there put the line above it on the eye line, which was saved, one line earlier on every reopening.
    page.setScrollPadding(128);
    page.render();
    expect(page.currentOffset()).toBe(80);
    page.unmount();
    expect(api.saveProgress).toHaveBeenCalledWith("book", "c1", "return", 80);
  });

  it("shows the saved place's percent from the first render while its chapter opens, and another chapter's start", () => {
    expect(reader(null).render(undefined).percent).toBe(30);
    hooks.refs = []; hooks.states = []; hooks.effects = [];
    // No chapter in the URL yet: the book continues at the saved place.
    expect(reader(null).render(undefined, null as unknown as string).percent).toBe(30);
    hooks.refs = []; hooks.states = []; hooks.effects = [];
    expect(reader(null).render(undefined, "c2").percent).toBe(50);
  });

  it("keeps the end of the text as the place once the book's end is in view, so the shelf says 100% as the top bar does", () => {
    const page = reader(null);
    page.article.dataset.lastBlock = "return";
    page.render();
    page.showBookEnd(700);
    page.scroll(2050);
    vi.advanceTimersByTime(2000);
    expect(page.render().percent).toBe(100);
    expect(api.saveProgress).toHaveBeenLastCalledWith("book", "c1", "return", 600);
    expect(placeIn(history.state)).toEqual({ chapterId: "c1", blockId: "return", offset: 600 });
  });

  it("keeps the previous reading place when the eye line enters a placeholder", () => {
    const page = reader({ place: source });
    page.render();
    const chunks = page.enableChunks();
    chunks[0]!.dataset = { placeholder: "" };
    chunks[0]!.querySelectorAll.mockReturnValue([]);
    page.scroll(1100);
    expect(blockAtTop()).toBeNull();
    vi.advanceTimersByTime(2000);
    expect(placeIn(history.state)).toEqual(source);
    expect(api.saveProgress).toHaveBeenCalledWith("book", "c1", "source", 0);
  });

  it("uses the article's last block when Stay Here is past the mounted text", () => {
    const page = reader();
    page.article.dataset.lastBlock = "source";
    const position = page.render();
    page.scroll(3500);
    position.stayHere();
    expect(placeIn(history.state)).toEqual({ ...source, offset: 600 });
  });

  it("keeps exact source-end progress while reading a translation without character-range probes", () => {
    const page = reader({ place: source });
    page.render();
    page.returnBlock.rowTrailing = 400;
    page.scroll(2550);
    const before = page.characterMeasurements();
    vi.advanceTimersByTime(300);
    expect(page.characterMeasurements() - before).toBe(0);
    expect(placeIn(history.state)).toEqual({ chapterId: "c1", blockId: "return", offset: 600 });
  });

  it("uses chunk bounds without measuring descendants of distant text", () => {
    const page = reader({ place: source });
    page.render();
    const chunks = page.enableChunks();
    const sourceGeometry = vi.spyOn(page.sourceBlock, "getBoundingClientRect");
    page.scroll(2050);
    vi.advanceTimersByTime(150);
    expect(chunks[0]!.querySelectorAll).not.toHaveBeenCalled();
    expect(chunks[1]!.querySelectorAll).toHaveBeenCalledWith("[data-block]");
    expect(sourceGeometry).not.toHaveBeenCalled();
  });

  it("keeps progress at the next source text when a chunk ends in figures", () => {
    const page = reader({ place: source });
    page.render();
    const chunks = page.enableChunks();
    chunks[0]!.getBoundingClientRect = () => ({ height: 1300, bottom: 2300 - window.scrollY });
    page.scroll(1750);
    vi.advanceTimersByTime(300);
    expect(placeIn(history.state)).toEqual({ chapterId: "c1", blockId: "return", offset: 0 });
  });

  it("finds the next source after figure-only chunks without measuring distant text", () => {
    const page = reader({ place: source });
    page.render();
    const chunks = page.enableChunks();
    chunks.splice(1, 0, {
      getBoundingClientRect: () => ({ height: 350, bottom: 1950 - window.scrollY }),
      querySelectorAll: vi.fn(() => []),
    });
    const sourceGeometry = vi.spyOn(page.sourceBlock, "getBoundingClientRect");
    const nextGeometry = vi.spyOn(page.returnBlock, "getBoundingClientRect");
    page.scroll(1750);
    expect(blockAtTop()).toBe(page.returnBlock);
    expect(sourceGeometry).not.toHaveBeenCalled();
    expect(nextGeometry).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(placeIn(history.state)).toEqual({ chapterId: "c1", blockId: "return", offset: 0 });
    expect(sourceGeometry).not.toHaveBeenCalled();
  });

  it("does not fall back to distant text in trailing figures or beyond the final chunk", () => {
    const page = reader({ place: source });
    page.render();
    const chunks = page.enableChunks();
    chunks.push({
      getBoundingClientRect: () => ({ height: 400, bottom: 3000 - window.scrollY }),
      querySelectorAll: vi.fn(() => []),
    });
    const sourceGeometry = vi.spyOn(page.sourceBlock, "getBoundingClientRect");
    const lastGeometry = vi.spyOn(page.returnBlock, "getBoundingClientRect");
    page.scroll(2750);
    expect(blockAtTop()).toBeNull();
    page.scroll(3100);
    expect(blockAtTop()).toBeNull();
    expect(sourceGeometry).not.toHaveBeenCalled();
    expect(lastGeometry).not.toHaveBeenCalled();
  });

  it("does not rescan distant source text on repeated progress updates", () => {
    const page = reader({ place: source });
    const sourceText = vi.fn(() => page.sourceBlock.firstChild.data);
    Object.defineProperty(page.sourceBlock, "textContent", { get: sourceText });
    page.render();
    sourceText.mockClear();
    page.scroll(2050); vi.advanceTimersByTime(150);
    page.scroll(2070); vi.advanceTimersByTime(150);
    expect(sourceText).not.toHaveBeenCalled();
  });

  it("should keep the same reading line when switching from Scroll to Pages", () => {
    const page = reader({ place: source });
    page.scroll(2000 + 4 * 20 - 96);
    expect(page.currentOffset()).toBe(80);
    keepingLine(() => { hooks.pages = true; });
    expect(page.currentOffset()).toBe(80);
  });

  it.each([0, 300])("keeps the logical offset across text-size taps with a %s px placeholder correction", (correction) => {
    const page = reader({ place: source });
    page.scroll(2000 + 4 * 20 - 96);
    keepingLine(() => page.resize(13));
    // A placeholder grows above the reader; its scroll correction keeps the visible line still.
    page.sourceBlock.top += correction;
    page.returnBlock.top += correction;
    page.scroll(window.scrollY + correction);
    keepingLine(() => page.resize(10));
    expect(page.currentOffset()).toBe(80);
    // Actual reader scrolling must invalidate the remembered offset.
    page.scroll(window.scrollY + 40);
    keepingLine(() => page.resize(20));
    expect(page.currentOffset()).toBe(100);
  });

  it("should suppress debounced, hidden, pagehide, cleanup and reload progress saves during a detour", () => {
    const page = reader();
    expect(page.render().detour).toEqual({ bookId: "book", returnTo });
    page.scroll(1100);
    vi.advanceTimersByTime(2000);
    page.hide(); page.leave(); page.unmount();
    expect(api.saveProgress).not.toHaveBeenCalled();
    expect(detourIn(history.state, "book")?.returnTo).toEqual(returnTo);
    hooks.refs = []; hooks.states = []; hooks.effects = [];
    page.render();
    vi.advanceTimersByTime(2000);
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it.each([false, true])("should return to the logical offset after reflow in Pages=%s before resuming saves", (pages) => {
    hooks.pages = pages;
    const page = reader();
    page.render();
    page.resize(10);
    page.render().returnToPlace();
    page.render();
    vi.advanceTimersByTime(2000);
    expect(page.currentOffset()).toBe(80);
    expect(page.returnBlock.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(placeIn(history.state)).toEqual(returnTo);
    expect(page.render().detour).toBeNull();
    expect(api.saveProgress).not.toHaveBeenCalled();
    page.scroll(window.scrollY + 40);
    vi.advanceTimersByTime(2000);
    expect(api.saveProgress).toHaveBeenLastCalledWith("book", "c1", "return", 100);
  });

  it("should adopt the current source position only when Stay Here is chosen", () => {
    const page = reader();
    page.render();
    page.render().stayHere();
    page.render();
    vi.advanceTimersByTime(2000);
    expect(page.render().detour).toBeNull();
    expect(api.saveProgress).toHaveBeenCalledWith("book", "c1", "source", 0);
  });

  it("should adopt the last rendered text block's end when Stay Here is chosen past the chapter text", () => {
    const page = reader();
    const position = page.render();
    page.scroll(3500);
    position.stayHere();
    expect(page.render().detour).toBeNull();
    expect(api.saveProgress).toHaveBeenCalledWith("book", "c1", "return", 600);
    expect(placeIn(history.state)).toEqual({ chapterId: "c1", blockId: "return", offset: 600 });
  });

  it("should explain how to recover when Stay Here is chosen before any chapter is rendered", () => {
    const page = reader();
    page.clearChapters();
    page.render();
    page.render().stayHere();
    const position = page.render();
    expect(position.detour).not.toBeNull();
    expect(position.detourError).toContain("chapter");
    expect(position.detourError).toContain("Try again in a moment, or go back.");
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it("should keep saves suspended when the return anchor is missing", () => {
    const page = reader();
    page.missingReturn();
    page.render();
    page.render().returnToPlace();
    const position = page.render();
    vi.advanceTimersByTime(2000);
    page.hide(); page.leave();
    expect(position.detour).not.toBeNull();
    expect(position.detourError).toContain("Your saved place could not be found.");
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it("should retain ordinary chapter navigation saving without a detour", () => {
    const page = reader({ place: source });
    page.render();
    vi.advanceTimersByTime(2000);
    expect(api.saveProgress).toHaveBeenCalledWith("book", "c1", "source", 0);
  });

  it("should protect an in-place source visit from a normal reading timer and cleanup already waiting", () => {
    const page = reader({ place: returnTo });
    page.render();
    history.replaceState(detourState(), "");
    page.render();
    vi.advanceTimersByTime(2000);
    page.hide(); page.leave();
    expect(api.saveProgress).not.toHaveBeenCalled();
    expect(page.render().detour?.returnTo).toEqual(returnTo);
  });

  it.each([
    // The line the reader was on began 16 px above the eye line.
    [980, 60, 16],
    // The gap over the paragraph was at the reader's eyes: its first line stood 24 px under the eye line.
    [880, 0, -24],
  ])("should visit a search result without overwriting the place the reader came from (page left at %s)", (left, offset, above) => {
    const page = reader({ place: source });
    const position = page.render();
    page.scroll(left);
    expect(position.visitPlace(returnTo)).toBe(true);
    expect(hooks.navigate).toHaveBeenCalledWith("/book/book/c1", expect.objectContaining({
      state: expect.objectContaining({
        place: returnTo,
        // How the page stood is kept with the way back, not in the place.
        readingDetour: { bookId: "book", returnTo: { chapterId: "c1", blockId: "source", offset }, stand: { above, width: 1000, size: "20px" } },
      }),
    }));
    expect(page.returnBlock.focus).toHaveBeenCalledWith({ preventScroll: true });
    page.render();
    vi.advanceTimersByTime(2000);
    page.hide(); page.leave(); page.unmount();
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it.each([
    ["exactly where it stood, the line partly past the reader's eyes", 12, 1000, "20px", 84],
    ["exactly where it stood, the gap over the line at the reader's eyes", -7.5, 1000, "20px", 103.5],
    ["at the start of the line in a window of another width", 12, 700, "20px", 96],
    ["at the start of the line with text of another size", 12, 1000, "24px", 96],
  ])("should come back from a visit to another chapter %s", (_how, above, wide, size, top) => {
    const elsewhere = { ...returnTo, chapterId: "c2" };
    const page = reader({ place: source, readingDetour: { bookId: "book", returnTo: elsewhere, stand: { above, width: 1000, size: "20px" } } });
    page.returnBlock.chapterId = "c2";
    page.missingReturn();
    page.layout(wide, size);
    page.render();
    page.render().returnToPlace();
    page.showReturnChapter();
    const back = { ...page.chapter, id: "c2" };
    page.render(back, "c2");
    page.render(back, "c2");
    expect(page.lineOnScreen(page.returnBlock, 80)).toBe(top);
    // A window that only grows taller, as a phone's bar slides away, leaves the page as it stands.
    page.resize(20);
    expect(page.lineOnScreen(page.returnBlock, 80)).toBe(top);
    // The place that is saved is still where that line begins.
    expect(placeIn(history.state)).toEqual(elsewhere);
    vi.advanceTimersByTime(2000);
    expect(page.lineOnScreen(page.returnBlock, 80)).toBe(top);
  });

  it("should open a search result in another chapter and retain the original return place across further visits", () => {
    const elsewhere = { chapterId: "c2", blockId: "return", offset: 80 };
    const page = reader({ place: source });
    page.returnBlock.chapterId = "c2";
    page.missingReturn();
    page.render();
    page.scroll(980);
    expect(page.render().visitPlace(elsewhere)).toBe(true);
    expect(detourIn(history.state, "book")?.returnTo).toEqual({ chapterId: "c1", blockId: "source", offset: 60 });
    page.showReturnChapter();
    const secondChapter = { ...page.chapter, id: "c2" };
    page.render(secondChapter, "c2");
    // Under the reader's line (96), with a fifth of the window above it for the words that lead up to it.
    expect(page.lineOnScreen(page.returnBlock, 80)).toBe(96 + 141);
    expect(page.render(secondChapter, "c2").visitPlace({ ...elsewhere, offset: 120 })).toBe(true);
    expect(detourIn(history.state, "book")?.returnTo).toEqual({ chapterId: "c1", blockId: "source", offset: 60 });
    vi.advanceTimersByTime(2000);
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it.each([false, true])("should go to a passage in another chapter once its text is there, unless the reader moves on first (%s)", (moves) => {
    const page = reader({ place: source });
    page.returnBlock.chapterId = "c2";
    page.missingReturn();
    page.render();
    page.scroll(980);
    page.render().visitPlace({ chapterId: "c2", blockId: "return", offset: 80 });
    page.clearChapters();
    page.render(undefined, "c2");
    page.showReturnChapter();
    page.clearText();
    page.render({ ...page.chapter, id: "c2" });
    // The page also scrolls by itself, as the last chapter leaves it or a page is snapped to its lines.
    if (moves) page.wheel();
    page.scroll(700);
    page.showReturnChapter();
    vi.advanceTimersByTime(60);
    expect(page.lineOnScreen(page.returnBlock, 80)).toBe(moves ? 2080 - 700 : 96 + 141);
  });

  it("should stay at a passage in another chapter already on the page, once the text the reader left is there again", () => {
    const page = reader({ place: source });
    page.returnBlock.chapterId = "c2";
    page.showBothChapters();
    page.render();
    page.scroll(980);
    vi.advanceTimersByTime(2000);
    page.render().visitPlace({ chapterId: "c2", blockId: "return", offset: 80 });
    page.hideSource();
    page.render(undefined, "c2");
    page.showBothChapters();
    vi.advanceTimersByTime(60);
    expect(page.lineOnScreen(page.returnBlock, 80)).toBe(96 + 141);
  });

  it("should land a found passage above a search bar that takes most of a short window", () => {
    hooks.footTop = 165;
    const page = reader({ place: returnTo });
    page.render().visitPlace({ chapterId: "c1", blockId: "source", offset: 0 });
    expect(page.lineOnScreen(page.sourceBlock, 0) + 28).toBeLessThan(165);
  });

  it("should leave reading progress untouched when a search result cannot be opened", () => {
    const page = reader({ place: source });
    page.clearChapters();
    page.render();
    expect(page.render().visitPlace(returnTo)).toBe(false);
    expect(page.render().detourError).toContain("passage");
    expect(hooks.navigate).not.toHaveBeenCalled();
    expect(detourIn(history.state, "book")).toBeNull();
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it.each([false, true])("should wait for a different chapter's return anchor before clearing the detour or saving in Pages=%s", (pages) => {
    hooks.pages = pages;
    const elsewhere = { ...returnTo, chapterId: "c2" };
    const page = reader({ place: source, readingDetour: { bookId: "book", returnTo: elsewhere } });
    page.returnBlock.chapterId = "c2";
    page.resize(30);
    page.missingReturn();
    page.render();
    page.render().returnToPlace();
    const waiting = page.render();
    expect(waiting.returning).toBe(true);
    expect(hooks.navigate).toHaveBeenCalledWith("/book/book/c2", expect.objectContaining({ state: expect.objectContaining({ readingDetour: expect.objectContaining({ returnTo: elsewhere }) }) }));
    page.hide(); page.leave();
    expect(api.saveProgress).not.toHaveBeenCalled();
    page.showReturnChapter();
    const returnedChapter = { ...page.chapter, id: "c2" };
    page.render(returnedChapter, "c2");
    const returned = page.render(returnedChapter, "c2");
    vi.advanceTimersByTime(2000);
    expect(returned.detour).toBeNull();
    expect(placeIn(history.state)).toEqual(elsewhere);
    expect(page.returnBlock.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it("should cancel a pending cross-chapter return back to the source without adopting it", () => {
    const elsewhere = { ...returnTo, chapterId: "c2" };
    const page = reader({ place: source, readingDetour: { bookId: "book", returnTo: elsewhere } });
    page.returnBlock.chapterId = "c2";
    page.missingReturn();
    page.render();
    page.render().returnToPlace();
    expect(page.render().returning).toBe(true);
    page.render().cancelReturn();
    const sourceAgain = page.render();
    expect(sourceAgain.returning).toBe(false);
    expect(sourceAgain.detour?.returnTo).toEqual(elsewhere);
    expect(placeIn(history.state)).toEqual(source);
    vi.advanceTimersByTime(2000);
    page.hide(); page.leave();
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it("should suspend again on Forward into the source entry and resume normal saving on Back", () => {
    const page = reader();
    page.render();
    vi.advanceTimersByTime(400);
    const sourceState = history.state;
    history.replaceState({ place: returnTo }, "");
    page.render();
    vi.advanceTimersByTime(2000);
    expect(api.saveProgress).toHaveBeenCalledTimes(1);
    vi.mocked(api.saveProgress).mockClear();
    history.replaceState(sourceState, "");
    expect(page.render().detour?.returnTo).toEqual(returnTo);
    page.scroll(1100);
    vi.advanceTimersByTime(2000);
    page.hide(); page.leave(); page.unmount();
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it("should land on a found passage without taking the search field's focus, and hold it there through a resize", () => {
    const page = reader({ place: source });
    page.render();
    expect(page.render().visitPlace(returnTo, { focus: false })).toBe(true);
    expect(page.returnBlock.focus).not.toHaveBeenCalled();
    expect(page.lineOnScreen(page.returnBlock, 80)).toBe(96 + 141);
    page.render();
    vi.advanceTimersByTime(400);
    expect(placeIn(history.state)).toEqual(returnTo);
    page.resize(30);
    expect(page.lineOnScreen(page.returnBlock, 80)).toBe(96 + 141);
  });

  it("should give the reader their page back when Back leaves a passage in the same chapter, and save nothing else", () => {
    const page = reader({ place: source });
    page.render();
    page.scroll(980);
    vi.advanceTimersByTime(2000);
    const mine = placeIn(history.state)!;
    const before = history.state;
    expect(page.render().visitPlace(returnTo)).toBe(true);
    const visiting = page.render();
    vi.advanceTimersByTime(400);
    vi.mocked(api.saveProgress).mockClear();
    // The browser's Back: its page of history is in place before anything on this page hears of it.
    history.replaceState(before, "");
    visiting.backFromVisit();
    page.render();
    vi.advanceTimersByTime(2000);
    expect(page.lineOnScreen(page.sourceBlock, mine.offset)).toBe(96);
    expect(placeIn(history.state)).toEqual(mine);
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it("should go back to the place in a chapter that is still on the page, with the header and the address on it at once", () => {
    const page = reader({ place: source });
    page.returnBlock.chapterId = "c2";
    page.showBothChapters();
    // Chapter one ends before chapter two's text.
    const sections = document.querySelectorAll<HTMLElement>("[data-chapter]");
    Object.assign(sections[0]!, { lastElementChild: { getBoundingClientRect: () => ({ bottom: 1700 - window.scrollY }) } });
    page.render();
    page.scroll(2050);
    vi.advanceTimersByTime(400);
    expect(page.render(page.chapter, "c2").chapterId).toBe("c2");
    page.back({ place: source }, "/book/book/c1");
    expect(page.render(page.chapter, "c1").chapterId).toBe("c1");
    expect(page.lineOnScreen(page.sourceBlock, source.offset)).toBe(96);
  });

  it.each([100, 2000])("should not take a passage in another chapter for the reader's page while Back is still opening theirs (%s ms)", (opening) => {
    const page = reader({ place: source });
    page.returnBlock.chapterId = "c2";
    page.missingReturn();
    page.render();
    page.scroll(980);
    vi.advanceTimersByTime(2000);
    const mine = placeIn(history.state)!;
    const before = history.state;
    expect(page.render().visitPlace({ chapterId: "c2", blockId: "return", offset: 80 })).toBe(true);
    page.showReturnChapter();
    const secondChapter = { ...page.chapter, id: "c2" };
    const visiting = page.render(secondChapter, "c2");
    vi.advanceTimersByTime(2000);
    vi.mocked(api.saveProgress).mockClear();
    history.replaceState(before, "");
    visiting.backFromVisit();
    // The address says chapter one, and chapter two is still what the page shows.
    page.render(secondChapter, "c1");
    vi.advanceTimersByTime(opening);
    page.showSourceChapter();
    page.render(page.chapter, "c1");
    vi.advanceTimersByTime(2000);
    expect(placeIn(history.state)).toEqual(mine);
    expect(page.lineOnScreen(page.sourceBlock, mine.offset)).toBe(96);
    expect(api.saveProgress).not.toHaveBeenCalled();
  });

  it("should return to the page the reader was on before a phone's keyboard moved it", () => {
    const page = reader({ place: source });
    page.render();
    const held = page.render().placeNow();
    page.scroll(1400);
    expect(page.render().visitPlace(returnTo, { from: held })).toBe(true);
    expect(detourIn(history.state, "book")?.returnTo).toEqual(held);
  });
});

describe("blockAtLine", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("should go on with the next chapter from the end of one, not start that one over", () => {
    const element = (id: string, bottom: number) => ({ dataset: { block: id }, getBoundingClientRect: () => ({ bottom }) });
    const text = (id: string): Block => ({ id, type: "paragraph", text: id, page: 1 });
    const page = [element("c1-first", -2000), element("c1-last", -14), element("picture", 500), element("c2-first", 1200)];
    vi.stubGlobal("document", {
      documentElement: { dataset: {} },
      querySelectorAll: (which: string) => (which.includes("[data-block]") ? page : []),
    });
    expect(blockAtLine([text("c1-first"), text("c1-last"), text("c2-first")])?.id).toBe("c2-first");
  });
});
