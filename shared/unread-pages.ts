// Pages of a PDF that could not be read, even the second time. The book keeps their place, and the reader is told.
import type { BookDiagnostics } from "./diagnostics.ts";
import type { BookDetail, Chapter } from "./types.ts";

type PageLabels = BookDetail["pageLabels"];

/** A page as the reader knows it: its printed number where the book has one, else its place in the PDF. */
export const pageName = (page: number, pageLabels?: PageLabels): string => pageLabels?.[page] ?? String(page);

export const unreadPagesOf = (chapters: Chapter[]): number[] =>
  chapters.flatMap((chapter) => chapter.blocks.filter((block) => block.unread).map((block) => block.page));

/**
 * The pages a new reading of a book could not read, and the old one could. `diagnostics` of the old one say where its words
 * stood, also on a page in the middle of a paragraph. Without them, a page not known to have been missing counts as there.
 */
export function lostPages(before: Chapter[], after: Chapter[], diagnostics: BookDiagnostics | null): number[] {
  const missing = new Set(unreadPagesOf(before));
  const there = new Set(before.flatMap((chapter) => chapter.blocks.map((block) => block.page)));
  for (const { boxes } of Object.values(diagnostics?.blocks ?? {})) for (const box of boxes) there.add(box.page);
  return unreadPagesOf(after).filter((page) => !missing.has(page) && (!diagnostics || there.has(page)));
}

const NAMED = 5;

/** "page 41", "pages 41, 44 and 45", "pages 1, 2, 3, 4, 5 and 7 more". */
function pagesNamed(pages: number[], pageLabels: PageLabels): string {
  const names = pages.slice(0, pages.length > NAMED + 1 ? NAMED : undefined).map((page) => pageName(page, pageLabels));
  const last = names.length < pages.length ? `${pages.length - names.length} more` : names.pop()!;
  return `${pages.length === 1 ? "page" : "pages"} ${names.length ? `${names.join(", ")} and ` : ""}${last}`;
}

const asSentence = (words: string): string => words[0]!.toUpperCase() + words.slice(1);

/** "Pages 41 and 52 could not be read. The book has links to ..." Null when every page was read. `title`: said when several books are told of at once. */
export function unreadSentence({ unreadPages = [], pageLabels }: Pick<BookDetail, "unreadPages" | "pageLabels">, title?: string): string | null {
  if (unreadPages.length === 0) return null;
  const pages = pagesNamed(unreadPages, pageLabels);
  const place = unreadPages.length === 1 ? "a link to the original page in its" : "links to the original pages in their";
  return `${title ? `In \u201C${title}\u201D, ${pages}` : asSentence(pages)} could not be read. The book has ${place} place.`;
}

/** Said of a book that was to be read again and keeps its old text, because the new one would have lost these pages. */
export const lostSentence = (pages: number[], pageLabels: PageLabels): string =>
  `${asSentence(pagesNamed(pages, pageLabels))} could not be read this time. Your book is as it was.`;
