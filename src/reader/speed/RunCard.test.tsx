import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuizQuestion } from "../../../shared/types.ts";
import { setReader } from "../../library/shelfCache.ts";
import { saveRun, scoreRun, speedRuns, type SpeedRun } from "./practice.ts";
import { RunCard } from "./RunCard.tsx";
import type { SpeedCheck } from "./useSpeedCheck.ts";

// A small stand-in for React's hooks, so the card can be drawn again after a press. `element` is what a ref finds on
// the page: nothing, unless a test puts something there.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  effects: [] as Array<{ deps: unknown[]; cleanup?: void | (() => void) }>,
  slot: 0,
  effect: 0,
  pending: [] as Array<() => void>,
  element: null as unknown,
}));
vi.mock("react", async (original) => {
  const useEffect = (effect: () => void | (() => void), deps: unknown[]): void => {
    const at = hooks.effect++;
    const before = hooks.effects[at];
    if (before && deps.every((dep, index) => Object.is(dep, before.deps[index]))) return;
    hooks.pending.push(() => {
      before?.cleanup?.();
      hooks.effects[at] = { deps, cleanup: effect() };
    });
  };
  return {
    ...(await original<typeof import("react")>()),
    useState: (initial: unknown) => {
      const at = hooks.slot++;
      if (!(at in hooks.slots)) hooks.slots[at] = initial;
      const set = (next: unknown): void => {
        hooks.slots[at] = typeof next === "function" ? (next as (value: unknown) => unknown)(hooks.slots[at]) : next;
      };
      return [hooks.slots[at], set];
    },
    useRef: (initial: unknown) => {
      const at = hooks.slot++;
      if (!(at in hooks.slots)) hooks.slots[at] = { current: initial ?? hooks.element };
      return hooks.slots[at];
    },
    useEffect,
    useLayoutEffect: useEffect,
    useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  };
});
// prefs.ts applies the saved look to the page as it loads; these tests have no page.
vi.mock("../../prefs.ts", () => ({ useReadingLayout: () => "scroll" }));
const bringIn = vi.hoisted(() => vi.fn());
vi.mock("../bringIn.ts", () => ({ bringIn }));
vi.mock("../paging.ts", () => ({ clearBottom: () => 600, pageRoom: () => 500 }));
vi.mock("../readerViewport.ts", () => ({ topbarBottom: () => 50 }));
vi.mock("./practice.ts", async (original) => {
  const real = await original<typeof import("./practice.ts")>();
  return { ...real, scoreRun: vi.fn(real.scoreRun) };
});

type Props = Parameters<typeof RunCard>[0];

const QUESTIONS: QuizQuestion[] = [1, 2, 3].map((n) => ({ question: `What is idea ${n}?`, options: [`Right ${n}`, `Wrong ${n}a`, `Wrong ${n}b`, `Wrong ${n}c`], answer: 0, why: `Because of ${n}.` }));
const check = (more: Partial<SpeedCheck> = {}): SpeedCheck => ({ status: "idle", questions: [], error: null, ask: vi.fn(), ...more });
/** A run kept in the store, as the page keeps it before it shows the card: 450 words at 300 a minute, unless told otherwise. */
const kept = (more: Partial<Omit<SpeedRun, "wpm">> = {}): SpeedRun => saveRun({ at: 1, bookId: "book", mode: "pacer", words: 450, ms: 90_000, ...more })!;
const props = (run: SpeedRun, more: Partial<Props> = {}): Props => ({ run, check: check(), onStartAt: vi.fn(), onShowPractice: vi.fn(), onClose: vi.fn(), ...more });

/** Draws the card and starts the effects that need it, as React does after a render. */
function show(given: Props): ReactElement {
  hooks.slot = hooks.effect = 0;
  const tree = RunCard(given) as ReactElement;
  for (const run of hooks.pending.splice(0)) run();
  return tree;
}

