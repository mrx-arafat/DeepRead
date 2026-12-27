import { describe, expect, it } from "vitest";
import type { BookDetail, Note } from "../../shared/types.ts";
import { exportNotebookMarkdown } from "./notebookExport.ts";

const book = {
  title: "The *Reader*",
  author: "A. <Writer>",
  chapters: [{ id: "c1", title: "Chapter #1", startPage: 1, endPage: 2, wordCount: 100 }],
} satisfies Pick<BookDetail, "title" | "author" | "chapters">;

const entries = [
  { id: "h1", chapterId: "c1", blockId: "b1", quote: "A *quoted* line\n# not a heading", lang: "bn", mode: "highlight", color: "yellow", offset: 4 },
  { id: "r1", chapterId: "c1", blockId: "b2", quote: "The source", lang: "bn", mode: "reflection", offset: 12, text: "My [thought](evil)\n<script>alert(1)</script>" },
  { id: "q1", chapterId: "c1", blockId: "b3", quote: "Why?", lang: "bn", mode: "simple", savedAnswer: "An AI answer\n## not a heading" },
  { id: "q2", chapterId: "c1", blockId: "b4", quote: "Unsaved?", lang: "bn", mode: "word" },
] as Note[];

describe("exportNotebookMarkdown", () => {
  it("exports only selected saved material with attribution and stable location", () => {
    const markdown = exportNotebookMarkdown({ book, entries, selectedIds: new Set(["h1", "r1", "q1", "q2"]) });
    expect(markdown).toContain("# The \\*Reader\\*");
    expect(markdown).toContain("A\\. &lt;Writer&gt;");
    expect(markdown).toContain("## Chapter \\#1");
    expect(markdown).toContain("### Highlight");
    expect(markdown).toContain("> A \\*quoted\\* line\n> \\# not a heading");
    expect(markdown).toContain("### Reader reflection");
    expect(markdown).toContain("My \\[thought\\]\\(evil\\)");
    expect(markdown).toContain("&lt;script&gt;alert\\(1\\)&lt;/script&gt;");
    expect(markdown).toContain("### Saved AI answer");
    expect(markdown).toContain("An AI answer\n\\#\\# not a heading");
    expect(markdown).toContain("chapter: c1; block: b1; offset: 4");
    expect(markdown).toContain("chapter: c1; block: b2; offset: 12");
    expect(markdown).toContain("chapter: c1; block: b3; offset: not recorded");
    expect(markdown).not.toContain("Unsaved?");
  });

  it("never leaks unselected entries or Markdown structure from their content", () => {
    const markdown = exportNotebookMarkdown({ book, entries, selectedIds: new Set(["r1"]) });
    expect(markdown).toContain("Reader reflection");
    expect(markdown).not.toContain("A \\*quoted\\* line");
    expect(markdown).not.toContain("Saved AI answer");
    expect(markdown).not.toContain("Unsaved?");
    expect(markdown).not.toContain("[thought](evil)");
    expect(markdown).not.toContain("<script>");
  });

  it("uses a recorded question offset when one is available", () => {
    const question = { ...entries[2], offset: 7 } as Note;
    const markdown = exportNotebookMarkdown({ book, entries: [question], selectedIds: new Set(["q1"]) });
    expect(markdown).toContain("chapter: c1; block: b3; offset: 7");
    expect(markdown).not.toContain("not recorded");
  });

  it("exports a saved ask with every question, its answer in plain words, and the book's lines under it", () => {
    const ask = {
      id: "a1", chapterId: "c1", blockId: "b5", quote: "", lang: "bn", mode: "ask", saved: true,
      turns: [
        { question: "What is *matter*?", scope: "read", answer: "It is what we touch [[1]].\n\n**Outside the book:** Physics says more [[2]].", sources: [
          { chapterId: "c1", blockId: "b2", offset: 3, quote: "The table is # hard" },
          { chapterId: "c9", blockId: "b7", offset: 0, quote: "A later line" },
        ] },
        { question: "And mind?", scope: "book", answer: "Not said.", sources: [], by: { id: "m:a", name: "Model A" } },
        { question: "And mind?", scope: "book", answer: "It is, once.", sources: [], by: { id: "m:b", name: "Model B" }, again: true },
      ],
    } as Note;
    const markdown = exportNotebookMarkdown({ book, entries: [ask, { ...ask, id: "a2", saved: undefined } as Note], selectedIds: new Set(["a1", "a2"]) });
    expect(markdown).toContain("### Saved question");
    expect(markdown).toContain("Reader's question:\nWhat is \\*matter\\*?");
    expect(markdown).toContain("AI answer:\nIt is what we touch\\.\n\nOutside the book: Physics says more\\.");
    expect(markdown).toContain("Book quote (chapter: c1; block: b2; offset: 3):\n> The table is \\# hard");
    expect(markdown).toContain("Book quote (chapter: c9; block: b7; offset: 0):\n> A later line");
    // Two models answered this one: the question stands once, over both.
    expect(markdown.split("Reader's question:\nAnd mind?")).toHaveLength(2);
    expect(markdown).toMatch(/AI answer \(Model A\):\nNot said[\s\S]*AI answer \(Model B\):\nIt is, once/);
    expect(markdown).toContain("Source: chapter: c1; block: b5; offset: not recorded");
    // Asked about the chapter, so there is no passage to quote, and the one not saved is left out.
    expect(markdown.match(/### Saved question/g)).toHaveLength(1);
    expect(markdown).not.toContain("Book quote:\n> \n");
    expect(markdown).not.toContain("[[");
  });

  it("writes a thought about a chapter as a whole with no empty quotation over it", () => {
    const thought: Note = { id: "t1", chapterId: "c1", blockId: "b5", quote: "", lang: "bn", mode: "reflection", offset: 40, text: "What stayed" };
    const markdown = exportNotebookMarkdown({ book, entries: [thought], selectedIds: new Set(["t1"]) });
    expect(markdown).toContain("### Reader reflection\n\nReader's words:\nWhat stayed\n");
    expect(markdown).not.toContain("Book quote:");
  });
});
