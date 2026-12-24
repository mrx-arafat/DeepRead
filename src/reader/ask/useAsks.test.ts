import { describe, expect, it } from "vitest";
import { bookMap } from "../../../shared/bookPlace.ts";
import { applyNoteChange } from "../../../shared/notes.ts";
import type { AskNote, AskTurn, Block, Note } from "../../../shared/types.ts";
import { askHere, askSavedChange, askTurnsChange, shownAsks } from "./useAsks.ts";

const turn = (question: string): AskTurn => ({ question, scope: "read", answer: `About ${question} [[1]]`, sources: [{ chapterId: "c1", blockId: "c1-b1", offset: 0, quote: "A line", before: "", after: "", part: 0 }] });
const ask = (id: string, turns: AskTurn[] = []): AskNote => ({ id, chapterId: "c1", blockId: "c1-b2", quote: "the passage", offset: 4, lang: "bn", mode: "ask", turns });
const highlight: Note = { id: "h1", chapterId: "c1", blockId: "c1-b2", quote: "the passage", offset: 4, lang: "bn", mode: "highlight", color: "yellow" };

describe("the reader's asks", () => {
  it("should show a draft and the note it becomes as one card in one place", () => {
    const first = ask("a1", [turn("one")]);
    const draft = ask("a2");
    const other = ask("a3");
    expect(shownAsks([highlight, first], [draft, other]).map((note) => note.id)).toEqual(["a1", "a2", "a3"]);

    // The first answer has finished: the note is kept, and for one render the draft is still in the page's memory.
    const kept = applyNoteChange([highlight, first], askTurnsChange([highlight, first], draft, "a2", [turn("two")])!);
    const shown = shownAsks(kept, [draft, other]);
    expect(shown.map((note) => note.id)).toEqual(["a1", "a2", "a3"]);
    expect(shown[1]!.turns).toEqual([turn("two")]);
  });

  it("should keep a later answer with the same note, in its own place in the list", () => {
    const notes: Note[] = [ask("a1", [turn("one")]), highlight];
    const change = askTurnsChange(notes, undefined, "a1", [turn("one"), turn("two")]);
    const after = applyNoteChange(notes, change!);
    expect(after.map((note) => note.id)).toEqual(["a1", "h1"]);
    expect((after[0] as AskNote).turns.map((item) => item.question)).toEqual(["one", "two"]);
  });

  it("should not bring back a thread removed while its answer was coming, nor keep one with no answer", () => {
    expect(askTurnsChange([highlight], undefined, "gone", [turn("late")])).toBeNull();
    expect(askTurnsChange([highlight], ask("a2"), "a2", [])).toBeNull();
  });

  it("should put an ask in the notebook and take it out again without moving it", () => {
    const notes: Note[] = [ask("a1", [turn("one")]), highlight];
    const saved = applyNoteChange(notes, askSavedChange(notes, "a1", true)!);
    expect(saved.map((note) => note.id)).toEqual(["a1", "h1"]);
    expect(saved[0]).toMatchObject({ saved: true, turns: [turn("one")] });
    const taken = applyNoteChange(saved, askSavedChange(saved, "a1", false)!);
    expect(taken.map((note) => note.id)).toEqual(["a1", "h1"]);
    expect("saved" in taken[0]!).toBe(false);
    // A draft has nothing to save yet.
    expect(askSavedChange(notes, "a2", true)).toBeNull();
  });

  it("should end the pages an answer may use with the block the asked words end in, and with the chapter for its own question", () => {
    // Two chapters of the same length: the second is the book's second half.
    const pages = bookMap([{ id: "c1", wordCount: 100 }, { id: "c2", wordCount: 100 }]);
    // 40 letters in all. The page number is not shown, but it is counted, as the server counts it for a source's place.
    const all: Block[] = [
      { id: "b1", type: "paragraph", text: "Night came", page: 1 },
      { id: "foot", type: "paragraph", text: "12345", page: 1, hidden: true },
      { id: "b2", type: "paragraph", text: "Rain fell.", page: 1 },
      { id: "b3", type: "paragraph", text: "No one saw him.", page: 1 },
    ];
    const shown = all.filter((block) => !block.hidden);
    const here = (ask: Pick<AskNote, "blockId" | "quote" | "offset">) => askHere(pages, all, shown, { chapterId: "c2", ...ask });
    // A passage: to the end of its block, a quarter into the chapter.
    expect(here({ blockId: "b1", quote: "Night", offset: 0 })).toBe(0.625);
    // Words chosen over two paragraphs: to the end of the second.
    expect(here({ blockId: "b1", quote: "came\nRain", offset: 6 })).toBe(0.8125);
    // The chapter's own question: the chapter whole.
    expect(here({ blockId: "b3", quote: "" })).toBe(1);
  });
});
