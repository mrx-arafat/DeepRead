import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AskNote, AskTurn } from "../../../shared/types.ts";
import { ApiFailure, streamAsk } from "../../api.ts";
import { askAloud, useAsk, type AskState } from "./useAsk.ts";

// The hook run once, as on a first render: its state is what `set` was last given, its effects wait in `effects`.
const hook = vi.hoisted(() => ({
  state: undefined as unknown,
  effects: [] as Array<() => void | (() => void)>,
}));

vi.mock("react", () => ({
  useEffect: (effect: () => void | (() => void)) => hook.effects.push(effect),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => {
    hook.state = initial;
    const set = (next: unknown) => {
      hook.state = typeof next === "function" ? (next as (was: unknown) => unknown)(hook.state) : next;
    };
    return [initial, set];
  },
}));
vi.mock("../../api.ts", () => ({
  streamAsk: vi.fn(),
  ApiFailure: class extends Error {
    readonly status: number;
    constructor(_code: string, message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
}));

const first: AskTurn = { question: "Who tells it?", scope: "read", answer: "Ishmael [[1]].", sources: [{ chapterId: "c1", blockId: "c1-b1", offset: 0, quote: "Call me Ishmael.", before: "", after: "", part: 0 }] };
const note: AskNote = { id: "a1", chapterId: "c1", blockId: "c1-b4", quote: "the whale", lang: "bn", mode: "ask", offset: 7, turns: [first] };
const state = () => hook.state as AskState;
const settled = () => new Promise((resolve) => setTimeout(resolve));

describe("useAsk", () => {
  const onTurns = vi.fn();
  const onBusy = vi.fn();

  beforeEach(() => {
    hook.effects = [];
    vi.clearAllMocks();
  });

  it("should send the thread so far, keep the finished answer once and be busy only while it comes", async () => {
    const answered = {
      answer: "A white whale [[1]], it is said [[2]].",
      sources: [{ chapterId: "c2", blockId: "c2-b3", offset: 4, quote: "a white whale", before: "of ", after: " that", part: 0.5 }],
      next: ["Why is it white?"],
    };
    vi.mocked(streamAsk).mockImplementation(async (_body, onAnswer) => {
      onAnswer({ answer: "A white", sources: [] });
      return answered;
    });
    const ask = useAsk(note, "book", onTurns, onBusy);

    ask.ask("What is it?", "book");
    // One question at a time.
    ask.ask("And again?", "book");
    expect(state().pending).toEqual({ question: "What is it?", scope: "book", answer: "A white", sources: [] });
    await settled();

    expect(streamAsk).toHaveBeenCalledTimes(1);
    expect(vi.mocked(streamAsk).mock.calls[0]?.[0]).toEqual({
      bookId: "book", chapterId: "c1", blockId: "c1-b4", quote: "the whale", offset: 7, question: "What is it?", scope: "book", lang: "bn",
      history: [{ question: "Who tells it?", answer: "Ishmael [[1]]." }],
    });
    // The second mark has no source: it is not kept.
    const turn: AskTurn = { question: "What is it?", scope: "book", answer: "A white whale [[1]], it is said.", sources: answered.sources };
    expect(onTurns.mock.calls).toEqual([[note, [first, turn]]]);
    expect(onBusy.mock.calls).toEqual([["a1", true], ["a1", false]]);
    // What the answer leads on to is offered under it, and is no part of the thread that is kept.
    expect(state()).toMatchObject({ kept: [first, turn], pending: null, returned: null, next: ["Why is it white?"] });

    // It belongs to the last answer only: the next question takes it away.
    ask.ask("Why is it white?", "read");
    expect(state().next).toEqual([]);
    await settled();
  });

  it("should put a second model's answer beside the first one, without telling that model what the first one said", async () => {
    const by = { id: "s2:deepseek-chat", name: "DeepSeek V3", service: "Experimental" };
    vi.mocked(streamAsk).mockResolvedValue({ answer: "A sailor.", sources: [], next: [], by });
    const later: AskTurn = { question: "Where is he?", scope: "read", answer: "At sea.", sources: [] };
    const ask = useAsk({ ...note, turns: [first, later] }, "book", onTurns, onBusy);

    ask.ask(first.question, "read", { by, model: by.id, again: 0 });
    await settled();

    expect(vi.mocked(streamAsk).mock.calls[0]?.[0]).toMatchObject({ question: first.question, model: by.id, history: [] });
    const second: AskTurn = { question: first.question, scope: "read", answer: "A sailor.", sources: [], by, again: true };
    expect(onTurns.mock.calls[0]?.[1]).toEqual([first, second, later]);
    expect(state().newest).toBe(0);
  });

  it("should not keep an answer that failed, and give the question back with the server's sentence", async () => {
    // A cut connection may do better the next time. A question DeepRead itself turns down will not.
    const failures = [
      { error: new ApiFailure("cut_off", "The answer stopped before it was finished.", 502), retry: true },
      { error: new ApiFailure("ai_not_installed", "Claude Code is not installed on this computer.", 409), retry: false },
    ];
    for (const { error, retry } of failures) {
      hook.effects = [];
      vi.clearAllMocks();
      vi.mocked(streamAsk).mockRejectedValue(error);
      const ask = useAsk(note, "book", onTurns, onBusy);

      ask.ask("What is it?", "read");
      await settled();

      expect(onTurns).not.toHaveBeenCalled();
      expect(onBusy.mock.calls).toEqual([["a1", true], ["a1", false]]);
      expect(state()).toMatchObject({ kept: [], pending: null, returned: { question: "What is it?", message: error.message, retry }, next: [] });
    }
  });

  it("should stop the answer when the card goes away or the reader stops it, and keep nothing of it", async () => {
    for (const end of ["unmount", "stop"] as const) {
      hook.effects = [];
      vi.clearAllMocks();
      let signal: AbortSignal | undefined;
      vi.mocked(streamAsk).mockImplementation((_body, _onAnswer, given) => {
        signal = given;
        return new Promise((_resolve, reject) => given?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
      });
      const ask = useAsk(note, "book", onTurns, onBusy);

      ask.ask("What is it?", "read");
      if (end === "stop") ask.stop();
      else for (const effect of hook.effects) (effect() as () => void)();
      await settled();

      expect(signal?.aborted).toBe(true);
      expect(onTurns).not.toHaveBeenCalled();
      expect(onBusy.mock.calls).toEqual([["a1", true], ["a1", false]]);
      if (end === "stop") expect(state()).toMatchObject({ kept: [], pending: null, returned: { question: "What is it?", message: null, retry: false }, next: [] });
    }
  });

  it("should ask by itself a question that was asked aloud as its card opens, once, and tell how it and a later one go", async () => {
    vi.mocked(streamAsk).mockResolvedValueOnce({ answer: "A whale [[1]].", sources: first.sources, next: [] });
    const told = vi.fn();
    const card = askAloud("a1", "What is it?", told);
    // Its card is not on the page yet.
    expect(streamAsk).not.toHaveBeenCalled();
    const ask = useAsk(note, "book", onTurns, onBusy);
    for (const effect of [...hook.effects, ...hook.effects]) effect();
    expect(vi.mocked(streamAsk).mock.calls.map(([body]) => [body.question, body.scope])).toEqual([["What is it?", "read"]]);
    await settled();
    expect(told.mock.calls.map(([event]) => event)).toEqual([
      { kind: "asking", question: "What is it?" },
      { kind: "answer", turn: expect.objectContaining({ question: "What is it?", answer: "A whale [[1]]." }) },
    ]);

    // The next question in that card is told too, until whoever listened has heard enough.
    vi.mocked(streamAsk).mockRejectedValue(new Error("No helper."));
    ask.ask("Why?", "read");
    await settled();
    expect(told).toHaveBeenLastCalledWith({ kind: "none", message: "No helper." });
    card.end();
    ask.ask("Why?", "read");
    await settled();
    expect(told).toHaveBeenCalledTimes(4);

    // Asked aloud again while an answer is still written in the card: the new question takes its place.
    vi.mocked(streamAsk).mockImplementation(() => new Promise(() => {}));
    askAloud("a1", "First?", vi.fn());
    const second = vi.fn();
    askAloud("a1", "Second?", second);
    expect(vi.mocked(streamAsk).mock.calls.slice(-2).map(([body, , signal]) => [body.question, signal?.aborted])).toEqual([
      ["First?", true],
      ["Second?", false],
    ]);
    expect(second.mock.calls.map(([event]) => event)).toEqual([{ kind: "asking", question: "Second?" }]);

    // One that the reader corrects first is put into the box, and not asked.
    const third = vi.fn();
    askAloud("a1", "Third?", third, true);
    expect(streamAsk).toHaveBeenCalledTimes(5);
    expect(state()).toMatchObject({ pending: null, returned: { question: "Third?", message: null, unsent: true } });
    expect(third.mock.calls.map(([event]) => event)).toEqual([{ kind: "none", message: null }]);
  });
});
