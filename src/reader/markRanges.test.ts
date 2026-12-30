import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AskNote, Chapter, HighlightNote } from "../../shared/types.ts";

const dom = vi.hoisted(() => ({ elements: new Map<string, unknown>() }));

vi.mock("./mountRegistry.ts", () => ({ blockElement: (blockId: string) => dom.elements.get(blockId) ?? null }));
vi.mock("./textRanges.ts", async (original) => ({
  ...(await original<typeof import("./textRanges.ts")>()),
  rangeInBlock: vi.fn((blockId: string) => {
    const element = dom.elements.get(blockId) as FakeElement | undefined;
    return element ? { startContainer: element.text, endContainer: element.text } : null;
  }),
  rangeOver: vi.fn((element: FakeElement) => ({ startContainer: element.text, endContainer: element.text })),
  setHighlight: vi.fn(),
}));

import { createRangeCache, paintMark, placementsOf, rangesOfNote } from "./markRanges.ts";
import { rangeInBlock, setHighlight } from "./textRanges.ts";

type FakeText = { nodeType: number };
type FakeElement = { isConnected: boolean; text: FakeText; contains: (node: FakeText) => boolean; closest: () => { parentElement: { querySelector: () => FakeElement } } | null };

const textNode = (): FakeText => ({ nodeType: 3 });
function fake(): FakeElement {
  // Not under a translation, unless a test stands one in its place.
  const element: FakeElement = { isConnected: true, text: textNode(), contains: (node) => node === element.text, closest: () => null };
  return element;
}
function block(id: string): FakeElement {
  const element = fake();
  dom.elements.set(id, element);
  return element;
}

const chapter: Chapter = {
  id: "c1",
  title: "One",
  startPage: 1,
  blocks: [
    { id: "c1-b0", type: "paragraph", page: 1, text: "The horror, the horror." },
    { id: "c1-b1", type: "paragraph", page: 1, text: "Mistah Kurtz, he dead." },
  ],
} as Chapter;
const note = { id: "n1", mode: "highlight", chapterId: "c1", blockId: "c1-b1", quote: "he dead", offset: 14, color: "yellow" } as unknown as HighlightNote;

describe("markRanges", () => {
  it("should mark the asked one of two equal phrases, by the ask's own place in the paragraph", () => {
    const ask = (offset?: number) => ({ id: "a1", mode: "ask", chapterId: "c1", blockId: "c1-b0", quote: "horror", lang: "fr", turns: [], ...(offset === undefined ? {} : { offset }) }) as AskNote;
    expect(placementsOf(ask(16), [chapter])).toEqual([{ blockId: "c1-b0", span: { start: 16, end: 22 } }]);
    // One kept without its place is marked at the first.
    expect(placementsOf(ask(), [chapter])).toEqual([{ blockId: "c1-b0", span: { start: 4, end: 10 } }]);
  });

  beforeEach(() => {
    dom.elements.clear();
    vi.stubGlobal("Node", { TEXT_NODE: 3 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("should work out where a note's passage sits once for the same note and chapter", () => {
    const placed = placementsOf(note, [chapter]);
    expect(placed).toEqual([{ blockId: "c1-b1", span: { start: 14, end: 21 } }]);
    expect(placementsOf(note, [chapter])).toBe(placed);
    expect(placementsOf(note, [{ ...chapter }])).not.toBe(placed);
    expect(placementsOf(note, [])).toEqual([]);
  });

  it("should reuse a range while its block is the same element, and make a new one when the block was replaced", () => {
    block("c1-b1");
    const cache = createRangeCache();
    const [first] = rangesOfNote(note, [chapter], cache);
    cache.sweep();
    expect(rangesOfNote(note, [chapter], cache)[0]).toBe(first);
    cache.sweep();
    expect(rangeInBlock).toHaveBeenCalledTimes(1);

    block("c1-b1");
    const [second] = rangesOfNote(note, [chapter], cache);
    expect(second).not.toBe(first);
    expect(rangeInBlock).toHaveBeenCalledTimes(2);
  });

  it("should make a new range when the text it was made over has been replaced, and none when the block left the page", () => {
    const element = block("c1-b1");
    const cache = createRangeCache();
    const [first] = rangesOfNote(note, [chapter], cache);
    cache.sweep();

    element.text = textNode();
    expect(rangesOfNote(note, [chapter], cache)[0]).not.toBe(first);
    cache.sweep();

    dom.elements.delete("c1-b1");
    expect(rangesOfNote(note, [chapter], cache)).toEqual([]);
  });

  it("should paint a highlight over a whole paragraph on the translation standing in its place too, and one over part of it on the book's words alone", () => {
    const translation = fake();
    block("c1-b1").closest = () => ({ parentElement: { querySelector: () => translation } });
    const whole = { ...note, id: "n2", quote: "Mistah Kurtz, he dead.", offset: 0 };
    expect(placementsOf(whole, [chapter])).toEqual([{ blockId: "c1-b1", span: { start: 0, end: 22 }, whole: true }]);
    const cache = createRangeCache();
    const painted = rangesOfNote(whole, [chapter], cache);
    expect(painted).toHaveLength(2);
    expect(painted[1]!.startContainer).toBe(translation.text);
    cache.sweep();
    // The same range while the translation is the same words on the page: the mark is not painted again.
    expect(rangesOfNote(whole, [chapter], cache)[1]).toBe(painted[1]);
    expect(rangesOfNote(note, [chapter], cache)).toHaveLength(1);
  });

  it("should paint a mark only when the ranges it covers changed", () => {
    const a = { id: "a" } as unknown as Range;
    const b = { id: "b" } as unknown as Range;
    paintMark("dr-note", [a]);
    paintMark("dr-note", [a]);
    expect(setHighlight).toHaveBeenCalledTimes(1);
    paintMark("dr-note", [a, b]);
    expect(setHighlight).toHaveBeenCalledTimes(2);
    paintMark("dr-note", null);
    paintMark("dr-note", []);
    expect(setHighlight).toHaveBeenCalledTimes(3);
    expect(setHighlight).toHaveBeenLastCalledWith("dr-note", null);
  });
});
