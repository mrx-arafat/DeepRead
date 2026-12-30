import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { BookDetail, ConnectedPassage, Connection, Note } from "../../shared/types.ts";
import { Notebook } from "./Notebook.tsx";
import { NotebookNote } from "./NotebookNote.tsx";

const book = {
  id: "book", title: "A Reader's Book", author: null, pageCount: 2, chapterCount: 1, wordCount: 12,
  addedAt: "2026-10-07T00:00:00Z", progress: null, readingStatus: "reading", hasCover: false,
  chapters: [{ id: "c1", title: "First chapter", startPage: 1, endPage: 2, wordCount: 12 }], warnings: [],
} satisfies BookDetail;

const markdownAnswer = "**Picture this:** A *simple* case.\n\n**So here:** The **point** of it.";
const entries: Note[] = [
  { id: "h1", chapterId: "c1", blockId: "b1", quote: "Marked text", lang: "bn", mode: "highlight", color: "yellow", offset: 2 },
  { id: "r1", chapterId: "c1", blockId: "b2", quote: "Remember this", lang: "bn", mode: "reflection", offset: 3, text: "My thought" },
  { id: "q1", chapterId: "c1", blockId: "b3", quote: "Useful answer", lang: "bn", mode: "example", savedAnswer: markdownAnswer },
  { id: "q2", chapterId: "c1", blockId: "b4", quote: "Unsaved answer", lang: "bn", mode: "word" },
];

const connections = { linksOf: () => [], connect: () => null, parts: { bookId: "book", books: null, onOpen: () => {}, onRewrite: async () => true, onRemove: () => {} }, held: () => "", removedOf: () => null, undo: () => {}, said: "", failed: null, clearFailed: () => {} };
const actions = { saveReflection: () => {}, remove: () => {}, restore: () => {}, openSource: async () => true, retry: () => {}, discard: () => {} };

