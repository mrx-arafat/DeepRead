import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyNoteChange } from "../../shared/notes.ts";
import type { NoteChange } from "../../shared/notes.ts";
import type { Note, QuestionNote } from "../../shared/types.ts";
import { useNotes } from "./useNotes.ts";

// A small stand-in for React that keeps hook state between renders, so the hook can be driven like a reader would.
const hooks = vi.hoisted(() => ({
  refs: [] as Array<{ current: unknown }>,
  states: [] as unknown[],
  effects: [] as Array<{ effect: () => void | (() => void); dependencies?: unknown[]; cleanup?: void | (() => void); ran: boolean }>,
  refAt: 0,
  stateAt: 0,
  effectAt: 0,
  server: { notes: [] as unknown[], sent: [] as unknown[] },
}));
vi.mock("react", () => ({
  useRef: (initial: unknown) => hooks.refs[hooks.refAt++] ?? (hooks.refs[hooks.refAt - 1] = { current: initial }),
  useState: (initial: unknown) => {
    const index = hooks.stateAt++;
    if (!(index in hooks.states)) hooks.states[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.states[index], (value: unknown) => { hooks.states[index] = typeof value === "function" ? value(hooks.states[index]) : value; }];
  },
  useCallback: (callback: unknown) => callback,
  useMemo: (compute: () => unknown) => compute(),
  useEffectEvent: (callback: unknown) => callback,
  useEffect: (effect: () => void | (() => void), dependencies?: unknown[]) => {
    const index = hooks.effectAt++;
    const previous = hooks.effects[index];
    const same = previous && dependencies && previous.dependencies && dependencies.every((value, at) => Object.is(value, previous.dependencies?.[at]));
    hooks.effects[index] = same ? previous : { effect, dependencies, cleanup: previous?.cleanup, ran: false };
  },
}));
vi.mock("../profiles/session.tsx", () => ({ useSession: () => ({ info: null }) }));
vi.mock("../deviceTier.ts", () => ({ TIER_PARAMS: { low: { notesPollMs: 0 } }, useDeviceTier: () => "low" }));
vi.mock("../api.ts", async (original) => ({
  ...(await original<typeof import("../api.ts")>()),
  api: {
    getNotes: async () => hooks.server.notes,
    changeNote: async (_bookId: string, change: NoteChange) => {
      hooks.server.sent.push(change);
      hooks.server.notes = applyNoteChange(hooks.server.notes as Note[], change);
    },
  },
}));

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
  };
}

const question = (id: string, extra: Partial<QuestionNote> = {}): QuestionNote => ({ id, chapterId: "c1", blockId: `c1-${id}`, quote: `quote ${id}`, lang: "bn", mode: "simple", offset: 0, ...extra });
const ids = (notes: Note[]) => notes.map((note) => note.id);
const serverIds = () => ids(hooks.server.notes as Note[]);

/** Draws the hook again and starts the effects that need it, as React does after a render. */
function render() {
  hooks.refAt = hooks.stateAt = hooks.effectAt = 0;
  const notes = useNotes("book", "bn");
  for (const entry of hooks.effects) {
    if (entry.ran) continue;
    entry.ran = true;
    entry.cleanup = entry.effect();
  }
  return notes;
}

/** Lets the notes load and any change settle, then draws again. */
async function settle() {
  render();
  await new Promise((resolve) => setTimeout(resolve, 0));
  return render();
}

async function open(start: Note[]) {
  hooks.server.notes = start;
  return settle();
}

