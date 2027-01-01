import { beforeEach, expect, it, vi } from "vitest";
import type { AloudEvent } from "./ask/useAsk.ts";
import type { Listen } from "./useListen.ts";
import { useListenAsk, type ListenAsking, type ListenAsks } from "./useListenAsk.ts";

/** Just enough of React to run one hook: its state is kept, and its effects run again when what they watch changes. */
const react = vi.hoisted(() => ({ cells: [] as Array<Record<string, unknown>>, next: 0, dirty: false, effects: [] as Array<{ stop?: () => void; run: () => void }> }));
vi.mock("react", () => {
  const cell = (first: Record<string, unknown> = {}) => (react.cells[react.next++] ??= first);
  return {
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
      const before = kept.deps as unknown[] | undefined;
      kept.deps = deps;
      if (!before || !deps || deps.some((value, at) => !Object.is(value, before[at]))) react.effects.push({ stop: kept.stop as () => void, run: () => void (kept.stop = effect()) });
    },
  };
});
/** The microphone that is on, if one is, and the voice an answer gets on this device. */
const page = vi.hoisted(() => ({ by: null as object | null, voice: {} as { lang?: string } | null, read: [] as Array<{ answer: string; rate: number; onEnd: () => void }>, cancelled: 0 }));
vi.mock("../hear/hearing.ts", () => ({ useHearing: () => ({ by: page.by, lang: page.by ? "en" : null }), cancelHearing: () => void page.cancelled++ }));
vi.mock("../hear/offer.ts", () => ({ useHearOffer: () => ({ languages: ["en"], lang: "en", told: true }) }));
vi.mock("./answerVoice.ts", () => ({
  voiceFor: () => page.voice,
  readAloud: (answer: string, { rate, onEnd }: { rate: number; onEnd: () => void }) => (page.read.push({ answer, rate, onEnd }), () => {}),
}));

const sentence = { chapterId: "c1", blockId: "c1-b2", quote: "The pond froze.", offset: 40 };
/** Each hold of the voice, in order: how it was ended, if it was. */
let holds: Array<{ ended: boolean | null; taken?: () => void }>;
let listen: Listen;
let told: (event: AloudEvent) => void;
let asks: ListenAsks;
let asking: ListenAsking;
/** What the hook listens for on the window: the reader moving the page. */
const onWindow: Record<string, () => void> = {};
vi.stubGlobal("window", { addEventListener: (type: string, heard: () => void) => void (onWindow[type] = heard), removeEventListener: () => {} });
/** The book is read again. */
const goesOn = () => {
  then(() => (listen = { ...listen, playing: false }));
  then(() => (listen = { ...listen, playing: true }));
};
function draw(): void {
  do {
    react.dirty = false;
    react.next = 0;
    react.effects = [];
    asking = useListenAsk(listen, 1.2, asks);
    for (const { stop } of react.effects) stop?.();
    for (const { run } of react.effects) run();
  } while (react.dirty);
}
const then = (what: () => void) => (what(), draw());
/** The reader taps the microphone, says `question` and stops. */
const ask = (question: string) => {
  then(() => (asking.speak.onTap!(), (page.by = {})));
  then(() => (asking.speak.onWords(question), (page.by = null), asking.speak.onOver!(true)));
};

beforeEach(() => {
  react.cells = [];
  holds = [];
  Object.assign(page, { by: null, voice: {}, read: [], cancelled: 0 });
  const hold: Listen["hold"] = (taken) => {
    const mine: (typeof holds)[number] = { ended: null, taken };
    holds.push(mine);
    return (goOn) => void (mine.ended = goOn);
  };
  listen = { playing: true, sentence, hold, showSentence: vi.fn() } as unknown as Listen;
  asks = { asks: [], onRemove: vi.fn(), onAskAloud: vi.fn((_passage, _question, hears) => ((told = hears), { id: "n1", made: true, stop: vi.fn(), end: vi.fn(), focus: vi.fn() })) };
  draw();
});

it("should hold the voice in the tap, ask at Stop about the sentence it was stopped in, read the answer aloud and only then let the book go on", () => {
  then(() => asking.speak.onTap!());
  expect(holds).toHaveLength(1);
  then(() => (page.by = {}));
  // Its own microphone is not a second reason to hold the voice.
  expect(holds).toHaveLength(1);
  then(() => (asking.speak.onWords(" Why did it freeze? "), (page.by = null), asking.speak.onOver!(true)));
  expect(asks.onAskAloud).toHaveBeenCalledWith(sentence, "Why did it freeze?", expect.any(Function));
  expect(asking).toMatchObject({ asked: { question: "Why did it freeze?" }, line: null });
  expect(holds[0]!.ended).toBeNull();

  then(() => told({ kind: "answer", turn: { question: "Why did it freeze?", scope: "read", answer: "It was cold [[1]].", sources: [] } }));
  expect(page.read).toMatchObject([{ answer: "It was cold [[1]].", rate: 1.2 }]);
  expect(asking).toMatchObject({ asked: null, line: "Reading the answer. The book goes on after it.", occupied: true });
  expect(holds[0]!.ended).toBeNull();
  then(() => page.read[0]!.onEnd());
  expect(holds[0]!.ended).toBe(true);
  expect(asking).toMatchObject({ line: null, occupied: false });
  // The card may have taken the page: the sentence read again is brought back into view, once.
  goesOn();
  goesOn();
  expect(listen.showSentence).toHaveBeenCalledTimes(1);

  // Not under a reader who has moved the page themselves since the answer came.
  ask("And then?");
  then(() => told({ kind: "answer", turn: { question: "And then?", scope: "read", answer: "It thawed.", sources: [] } }));
  onWindow.wheel!();
  then(() => page.read[1]!.onEnd());
  goesOn();
  expect(listen.showSentence).toHaveBeenCalledTimes(1);
});

it("should leave the book waiting for Play, with a line that says why, when nothing was said, no answer came or no voice can read it", () => {
  then(() => (asking.speak.onTap!(), (page.by = {})));
  then(() => ((page.by = null), asking.speak.onOver!(false)));
  expect(asks.onAskAloud).not.toHaveBeenCalled();
  expect(holds.at(-1)!.ended).toBe(false);

  ask("Why?");
  then(() => told({ kind: "none", message: "The AI helper cannot answer right now." }));
  expect(holds.at(-1)!.ended).toBe(false);
  expect(asking.line).toBe("No answer came. Press Play to go on.");

  page.voice = null;
  ask("Why?");
  then(() => told({ kind: "answer", turn: { question: "Why?", scope: "read", answer: "শীত ছিল।", sources: [] } }));
  expect(page.read).toHaveLength(0);
  expect(holds.at(-1)!.ended).toBe(false);
  expect(asking.line).toBe("This device has no voice for the answer, so it is only shown. Press Play to go on.");

  // Play while the question is on its way: the player has the voice, and the answer is not read over the book.
  page.voice = {};
  ask("Why?");
  then(() => holds.at(-1)!.taken!());
  then(() => told({ kind: "answer", turn: { question: "Why?", scope: "read", answer: "It was cold.", sources: [] } }));
  expect(page.read).toHaveLength(0);
});

it("should hold the voice while any other microphone on the page is on, and let the book go on when it is off", () => {
  then(() => (page.by = {}));
  expect(holds).toMatchObject([{ ended: null }]);
  // What the player says about the book's voice would lie over the card the reader speaks in.
  expect(asking.occupied).toBe(true);
  then(() => (page.by = null));
  expect(holds).toMatchObject([{ ended: true }]);
  expect(asking.occupied).toBe(false);
});
