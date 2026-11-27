import { describe, expect, it } from "vitest";
import { applyNoteChange, keepAnswerChange } from "../../shared/notes.ts";
import type { HighlightNote, Note, QuestionNote } from "../../shared/types.ts";

const question = (id: string, extra: Partial<QuestionNote> = {}): QuestionNote => ({ id, chapterId: "c1", blockId: `c1-${id}`, quote: `quote ${id}`, lang: "bn", mode: "simple", offset: 0, ...extra });
const highlight: HighlightNote = { id: "h", chapterId: "c1", blockId: "c1-h", quote: "marked", lang: "bn", mode: "highlight", color: "yellow", offset: 0 };

describe("keepAnswerChange", () => {
  it("keeps the answer with its question and leaves the question where it was in the list", () => {
    const notes: Note[] = [question("a"), question("b"), highlight, question("c")];
    // An older card finishing after newer ones were asked must not move to the end and become the newest.
    const change = keepAnswerChange(notes, "a", "Its answer.");
    expect(change).toEqual({ kind: "put", note: { ...question("a"), answer: "Its answer." }, before: "b" });
    expect(applyNoteChange(notes, change!).map((note) => note.id)).toEqual(["a", "b", "h", "c"]);
    expect(applyNoteChange(notes, change!)[0]).toMatchObject({ id: "a", answer: "Its answer." });
    // The last one stays last.
    expect(applyNoteChange(notes, keepAnswerChange(notes, "c", "x")!).map((note) => note.id)).toEqual(["a", "b", "h", "c"]);
  });

  it("keeps nothing when there is nothing to keep it with, or it already has an answer", () => {
    const notes: Note[] = [question("a", { answer: "kept" }), question("b", { savedAnswer: "saved" }), highlight, question("c")];
    expect(keepAnswerChange(notes, "gone", "x")).toBeNull();
    expect(keepAnswerChange(notes, "h", "x")).toBeNull();
    expect(keepAnswerChange(notes, "a", "x")).toBeNull();
    expect(keepAnswerChange(notes, "b", "x")).toBeNull();
    expect(keepAnswerChange(notes, "c", "x")).not.toBeNull();
  });
});