describe("useNotes", () => {
  beforeEach(() => {
    hooks.refs = [];
    hooks.states = [];
    hooks.effects = [];
    hooks.server = { notes: [], sent: [] };
    const target = { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
    vi.stubGlobal("document", target);
    vi.stubGlobal("window", target);
    vi.stubGlobal("localStorage", memoryStorage());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("should put a removed note back where it was, between the notes it sat between", async () => {
    let view = await open([question("a"), question("b"), question("c")]);
    view.removeNote("b");
    view = await settle();
    expect(ids(view.notes)).toEqual(["a", "c"]);
    expect(view.removed?.id).toBe("b");

    view.restoreNote();
    view = await settle();
    expect(ids(view.notes)).toEqual(["a", "b", "c"]);
    expect(view.removed).toBeNull();
    expect(serverIds()).toEqual(["a", "b", "c"]);
  });

  it("should let only the note removed last come back, and nothing once the reader lets it go", async () => {
    let view = await open([question("a"), question("b"), question("c")]);
    view.removeNote("a");
    view = await settle();
    view.removeNote("c");
    view = await settle();
    expect(view.removed?.id).toBe("c");

    view.forgetRemoved();
    view = await settle();
    expect(view.removed).toBeNull();
    view.restoreNote();
    view = await settle();
    expect(ids(view.notes)).toEqual(["b"]);
  });

  it("should give way to the same question asked again since, when the removed note is put back", async () => {
    let view = await open([question("a"), question("b")]);
    view.removeNote("a");
    view = await settle();
    // The reader asks the very same thing about the same words again, then changes their mind about the removal.
    view.addNote({ chapterId: "c1", blockId: "c1-a", quote: "quote a", mode: "simple", offset: 0 });
    view = await settle();
    expect(view.notes).toHaveLength(2);

    view.restoreNote();
    view = await settle();
    expect(ids(view.notes)).toEqual(["a", "b"]);
  });

  it("should ignore removing a note that is not there", async () => {
    let view = await open([question("a")]);
    view.removeNote("nope");
    view = await settle();
    expect(view.removed).toBeNull();
    expect(ids(view.notes)).toEqual(["a"]);
    expect(hooks.server.sent).toEqual([]);
  });

  it("should replace a question asked again, and show the new card as the newest", async () => {
    let view = await open([question("a"), question("b")]);
    view.addNote({ chapterId: "c1", blockId: "c1-a", quote: "quote a", mode: "simple", offset: 0 });
    view = await settle();
    expect(view.notes.map((note) => note.quote)).toEqual(["quote b", "quote a"]);
    expect(view.notes.every((note) => note.lang === "bn")).toBe(true);
  });

  it("should keep a finished answer with its card without moving the card", async () => {
    let view = await open([question("a"), question("b")]);
    view.keepAnswer(question("a"), "The answer.");
    view = await settle();
    expect(ids(view.notes)).toEqual(["a", "b"]);
    expect(view.notes[0]).toMatchObject({ answer: "The answer." });
  });

  it("should not let a late streamed answer overwrite one the reader saved, or bring back a removed card", async () => {
    let view = await open([question("a"), question("b")]);
    view.saveAnswer(question("a"), "Saved by the reader.");
    view = await settle();
    // The stream finishes afterwards with its own text, from a card that has not seen the save.
    view.keepAnswer(question("a"), "Late streamed text.");
    view.removeNote("b");
    view = await settle();
    view.keepAnswer(question("b"), "Too late, b is gone.");
    view = await settle();
    expect(view.notes).toHaveLength(1);
    expect(view.notes[0]).toMatchObject({ id: "a", savedAnswer: "Saved by the reader." });
    expect(view.notes[0]!.answer).toBeUndefined();
  });

  it("should save the answer the reader chose with the question, keeping the rest of the card", async () => {
    let view = await open([question("a", { answer: "Streamed." })]);
    view.saveAnswer(view.notes[0]!, "Chosen.");
    view = await settle();
    expect(view.notes).toEqual([question("a", { answer: "Streamed.", savedAnswer: "Chosen." })]);
  });

  it("should keep a card where it is when the reader saves its answer to the notebook", async () => {
    let view = await open([question("a"), question("b")]);
    view.saveAnswer(view.notes[0]!, "Chosen.");
    view = await settle();
    expect(ids(view.notes)).toEqual(["a", "b"]);
  });

  it("should keep highlights and reflections out of the cards, and edit a reflection in place", async () => {
    let view = await open([question("a")]);
    view.addHighlight({ chapterId: "c1", blockId: "c1-h", quote: "marked", offset: 2, color: "yellow" });
    view.saveReflection({ chapterId: "c1", blockId: "c1-r", quote: "thought", offset: 4 }, "my thought");
    view = await settle();
    expect(ids(view.notes)).toEqual(["a"]);
    expect(view.highlights).toHaveLength(1);
    expect(view.reflections).toHaveLength(1);
    expect(view.allNotes).toHaveLength(3);

    const reflection = view.reflections[0]!;
    view.saveReflection(reflection, "my better thought", reflection.id);
    view = await settle();
    expect(view.reflections).toHaveLength(1);
    expect(view.reflections[0]).toMatchObject({ id: reflection.id, text: "my better thought" });
  });
});
