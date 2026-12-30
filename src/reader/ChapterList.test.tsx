import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Router } from "wouter";
import type { BookDetail } from "../../shared/types.ts";
import { ChapterList } from "./ChapterList.tsx";

const noop = () => {};
const book: BookDetail = {
  id: "book", title: "Test book", author: null, pageCount: 24, chapterCount: 2, wordCount: 6000, addedAt: "", progress: null,
  readingStatus: "saved", hasCover: false, warnings: [], madeParts: true,
  chapters: [
    { id: "c1", title: "Part 1", kind: "body", startPage: 1, endPage: 10, wordCount: 3000, opening: "The river ran slowly past..." },
    { id: "c2", title: "Part 2", kind: "body", startPage: 11, endPage: 24, wordCount: 3000, opening: "Nobody in the village..." },
  ],
};

it("should say that DeepRead made the parts, and what each opens with", () => {
  const html = renderToStaticMarkup(<Router ssrPath="/"><ChapterList book={book} currentId={null} onClose={noop} bookmarks={[]} canRestore={false}
    onOpenBookmark={noop} onRemoveBookmark={noop} onRestore={noop} bookmarksMissing={null} /></Router>);
  expect(html).toContain("This book came without chapter names, so DeepRead split it into parts.");
  expect(html).toContain("<span>Part 2: Nobody in the village...</span>");
});
