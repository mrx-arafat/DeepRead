// What the voice reads: each chapter's title (spoken like an audiobook's chapter cue), then its text.

import type { Block, Chapter } from "../../shared/types.ts";
import { readableBlocks } from "./book.ts";

const TITLE_PREFIX = "chapter-title-";

/** The id of a chapter's title element, which is also the id of its spoken block so the title can be highlighted. */
export const titleId = (chapterId: string): string => `${TITLE_PREFIX}${chapterId}`;

/** Whether a spoken block is a chapter's title (as opposed to a heading inside the text). */
export const isTitleId = (blockId: string): boolean => blockId.startsWith(TITLE_PREFIX);

/** Every block read aloud for `chapters`, in order. */
export function listenBlocks(chapters: Chapter[]): Block[] {
  return chapters.flatMap((chapter) => {
    const blocks = readableBlocks(chapter);
    const first = chapter.blocks[0];
    const title: Block = { id: titleId(chapter.id), type: "heading", level: 1, text: chapter.title, page: first?.page ?? chapter.startPage };
    if (blocks.length < chapter.blocks.length && first?.noteRefs?.length) {
      title.text = first.text;
      title.noteRefs = first.noteRefs;
    }
    return [title, ...blocks.filter((block) => block.type !== "image" && block.text.trim() !== "")];
  });
}
