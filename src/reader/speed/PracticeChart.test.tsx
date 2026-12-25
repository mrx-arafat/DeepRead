import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PracticeChart, runHeights, runInWords } from "./PracticeChart.tsx";
import type { SpeedRun } from "./practice.ts";

// A small stand-in for React's hooks, so the chart can be drawn again after a press or a key.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], slot: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const at = hooks.slot++;
    if (!(at in hooks.slots)) hooks.slots[at] = initial;
    const set = (next: unknown): void => {
      hooks.slots[at] = typeof next === "function" ? (next as (value: unknown) => unknown)(hooks.slots[at]) : next;
    };
    return [hooks.slots[at], set];
  },
  useId: () => "chart",
}));

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 25, 12).getTime();
/** Run number `n`, a day after the one before: 200 words a minute and 10 more each day, scored unless told otherwise. */
const run = (n: number, more: Partial<SpeedRun> = {}): SpeedRun => ({ at: NOW + (n - 60) * DAY, bookId: "book", mode: "pacer", words: 600, ms: 120_000, wpm: 190 + n * 10, right: n % 4, asked: 3, ...more });
const runs = (count: number): SpeedRun[] => Array.from({ length: count }, (_, at) => run(at + 1));

function show(given: readonly SpeedRun[]): ReactElement {
  hooks.slot = 0;
  return PracticeChart({ runs: given }) as ReactElement;
}

function elements(node: ReactNode, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) for (const one of node) elements(one, found);
  else if (isValidElement<{ children?: ReactNode }>(node)) {
    found.push(node);
    elements(node.props.children, found);
  }
  return found;
}

type ButtonProps = { "aria-label": string; "aria-pressed": boolean; tabIndex: number; onClick: () => void };
const columns = (tree: ReactElement): ReactElement<ButtonProps>[] => elements(tree).filter((one): one is ReactElement<ButtonProps> => one.type === "button");
const picked = (tree: ReactElement): string[] => columns(tree).filter((one) => one.props["aria-pressed"]).map((one) => one.props["aria-label"]);
const words = (node: ReactNode): string => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
/** A key pressed while a run of the chart has the keyboard. */
function key(tree: ReactElement, name: string): void {
  const plot = elements(tree).find((one) => typeof (one.props as { onKeyDown?: unknown }).onKeyDown === "function")!;
  (plot.props as { onKeyDown: (event: unknown) => void }).onKeyDown({ key: name, preventDefault: () => {}, stopPropagation: () => {}, currentTarget: { querySelector: () => null } });
}

describe("PracticeChart", () => {
  beforeEach(() => {
    hooks.slots = [];
    vi.useFakeTimers({ now: NOW });
    return () => vi.useRealTimers();
  });

  it("should say what will appear while there is no practice run, a timed reading of the reader's own not being one", () => {
    for (const none of [[], [run(1, { mode: "measure" })]]) {
      const tree = show(none);
      expect(words(tree)).toContain("Your practice");
      expect(words(tree)).toContain("Your runs will show here: how fast, and how much stayed.");
      expect(columns(tree)).toHaveLength(0);
    }
  });

  it("should draw one run as a button that says it in words, and say it in the line above", () => {
    const tree = show([run(60, { wpm: 250, right: 2 })]);
    expect(columns(tree).map((one) => one.props["aria-label"])).toEqual(["Today: 250 words a minute, 2 of 3 right"]);
    expect(picked(tree)).toEqual(["Today: 250 words a minute, 2 of 3 right"]);
    expect(words(tree)).toContain("Today: 250 words a minute, 2 of 3 right");
    expect(words(tree)).toContain("Line: words a minute. Dots: answers right, out of 3.");
  });

  it("should show the last 10 of many runs, the newest picked, and move the pick with a press or the arrow keys", () => {
    const all = runs(60);
    let tree = show(all);
    expect(columns(tree)).toHaveLength(10);
    expect(columns(tree)[0]!.props["aria-label"]).toContain("700 words a minute");
    expect(picked(tree)).toEqual(["Today: 790 words a minute, 0 of 3 right"]);
    // One stop for the Tab key: the picked run. The arrows do the rest.
    expect(columns(tree).map((one) => one.props.tabIndex)).toEqual([-1, -1, -1, -1, -1, -1, -1, -1, -1, 0]);

    key(tree, "ArrowLeft");
    tree = show(all);
    expect(picked(tree)[0]).toContain("780 words a minute, 3 of 3 right");
    expect(words(tree)).toContain("780 words a minute, 3 of 3 right");
    key(tree, "Home");
    tree = show(all);
    expect(picked(tree)[0]).toContain("700 words a minute");
    // There is no run before the first one shown.
    key(tree, "ArrowLeft");
    expect(picked(show(all))[0]).toContain("700 words a minute");
    key(tree, "End");
    expect(picked(show(all))[0]).toContain("790 words a minute");

    columns(tree)[3]!.props.onClick();
    expect(picked(show(all))[0]).toContain("730 words a minute");
    // A new run is the picked one again.
    expect(picked(show([...all, run(61)]))[0]).toContain("800 words a minute");
  });

});

describe("runHeights", () => {
  it("should put one run, or runs at one speed, in the middle, and a faster run higher than a slower one", () => {
    expect(runHeights([run(1)])).toEqual([50]);
    expect(runHeights([run(1, { wpm: 300 }), run(2, { wpm: 300 })])).toEqual([50, 50]);
    const [slow, fast, between] = runHeights([run(1, { wpm: 100 }), run(2, { wpm: 800 }), run(3, { wpm: 450 })]) as [number, number, number];
    expect(fast).toBeLessThan(between);
    expect(between).toBeLessThan(slow);
    // Room is left above the fastest and under the slowest for the mark of the run itself.
    expect(fast).toBeGreaterThan(5);
    expect(slow).toBeLessThan(95);
    expect(between).toBe(50);
  });
});

describe("runInWords", () => {
  it("should say the day, the speed and the answers, or that no questions were answered", () => {
    expect(runInWords(run(60, { wpm: 250, right: 3 }), NOW)).toBe("Today: 250 words a minute, 3 of 3 right");
    expect(runInWords(run(60, { wpm: 250, right: undefined, asked: undefined }), NOW)).toBe("Today: 250 words a minute, no questions answered");
    // An earlier day is said as a date, in the reader's own way of writing dates.
    const earlier = runInWords(run(40, { wpm: 250, right: 3 }), NOW);
    expect(earlier).toMatch(/^[^:]*\d[^:]*: 250 words a minute, 3 of 3 right$/);
    expect(earlier).not.toContain("Today");
  });
});
