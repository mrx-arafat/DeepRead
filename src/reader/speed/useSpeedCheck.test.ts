import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Block, Chapter, QuizQuestion, SpeedCheckRequest } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { partToCheck, useSpeedCheck, type SpeedCheck } from "./useSpeedCheck.ts";

// Just enough of React to draw the hook again and again: state kept by call order, and an effect run again only when
// what it depends on changes, cleaning up the run before, as React does.
const react = vi.hoisted(() => {
  const state = { slots: [] as unknown[], effects: [] as Array<{ deps: unknown[]; cleanup?: () => void }>, slot: 0, effect: 0 };
  return {
    state,
    useState(initial: unknown) {
      const at = state.slot++;
      if (!(at in state.slots)) state.slots[at] = initial;
      const set = (next: unknown) => {
        state.slots[at] = typeof next === "function" ? (next as (value: unknown) => unknown)(state.slots[at]) : next;
      };
      return [state.slots[at], set];
    },
    useRef(initial: unknown) {
      const at = state.slot++;
      if (!(at in state.slots)) state.slots[at] = { current: initial };
      return state.slots[at];
    },
    useEffect(effect: () => void | (() => void), deps: unknown[]) {
      const at = state.effect++;
      const before = state.effects[at];
      if (before && deps.every((dep, index) => Object.is(dep, before.deps[index]))) return;
      before?.cleanup?.();
      state.effects[at] = { deps, cleanup: effect() ?? undefined };
    },
  };
});
vi.mock("react", () => ({ useState: react.useState, useRef: react.useRef, useEffect: react.useEffect, useCallback: (callback: unknown) => callback }));
vi.mock("../../api.ts", () => ({ api: { speedCheck: vi.fn() } }));

const ask = vi.mocked(api.speedCheck);
const RUN: SpeedCheckRequest = { bookId: "book", chapterId: "c1", from: { blockId: "c1-b1", start: 0 }, to: { blockId: "c1-b9", start: 40 }, lang: "bn" };
const OTHER: SpeedCheckRequest = { ...RUN, to: { blockId: "c1-b12", start: 7 } };
const questions = (...numbers: number[]): QuizQuestion[] => numbers.map((n) => ({ question: `Q${n}?`, options: ["a", "b", "c", "d"], answer: 0, why: "Because." }));

/** Draws the hook as the page would: with a request made anew, which says the same as the one before. */
function draw(request: SpeedCheckRequest | null): SpeedCheck | null {
  react.state.slot = 0;
  react.state.effect = 0;
  return useSpeedCheck(request && { ...request });
}
const render = (request: SpeedCheckRequest = RUN): SpeedCheck => draw(request)!;

/** An answer the test gives when it chooses to. */
function later(): { promise: Promise<QuizQuestion[]>; give: (questions: QuizQuestion[]) => Promise<void>; fail: (error: Error) => Promise<void> } {
  let resolve!: (questions: QuizQuestion[]) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<QuizQuestion[]>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  // Resolves once the hook, which was waiting first, has seen the answer.
  const seen = (): Promise<void> => promise.then(() => {}, () => {});
  return { promise, give: (given) => (resolve(given), seen()), fail: (error) => (reject(error), seen()) };
}

beforeEach(() => {
  react.state.slots = [];
  react.state.effects = [];
  ask.mockReset();
});

