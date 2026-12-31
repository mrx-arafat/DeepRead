import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NoteBox } from "./NoteBox.tsx";

// prefs.ts applies the saved look to the page as it loads; these tests have no page.
vi.mock("../prefs.ts", () => ({ useReadingLayout: () => "scroll" }));

const draft = { id: "n1", chapterId: "c1", blockId: "b2", quote: "the table is hard", offset: 20 };
const box = (saved?: string) => renderToStaticMarkup(<NoteBox draft={draft} saved={saved} latest onSave={() => {}} onCancel={() => {}} />);

describe("NoteBox", () => {
  it("should show the passage and a place to write, with nothing to save until something is written", () => {
    const html = box();
    expect(html).toContain("the table is hard");
    expect(html).toMatch(/<textarea[^>]*aria-label="Your note"[^>]*><\/textarea>/);
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""[^>]*>Save<\/button>/);
    expect(html).toContain(">Cancel</button>");
  });

  it("should open a note the reader wrote before with its words, ready to save", () => {
    const html = box("Hard to the hand, not to the eye.");
    expect(html).toMatch(/<textarea[^>]*>Hard to the hand, not to the eye\.<\/textarea>/);
    expect(html).not.toMatch(/<button type="submit"[^>]*disabled/);
  });
});
