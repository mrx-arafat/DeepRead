import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { BookDetail, Chapter } from "../../shared/types.ts";
import { ChapterSection } from "./ChapterSection.tsx";
import type { TextActions } from "./ChapterText.tsx";

vi.mock("../prefs.ts", () => ({ useReadingLayout: () => "scroll" }));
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
  <ChapterSection chapter={chapter} book={book} notes={[]} highlights={[]} actions={actions} lang="fr" translate translateNow onTranslationRefused={noop} />,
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