describe("useSpeedCheck", () => {
  it("should ask only when the reader asks, and once", async () => {
    const answer = later();
    ask.mockReturnValue(answer.promise);
    expect(render()).toMatchObject({ status: "idle", questions: [], error: null });
    expect(ask).not.toHaveBeenCalled();
    // With nothing to ask about there is no check at all: the card then says nothing about questions.
    expect(draw(null)).toBeNull();

    render().ask();
    render().ask();
    expect(render().status).toBe("loading");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]![0]).toEqual(RUN);

    await answer.give(questions(1, 2, 3));
    expect(render()).toMatchObject({ status: "ready", questions: questions(1, 2, 3), error: null });
    render().ask();
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("should drop an answer that arrives after the request changed", async () => {
    const [first, second] = [later(), later()];
    ask.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render().ask();
    // Another run: nothing of the first one's is shown, and its request is stopped.
    expect(render(OTHER)).toMatchObject({ status: "idle", questions: [] });
    expect(ask.mock.calls[0]![1]?.aborted).toBe(true);
    render(OTHER).ask();
    expect(ask.mock.calls[1]![0]).toEqual(OTHER);

    await first.give(questions(1, 2, 3));
    expect(render(OTHER)).toMatchObject({ status: "loading", questions: [] });
    await second.give(questions(4, 5, 6));
    expect(render(OTHER)).toMatchObject({ status: "ready", questions: questions(4, 5, 6) });
    // Back at the first run, whose request was stopped: it can be asked again, and is not left waiting.
    expect(render().status).toBe("idle");
  });

  it("should show a failure in its own words, and ask again when the reader does", async () => {
    const [first, second] = [later(), later()];
    ask.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render().ask();
    await first.fail(new Error("You have used all of today's requests."));
    expect(render()).toMatchObject({ status: "error", questions: [], error: "You have used all of today's requests." });

    render().ask();
    expect(render()).toMatchObject({ status: "loading", error: null });
    await second.give(questions(1, 2, 3));
    expect(render().status).toBe("ready");
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe("partToCheck", () => {
  // A paragraph of `count` words takes 5 characters a word: word 20 ends at 99.
  const paragraph = (id: string, count: number): Block => ({ id, type: "paragraph", page: 1, text: `${Array.from({ length: count }, () => "word").join(" ")}.` });
  const chapter = (id: string, ...counts: number[]): Chapter => ({
    id,
    title: `Chapter ${id}`,
    startPage: 1,
    endPage: 1,
    blocks: counts.map((count, at) => paragraph(`${id}-b${at + 1}`, count)),
  });

  it("should ask about a run inside one chapter whole, and about none with too little text for 3 questions", () => {
    const chapters = [chapter("c1", 80, 80)];
    const from = { blockId: "c1-b1", start: 0 };
    // 80 words and 20 more are the 100 a check needs; one word less is too few.
    expect(partToCheck(chapters, { from, to: { blockId: "c1-b2", start: 99 } })).toEqual({ chapterId: "c1", from, to: { blockId: "c1-b2", start: 99 } });
    expect(partToCheck(chapters, { from, to: { blockId: "c1-b2", start: 94 } })).toBeNull();
    expect(partToCheck(chapters, { from, to: { blockId: "c9-b1", start: 10 } })).toBeNull();
  });

  it("should ask about the last chapter with enough text when the run went over a chapter's end", () => {
    const from = { blockId: "c1-b1", start: 500 };
    // The run ends 120 words into the second chapter: that part is asked about, from the chapter's top.
    expect(partToCheck([chapter("c1", 150), chapter("c2", 150)], { from, to: { blockId: "c2-b1", start: 600 } })).toEqual({
      chapterId: "c2",
      from: { blockId: "chapter-title-c2", start: 0 },
      to: { blockId: "c2-b1", start: 600 },
    });
    // It ends 30 words into the third: too few, so the second is asked about, whole.
    const chapters = [chapter("c1", 150), chapter("c2", 75, 75), chapter("c3", 150)];
    expect(partToCheck(chapters, { from, to: { blockId: "c3-b1", start: 150 } })).toEqual({
      chapterId: "c2",
      from: { blockId: "chapter-title-c2", start: 0 },
      to: { blockId: "c2-b2", start: 375 },
    });
    // The chapter it began in is no longer on the page: asked about from the top of what is.
    expect(partToCheck([chapter("c2", 150)], { from, to: { blockId: "c2-b1", start: 600 } })).toMatchObject({ chapterId: "c2", from: { blockId: "chapter-title-c2", start: 0 } });
    // Only the chapter it started in has enough: asked about from where the run began to that chapter's end.
    expect(partToCheck([chapter("c1", 300), chapter("c2", 150)], { from, to: { blockId: "c2-b1", start: 150 } })).toEqual({
      chapterId: "c1",
      from,
      to: { blockId: "c1-b1", start: 1500 },
    });
  });
});
