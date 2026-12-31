import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { QuestionNote } from "../../shared/types.ts";
import { NoteCard } from "./NoteCard.tsx";

// prefs.ts applies the saved look to the page as it loads; these tests have no page.
vi.mock("../prefs.ts", () => ({ useReadingLayout: () => "scroll" }));

describe("NoteCard", () => {
  it("should render a saved answer from the note without relying on the AI cache", () => {
    const note: QuestionNote = {
      id: "q1", chapterId: "c2", blockId: "c2-b1", quote: "What is known?", lang: "bn", mode: "simple",
      offset: 8, savedAnswer: "A durable answer chosen by the reader.",
    };
    const html = renderToStaticMarkup(
      <NoteCard note={note} bookId="book" latest actions={{ onCloseNote() {}, onSaveAnswer() {}, onKeepAnswer() {}, onDeeper() {}, handoffFor: () => null, onSent() {}, onChooseHandoff() {}, onSaveReflection() {} }} />,
    );
    expect(html).toContain("A durable answer chosen by the reader.");
    expect(html).toContain("Saved to notebook");
    expect(html).not.toContain("Reading the passage...");
  });

  it("should show an answer kept as it finished at once, without asking the AI, and still offer the notebook", () => {
    const note: QuestionNote = {
      id: "q2", chapterId: "c2", blockId: "c2-b1", quote: "What is known?", lang: "bn", mode: "simple",
      offset: 8, answer: "An answer kept as it arrived.",
    };
    const html = renderToStaticMarkup(
      <NoteCard note={note} bookId="book" latest actions={{ onCloseNote() {}, onSaveAnswer() {}, onKeepAnswer() {}, onDeeper() {}, handoffFor: () => null, onSent() {}, onChooseHandoff() {}, onSaveReflection() {} }} />,
    );
    expect(html).toContain("An answer kept as it arrived.");
    expect(html).not.toContain("Reading the passage...");
    // Kept is not saved: the notebook keeps what the reader chooses.
    expect(html).toContain("Save to notebook");
    expect(html).not.toContain("Saved to notebook");
  });

  it("should fold an older answer to one button that says what it is and what it is about, and always offer to fold an open one", () => {
    const note: QuestionNote = {
      id: "q3", chapterId: "c2", blockId: "c2-b1", quote: "What is known?", lang: "bn", mode: "simple",
      offset: 8, answer: "An answer in one part.",
    };
    const render = (latest: boolean) => renderToStaticMarkup(
      <NoteCard note={note} bookId="book" latest={latest} actions={{ onCloseNote() {}, onSaveAnswer() {}, onKeepAnswer() {}, onDeeper() {}, handoffFor: () => null, onSent() {}, onChooseHandoff() {}, onSaveReflection() {} }} />,
    );
    expect(render(false)).toMatch(/<button[^>]*class="note-line"[^>]*aria-expanded="false"[^>]*>(?:(?!<\/button>).)*Explanation(?:(?!<\/button>).)*What is known\?/);
    expect(render(true)).not.toContain("note-line");
    expect(render(true)).toMatch(/<button[^>]*aria-expanded="true"[^>]*>Show less</);
  });
});