describe("Notebook", () => {
  it("lists kept entries by chapter as short rows, with plain previews, filters, selection and sync state", () => {
    const html = renderToStaticMarkup(createElement(Notebook, { book, entries, initialDraft: null, removed: null,
      syncState: { phase: "saved", pending: 0, durable: true }, connections, actions, onClose: () => {} }));
    expect(html).toContain("First chapter");
    for (const filter of ["All", "Highlights", "Answers", "Reflections"]) expect(html).toContain(filter);
    expect(html).toContain("Marked text");
    expect(html).toContain("My thought");
    expect(html).toContain("A simple case.");
    expect(html).not.toContain("**");
    expect(html).not.toContain("The point of it.");
    expect(html).not.toContain("Unsaved answer");
    expect(html).toContain("Export all");
    expect(html).toContain("Choose a note to read it here.");
    expect(html).toContain("Notes saved");
  });

  it("shows one chosen note in full, its answer formatted rather than as marks", () => {
    const html = renderToStaticMarkup(createElement(NotebookNote, { note: entries[2]!, chapterTitle: "First chapter",
      onBack: () => {}, onOpenSource: () => {}, onEdit: () => {}, onRemove: () => {} }));
    expect(html).toContain("Example");
    expect(html).toContain("Useful answer");
    expect(html).toContain("Picture this");
    expect(html).toContain("<strong>point</strong>");
    expect(html).not.toContain("**");
    expect(html).toContain("Open passage");
    expect(html).toContain("Remove saved answer");
  });

  it("offers the reflection editor for a selected passage", () => {
    const html = renderToStaticMarkup(createElement(Notebook, { book, entries: [],
      initialDraft: { chapterId: "c1", blockId: "b1", quote: "Selected line", offset: 0 }, removed: null,
      syncState: { phase: "saving", pending: 0, durable: true }, connections, actions, onClose: () => {} }));
    expect(html).toContain("Selected line");
    expect(html).toContain("Your reflection");
    expect(html).toContain("Save reflection");
  });

  it("says under a connection, and to a screen reader, that it waits for DeepRead, and not under one that does not", () => {
    const end = (quote: string): ConnectedPassage => ({ bookId: "book", bookTitle: "B", chapterId: "c1", chapterTitle: "One", blockId: "b1", quote });
    const link = (id: string) => ({ connection: { id, ends: [end("Marked text"), end(id)], why: `why ${id}`, madeAt: "2026-12-31T00:00:00.000Z" } satisfies Connection, other: end(id) });
    const waits = "Kept in this browser until DeepRead can save.";
    const held = { ...connections, linksOf: () => [link("sent"), link("held")], held: (id: string) => (id === "held" ? waits : ""), said: `Connected. ${waits}`, removedOf: () => `Connection removed. ${waits}` };
    const note = renderToStaticMarkup(createElement(NotebookNote, { note: entries[0]!, chapterTitle: "First chapter", connections: held,
      onBack: () => {}, onOpenSource: () => {}, onEdit: () => {}, onRemove: () => {} }));
    const [sent, waiting] = note.split("why held");
    expect([sent!.includes(waits), waiting!.split("Connection removed.")[0]!.includes(waits)]).toEqual([false, true]);
    // One taken off can be put back from the note it was taken off in.
    expect(note).toMatch(new RegExp(`Connection removed\\. ${waits}[^]*?Undo`));

    const html = renderToStaticMarkup(createElement(Notebook, { book, entries, initialDraft: null, removed: null,
      syncState: { phase: "saved", pending: 0, durable: true }, connections: held, actions, onClose: () => {} }));
    expect(html).toContain(`role="status">Connected. ${waits}</p>`);
  });

  it("keeps a removed entry in its own row with Undo, and puts no message over the list", () => {
    const html = renderToStaticMarkup(createElement(Notebook, { book, entries: entries.slice(1), initialDraft: null, removed: entries[0]!,
      syncState: { phase: "saved", pending: 0, durable: true }, connections: { ...connections, removedOf: () => "Connection removed.", failed: "Could not save." }, actions, onClose: () => {} }));
    // Where it was, before the entries that come after it in the book, still saying which passage it was.
    expect(html).toMatch(/data-entry="h1" data-removed=""[^]*?Removed[^]*?Undo[^]*?Marked text[^]*?data-entry="r1"/);
    // Over the list a message would push every row down as it came, and let them back up as it went.
    const overList = html.slice(0, html.indexOf("notebook__panes"));
    expect(overList).not.toMatch(/removed|Could not save|Undo/i);
    // "Notes saving" comes and goes with every change: under the list it takes room from the foot, and moves no row.
    expect(overList).not.toContain("note-sync");
    expect(html).toContain("Notes saved");
    // It is no longer an entry: not counted, and not exported.
    expect(html).toContain("2 entries");
    expect(html).toContain("Export all");
  });

  it("lists a saved ask by its first question, and shows every question with its answer and the marked lines of the book on slips under it", () => {
    const line = { chapterId: "c1", blockId: "b1", offset: 2, quote: "Marked text of the book", before: "…the words before ", after: " and those after…", part: 0.25 };
    const ask: Note = { id: "a1", chapterId: "c1", blockId: "b9", quote: "", lang: "bn", mode: "ask", saved: true, turns: [
      { question: "Who is speaking?", scope: "read", answer: "The narrator is [[1]], as later [[3]].", sources: [line, { ...line, quote: "A line the answer never marks" }, { ...line, chapterId: "c2", quote: "A line of another chapter" }] },
      { question: "And later?", scope: "book", answer: "Someone else.", sources: [] },
    ] };
    const list = renderToStaticMarkup(createElement(Notebook, { book, entries: [...entries, ask, { ...ask, id: "a2", saved: undefined }], initialDraft: null, removed: null,
      syncState: { phase: "saved", pending: 0, durable: true }, connections, actions, onClose: () => {} }));
    expect(list.match(/data-entry="a\d"/g)).toEqual(['data-entry="a1"']);
    expect(list).toMatch(/data-entry="a1"[^]*?Question<\/span><span class="notebook__preview">Who is speaking\?<\/span>/);

    const html = renderToStaticMarkup(createElement(NotebookNote, { note: ask, chapterTitle: "First chapter", titleOf: (id) => (id === "c2" ? "Second chapter" : "First chapter"),
      onBack: () => {}, onOpenSource: () => {}, onEdit: () => {}, onRemove: () => {} }));
    // Read as the reader sees it: the last word before a mark is in one piece with it.
    for (const words of ["Who is speaking?", "The narrator is", "And later?", "Someone else."]) expect(html.replace(/<[^>]*>/g, "")).toContain(words);
    expect(html).not.toContain("[[");
    // One slip for each line whose mark is in the answer, in the marks' order, with the words around the line.
    expect(html.match(/<mark>[^<]*<\/mark>/g)).toEqual(["<mark>Marked text of the book</mark>", "<mark>A line of another chapter</mark>"]);
    expect(html).toMatch(/…the words before (<\/span>)?<mark>Marked text of the book<\/mark> and those after…/);
    // Only a line from another chapter than the entry's is given its chapter's name.
    expect(html.match(/Second chapter/g)).toHaveLength(1);
    expect(html.match(/First chapter/g)).toHaveLength(1);
    // Asked about the chapter as a whole: no passage to quote.
    expect(html).not.toContain("notebook-note__quote");
    expect(html).toContain("Open passage");
    expect(html).toContain("Remove saved question");
  });
});