/** Every element of the page in what was drawn, in reading order. */
function elements(node: ReactNode, found: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) for (const one of node) elements(one, found);
  else if (isValidElement<{ children?: ReactNode }>(node)) {
    if (typeof node.type === "function") elements((node.type as (given: unknown) => ReactNode)(node.props), found);
    else {
      found.push(node);
      elements(node.props.children, found);
    }
  }
  return found;
}

const words = (node: ReactNode): string => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/&#x27;/g, "'").trim();
const buttons = (tree: ReactElement): string[] => elements(tree).filter((one) => one.type === "button").map((one) => words(one));

function press(tree: ReactElement, label: string): void {
  const button = elements(tree).find((one) => one.type === "button" && words(one).startsWith(label));
  if (!button) throw new Error(`No button "${label}" among: ${buttons(tree).join(" | ")}`);
  (button.props as { onClick: () => void }).onClick();
}

describe("RunCard", () => {
  let store: Map<string, string>;
  let reader = 0;

  beforeEach(() => {
    hooks.slots = [];
    hooks.effects = [];
    hooks.element = null;
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, String(value)),
    });
    setReader(`card-reader-${++reader}`);
    vi.mocked(scoreRun).mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("should say how the run went and ask for the questions only when the reader does", () => {
    const given = props(kept({ words: 750, ms: 150_000 }));
    const tree = show(given);
    expect(words(tree)).toContain("300 words a minute");
    expect(words(tree)).toContain("You read 750 words in 2 minutes and 30 seconds. Three short questions show how much of it stayed.");
    expect(buttons(tree)).toEqual(["Check what stayed", "Keep reading"]);
    expect(given.check!.ask).not.toHaveBeenCalled();
    press(tree, "Check what stayed");
    expect(given.check!.ask).toHaveBeenCalledTimes(1);
    press(tree, "Keep reading");
    expect(given.onClose).toHaveBeenCalledTimes(1);
  });

  it("should say nothing about questions when none can be asked", () => {
    const tree = show(props(kept(), { check: null }));
    expect(words(tree)).toContain("You read 450 words in 1 minute and 30 seconds.");
    expect(words(tree)).not.toMatch(/question|stayed/i);
    expect(buttons(tree)).toEqual(["Keep reading", "See your practice"]);
  });

  it("should show the wait, then a failure in the server's own words with a way to try again", () => {
    const run = kept();
    expect(words(show(props(run, { check: check({ status: "loading" }) })))).toContain("Writing your questions...");

    const failed = props(run, { check: check({ status: "error", error: "You have used all of today's AI requests. They come back tomorrow." }) });
    const tree = show(failed);
    expect(words(tree)).toContain("You have used all of today's AI requests. They come back tomorrow.");
    expect(buttons(tree)).toEqual(["Try again", "Keep reading"]);
    press(tree, "Try again");
    expect(failed.check!.ask).toHaveBeenCalledTimes(1);
  });

  it("should ask one question at a time, name the right answer in words, score the run once and end with the next speed", () => {
    const given = props(kept(), { check: check({ status: "ready", questions: QUESTIONS }) });
    let tree = show(given);
    expect(words(tree)).toContain("Question 1 of 3");
    expect(words(tree)).toContain("What is idea 1?");
    expect(words(tree)).not.toContain("What is idea 2?");
    expect(buttons(tree).slice(0, 4)).toEqual(QUESTIONS[0]!.options);
    expect(words(tree)).not.toContain("Because of 1.");

    press(tree, "Wrong 1b");
    tree = show(given);
    expect(buttons(tree).slice(0, 4)).toEqual(["Right 1 Right answer", "Wrong 1a", "Wrong 1b Your answer", "Wrong 1c"]);
    expect(words(tree)).toContain("Not right. The right answer: Right 1. Because of 1.");
    // An answer given is given: a second press changes nothing.
    press(tree, "Right 1");
    expect(buttons(show(given)).slice(0, 4)).toContain("Wrong 1b Your answer");

    press(tree, "Next question");
    tree = show(given);
    expect(words(tree)).toContain("Question 2 of 3");
    press(tree, "Right 2");
    tree = show(given);
    expect(words(tree)).toContain("Right. Because of 2.");
    expect(scoreRun).not.toHaveBeenCalled();

    press(tree, "Next question");
    press(show(given), "Right 3");
    tree = show(given);
    press(tree, "Wrong 3a");
    expect(scoreRun).toHaveBeenCalledTimes(1);
    expect(speedRuns()).toMatchObject([{ at: 1, right: 2, asked: 3 }]);
    // The third answer and its why stay up until the reader moves on.
    expect(words(tree)).toContain("Because of 3.");

    press(tree, "See the result");
    tree = show(given);
    expect(words(tree)).toContain("2 of 3 right");
    expect(words(tree)).toContain("Most of it stayed. Keep this speed once more.");
    expect(buttons(tree)).toEqual(["Start at 300", "See your practice", "Keep reading"]);
    press(tree, "Start at 300");
    expect(given.onStartAt).toHaveBeenCalledWith(300);
    press(tree, "See your practice");
    expect(given.onShowPractice).toHaveBeenCalledTimes(1);
    // The result is the run's own: it stays when the questions can no longer be had (the reader went offline).
    expect(words(show({ ...given, check: null }))).toContain("2 of 3 right");
  });

  it("should open a run that was scored already at its result, with the speed the answers lead to", () => {
    const run = kept();
    scoreRun(1, 3, 3);
    const tree = show(props(run, { check: check({ status: "ready", questions: QUESTIONS }) }));
    expect(words(tree)).toContain("3 of 3 right");
    expect(words(tree)).toContain("It all stayed. You can go a little faster.");
    expect(buttons(tree)).toEqual(["Start at 330", "See your practice", "Keep reading"]);
  });

  it("should say the reader's own speed after a timed reading, and a first speed a little above it", () => {
    const given = props(kept({ mode: "measure", words: 212, ms: 60_000 }), { check: check({ status: "ready", questions: QUESTIONS }) });
    const tree = show(given);
    expect(words(tree)).toContain("Your own speed: 212 words a minute");
    expect(words(tree)).toContain("A good first practice speed is a little above it.");
    expect(buttons(tree)).toEqual(["Start at 240", "Keep reading"]);
    press(tree, "Start at 240");
    expect(given.onStartAt).toHaveBeenCalledWith(240);

    // 180 words in six seconds were not read: no speed is said, and none is kept.
    const quick = show(props(kept({ at: 2, mode: "measure", words: 180, ms: 6_000 })));
    expect(words(quick)).toContain("That was too quick to measure");
    expect(words(quick)).toContain("Read every word down to the line, then press Done.");
    expect(words(quick)).not.toContain("1800");
    expect(speedRuns().map((one) => one.at)).toEqual([1]);
  });

  it("should bring itself into view once, and not again when the page draws it anew", () => {
    const element = { scrollIntoView: vi.fn(), focus: vi.fn() };
    hooks.element = element;
    const given = props(kept({ at: 77 }));
    show(given);
    show(given);
    expect(element.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(element.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "center" }));
    // The reader scrolled away and came back: the card is made again, and must not pull the page to itself.
    hooks.slots = [];
    hooks.effects = [];
    show(given);
    expect(element.scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("should keep the next step in view as an answer makes the card longer", () => {
    const after = {};
    const element = { scrollIntoView: vi.fn(), focus: vi.fn(), contains: () => true, offsetHeight: 400, querySelector: () => after };
    hooks.element = element;
    vi.stubGlobal("document", { activeElement: null, body: null });
    const given = props(kept({ at: 78 }), { check: check({ status: "ready", questions: QUESTIONS }) });
    press(show(given), "Right 1");
    const answered = show(given);
    expect(bringIn.mock.lastCall?.[0]).toBe(element);
    // A window lower than the card: the reason and the button to press next, not the top of the card again.
    element.offsetHeight = 700;
    press(answered, "Next question");
    press(show(given), "Right 2");
    show(given);
    expect(bringIn.mock.lastCall?.[0]).toBe(after);
    vi.unstubAllGlobals();
  });
});
