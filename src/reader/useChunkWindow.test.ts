import { afterEach, expect, it, vi } from "vitest";
import type { Block } from "../../shared/types.ts";
import { TIER_PARAMS } from "../deviceTier.ts";
import { chunksOf } from "./chunkWindow.ts";
import { useChunkWindow, type ChunkWindow } from "./useChunkWindow.ts";

// Just enough of React to render the hook again: state and memos kept by call order, effects left out.
const react = vi.hoisted(() => {
  const slots: unknown[] = [];
  const hooks = { slots, at: 0 };
  const memo = (make: () => unknown, deps: unknown[]) => {
    const at = hooks.at++;
    const before = slots[at] as { value: unknown; deps: unknown[] } | undefined;
    if (!before || deps.some((dep, index) => !Object.is(dep, before.deps[index]))) slots[at] = { value: make(), deps };
    return (slots[at] as { value: unknown }).value;
  };
  return {
    hooks,
    useMemo: memo,
    useCallback: (callback: unknown, deps: unknown[]) => memo(() => callback, deps),
    useRef(initial: unknown) {
      const at = hooks.at++;
      slots[at] ??= { current: initial };
      return slots[at];
    },
    useState(initial: unknown) {
      const at = hooks.at++;
      if (!(at in slots)) slots[at] = typeof initial === "function" ? (initial as () => unknown)() : initial;
      return [slots[at], (next: unknown) => { slots[at] = typeof next === "function" ? (next as (value: unknown) => unknown)(slots[at]) : next; }];
    },
  };
});
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useMemo: react.useMemo, useCallback: react.useCallback, useRef: react.useRef, useState: react.useState,
  useEffect: () => {}, useLayoutEffect: () => {},
}));
vi.mock("./useReadingPosition.ts", () => ({ eyeLine: () => 96 }));

afterEach(() => vi.unstubAllGlobals());

it("keeps the guessed height of a chunk far off when others are measured, as it may be above the reader, and guesses anew for a new layout", () => {
  let measure: (entries: unknown[]) => void = () => {};
  const idle = { observe: () => {}, unobserve: () => {}, disconnect: () => {} };
  vi.stubGlobal("IntersectionObserver", vi.fn(function () { return idle; }));
  vi.stubGlobal("ResizeObserver", vi.fn(function (callback: typeof measure) { measure = callback; return idle; }));
  const blocks = Array.from({ length: 20 }, (_, at): Block => ({ id: `b${at}`, type: "paragraph", page: 1, text: "A line of the book. ".repeat(12) }));
  const chunks = chunksOf(blocks, 5);
  const noteChunks = new Set<string>();
  const render = (tongue = ""): ChunkWindow => {
    react.hooks.at = 0;
    return useChunkWindow({ container: { current: null }, bookId: "book", chapterId: "c1", chunks, noteChunks, params: TIER_PARAMS.normal, tongue });
  };

  const opened = render();
  const far = chunks.at(-1)!;
  const guess = opened.heightFor(far);
  const element = { dataset: { chunk: chunks[0]!.key } };
  opened.chunkRef(chunks[0]!.key)(element as unknown as HTMLDivElement);
  measure([{ target: element, borderBoxSize: [{ blockSize: guess / 2 }] }]);

  expect(render().heightFor(far)).toBe(guess);
  // The measured one has its own height.
  expect(render().heightFor(chunks[0]!)).toBe(guess / 2);
  expect(render("both:bn").heightFor(far)).toBeGreaterThan(guess);
});
