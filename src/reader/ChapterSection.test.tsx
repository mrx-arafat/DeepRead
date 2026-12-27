import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { AskNote, BookDetail, Chapter } from "../../shared/types.ts";
import type { AskActions } from "./ask/useAsks.ts";
import { ChapterSection } from "./ChapterSection.tsx";
import type { TextActions } from "./ChapterText.tsx";

vi.mock("../prefs.ts", () => ({ useReadingLayout: () => "scroll", usePrefs: () => ({ chapterNotes: false }) }));
vi.mock("./useChapterTranslation.ts", () => ({
  useChapterTranslation: () => ({ status: "ready", blocks: { title: "Le titre", running: "En-tête", p1: "Le texte" } }),
}));

const book: BookDetail = {
  id: "book", title: "Test book", author: null, pageCount: 1, chapterCount: 1, wordCount: 3,
  addedAt: "", progress: null, readingStatus: "saved", hasCover: false, warnings: [], chapters: [],
};
const noop = () => {};
const actions: TextActions = {
  onWord: noop, onSelect: noop, onDismiss: noop, onBlank: noop, onCloseNote: noop, onSaveAnswer: noop, onKeepAnswer: noop,
  onDeeper: noop, handoffFor: () => null, onSent: noop, onChooseHandoff: noop, onSaveReflection: noop, onCloseSent: noop, onSaveSent: noop,
};
const render = (chapter: Chapter) => renderToStaticMarkup(
  <ChapterSection chapter={chapter} book={book} notes={[]} highlights={[]} reflections={[]} onSaveThought={noop} actions={actions} lang="fr" translate translateNow onTranslationRefused={noop} />,
);

it("renders the same rows, title translation and progress fields with hidden running matter as without it", () => {
  const original: Chapter = { id: "c1", title: "Title", startPage: 1, endPage: 1, blocks: [
    { id: "title", type: "heading", text: "Title", page: 1 },
    { id: "p1", type: "paragraph", text: "Body text", page: 1 },
  ] };
  const reviewed: Chapter = { ...original, blocks: [
    { id: "running", type: "heading", text: "Running head", page: 1, hidden: true },
    ...original.blocks,
    { id: "footer", type: "paragraph", text: "47", page: 1, hidden: true },
  ] };
  const html = render(reviewed);
  expect(html).toEqual(render(original));
  expect(html).toContain("Le titre");
  expect(html).toContain('data-block="p1"');
  expect(html).not.toContain('data-block="title"');
});

it("offers to ask about a chapter of 50 words or more after its text, and about a shorter one only when it has questions", () => {
  const chapter: Chapter = { id: "c1", title: "Title", startPage: 1, endPage: 1, blocks: [
    { id: "p1", type: "paragraph", text: "Body text", page: 1 },
    { id: "figure", type: "image", text: "", page: 1 },
    { id: "footer", type: "paragraph", text: "47", page: 1, hidden: true },
  ] };
  const askActions: AskActions = { onAsk: noop, onTurns: noop, onSave: noop, onRemove: noop, onOpenSource: noop, onBusy: noop, titleOf: () => undefined, pages: [] };
  const whole: AskNote = { id: "whole", chapterId: "c1", blockId: "p1", quote: "", lang: "fr", mode: "ask", turns: [{ question: "What is it about?", scope: "read", answer: "A body.", sources: [] }] };
  const show = (words: number, asks: AskNote[], given = chapter) => renderToStaticMarkup(
    <ChapterSection chapter={given} book={{ ...book, chapters: [{ id: "c1", title: "Title", wordCount: words } as BookDetail["chapters"][number]] }} notes={[]} highlights={[]}
      reflections={[]} onSaveThought={noop} actions={actions} asks={asks} askActions={askActions} lang="fr" translate={false} onTranslationRefused={noop} />,
  );
  // After the text, closed until the reader asks for it. A short chapter, too: it gets no preview and no summary.
  const plain = show(50, []);
  expect(plain.indexOf('data-block="p1"')).toBeLessThan(plain.indexOf('data-chapter-ask="c1"'));
  expect(plain.slice(plain.indexOf('data-chapter-ask="c1"'))).toMatch(/aria-expanded="false"[^>]*>.*Ask about this chapter/);
  // A title page ("by Ambrose Bierce") has nothing to ask about, but keeps the questions it already has.
  expect(show(49, [])).not.toContain("data-chapter-ask");
  const html = show(49, [whole, { ...whole, id: "other", chapterId: "c2" }]);
  const box = html.slice(html.indexOf('data-chapter-ask="c1"'));
  expect(box).toContain("1 asked");
  // Its question is in the box, and not in a row of the text.
  expect(html.match(/data-note="whole"/g)).toHaveLength(1);
  expect(box).toContain('data-note="whole"');
  expect(html).not.toContain('data-note="other"');
  // A chapter with no words has nothing to ask about.
  expect(show(500, [], { ...chapter, blocks: chapter.blocks.slice(1) })).not.toContain("data-chapter-ask");
});
