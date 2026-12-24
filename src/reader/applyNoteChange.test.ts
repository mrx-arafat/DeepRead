import { describe, expect, it } from "vitest";
import { applyNoteChange, sameQuestion } from "../../shared/notes.ts";
import type { AskNote, HighlightNote, Note, QuestionNote, ReflectionNote } from "../../shared/types.ts";

const question = (id: string, extra: Partial<QuestionNote> = {}): QuestionNote => ({ id, chapterId: "c1", blockId: `c1-${id}`, quote: `quote ${id}`, lang: "bn", mode: "simple", offset: 0, ...extra });
const highlight = (id: string, extra: Partial<HighlightNote> = {}): HighlightNote => ({ id, chapterId: "c1", blockId: "c1-h", quote: "marked", lang: "bn", mode: "highlight", color: "yellow", offset: 0, ...extra });
const reflection = (id: string, extra: Partial<ReflectionNote> = {}): ReflectionNote => ({ id, chapterId: "c1", blockId: "c1-r", quote: "thought", lang: "bn", mode: "reflection", offset: 0, text: "mine", ...extra });
const turn = (text: string) => ({ question: `${text}?`, scope: "read" as const, answer: `${text}.`, sources: [] });
const ask = (id: string, turns: string[]): AskNote => ({ id, chapterId: "c1", blockId: "c1-q", quote: "asked", lang: "bn", mode: "ask", offset: 0, turns: turns.map(turn) });
const ids = (notes: Note[]) => notes.map((note) => note.id);

describe("applyNoteChange", () => {
  it("should put a removed note back before the note it sat before, and at the end when that note is gone", () => {
    const notes: Note[] = [question("a"), question("c")];
    expect(ids(applyNoteChange(notes, { kind: "put", note: question("b"), before: "c" }))).toEqual(["a", "b", "c"]);
    expect(ids(applyNoteChange(notes, { kind: "put", note: question("b"), before: "gone" }))).toEqual(["a", "c", "b"]);
    expect(ids(applyNoteChange(notes, { kind: "put", note: question("b"), before: null }))).toEqual(["a", "c", "b"]);
  });

  it("should remove only the note asked for, and nothing for an id it does not have", () => {
    const notes: Note[] = [question("a"), highlight("h"), question("b")];
    expect(ids(applyNoteChange(notes, { kind: "remove", id: "h" }))).toEqual(["a", "b"]);
    expect(applyNoteChange(notes, { kind: "remove", id: "nope" })).toEqual(notes);
  });

  it("should let the same question asked again replace the old card and show as the newest", () => {
    const notes: Note[] = [question("a"), question("b")];
    const again = question("a2", { blockId: "c1-a", quote: "quote a" });
    expect(ids(applyNoteChange(notes, { kind: "put", note: again, before: null }))).toEqual(["b", "a2"]);
  });

  it("should keep a different question about the same words, and two anchored occurrences of one phrase, apart", () => {
    const notes: Note[] = [question("a")];
    expect(applyNoteChange(notes, { kind: "put", note: question("a-deep", { blockId: "c1-a", quote: "quote a", mode: "deep" }), before: null })).toHaveLength(2);
    expect(applyNoteChange(notes, { kind: "put", note: question("a-later", { blockId: "c1-a", quote: "quote a", offset: 40 }), before: null })).toHaveLength(2);
  });

  it("should not let an answer kept on a device that had not seen the saved one erase the answer the reader saved", () => {
    const saved: Note[] = [question("a", { savedAnswer: "Chosen." })];
    expect(applyNoteChange(saved, { kind: "put", note: question("a", { answer: "Streamed." }), before: null })).toEqual(saved);
  });

  it("should not let a stale re-asked question erase the answer the reader saved", () => {
    const saved: Note[] = [question("a", { savedAnswer: "Chosen." })];
    expect(applyNoteChange(saved, { kind: "put", note: question("a-new", { blockId: "c1-a", quote: "quote a" }), before: null })).toBe(saved);
    // Asking again with an answer saved is a real replacement.
    expect(ids(applyNoteChange(saved, { kind: "put", note: question("a-new", { blockId: "c1-a", quote: "quote a", savedAnswer: "Again." }), before: null }))).toEqual(["a-new"]);
  });

  it("should not let a legacy question without a place replace the anchored one", () => {
    const anchored: Note[] = [question("a", { offset: 12 })];
    const legacy = question("a-old", { blockId: "c1-a", quote: "quote a", offset: undefined });
    expect(applyNoteChange(anchored, { kind: "put", note: legacy, before: null })).toBe(anchored);
    // The other way round, the anchored one takes over from the legacy one.
    expect(ids(applyNoteChange([legacy], { kind: "put", note: question("a", { offset: 12 }), before: null }))).toEqual(["a"]);
  });

  it("should let a highlight in a new colour replace the old one, and keep every reflection", () => {
    const notes: Note[] = [highlight("h1"), reflection("r1")];
    expect(applyNoteChange(notes, { kind: "put", note: highlight("h2", { color: "green" }), before: null })).toEqual([reflection("r1"), highlight("h2", { color: "green" })]);
    expect(ids(applyNoteChange(notes, { kind: "put", note: reflection("r2"), before: null }))).toEqual(["h1", "r1", "r2"]);
  });

  it("should keep two of the reader's own questions about one passage apart", () => {
    const notes: Note[] = [ask("a1", ["Who"])];
    expect(ids(applyNoteChange(notes, { kind: "put", note: ask("a2", ["Why"]), before: null }))).toEqual(["a1", "a2"]);
  });

  it("should not lose answers when a device that has not seen them saves the thread", () => {
    const notes: Note[] = [ask("a1", ["Who", "Why"])];
    const behind: AskNote = { ...ask("a1", ["Who"]), saved: true };
    expect(applyNoteChange(notes, { kind: "put", note: behind, before: null })).toEqual([{ ...ask("a1", ["Who", "Why"]), saved: true }]);
  });

  it("should replace a note with the same id in the place given", () => {
    const notes: Note[] = [question("a"), question("b"), question("c")];
    const edited = question("b", { savedAnswer: "Chosen." });
    expect(applyNoteChange(notes, { kind: "put", note: edited, before: "c" })).toEqual([question("a"), edited, question("c")]);
  });
});

describe("sameQuestion", () => {
  it("should never match reflections, even with the same passage", () => {
    expect(sameQuestion(reflection("r1"), reflection("r2"))).toBe(false);
  });

  it("should match highlights of the same words only at the same place", () => {
    expect(sameQuestion(highlight("h1"), highlight("h2", { color: "green" }))).toBe(true);
    expect(sameQuestion(highlight("h1"), highlight("h2", { offset: 5 }))).toBe(false);
  });
});
