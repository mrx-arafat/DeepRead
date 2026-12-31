// A translation is kept under its paragraph's id (chapter-translation.ts), and a book read again from its file has other ids:
// mending a paragraph that was cut in two moves every one after it, and a chapter found anew moves whole chapters. What was
// translated is found again by the text it was made from, never by where it stood, so a paragraph that reads as it did keeps
// its translation, and one that does not is translated anew.
import { createHash } from "node:crypto";
import type { Chapter } from "../shared/types.ts";
import { isRecord } from "./http.ts";

const FINGERPRINT_CHARS = 16;

/** Names the text a kept translation was made from (its `source`). */
export const fingerprint = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, FINGERPRINT_CHARS);

/** One paragraph as chapter-translation.ts keeps it. The rest of it (what made it, how often an AI failed at it) goes along unread. */
type Kept = { source: string; text: string };

/** What the files hold, by the text it was made from, in the order it stands in them. */
function bySource(files: unknown[]): Map<string, Kept[]> {
  const found = new Map<string, Kept[]>();
  for (const file of files) {
    const blocks = isRecord(file) && isRecord(file.blocks) ? file.blocks : {};
    for (const one of Object.values(blocks)) {
      if (!isRecord(one) || typeof one.source !== "string" || typeof one.text !== "string") continue;
      const kept = one as Kept;
      const had = found.get(kept.source);
      if (had) had.push(kept);
      else found.set(kept.source, [kept]);
    }
  }
  return found;
}

/**
 * What to keep for each of `chapters`, by chapter id, out of `files`: all that was kept of the book in one language, in the
 * order of its chapters. A chapter with nothing translated is left out.
 */
export function moveTranslations(files: unknown[], chapters: Chapter[]): Map<string, { blocks: Record<string, Kept> }> {
  const kept = bySource(files);
  const texts = chapters.map((chapter) => chapter.blocks.filter((block) => block.text.trim() !== "").map((block) => ({ id: block.id, source: fingerprint(block.text) })));
  const times = new Map<string, number>();
  for (const { source } of texts.flat()) times.set(source, (times.get(source) ?? 0) + 1);

  const taken = new Map<string, number>();
  function next(source: string): Kept | undefined {
    const had = kept.get(source);
    if (!had || had.every((one) => one.text === had[0]!.text)) return had?.[0];
    // Short words said twice ("Yes.") can be translated two ways, each right where it stands. They go in order while there is
    // one for each; otherwise nothing says which is whose, so none is guessed.
    if (had.length !== times.get(source)) return undefined;
    const at = taken.get(source) ?? 0;
    taken.set(source, at + 1);
    return had[at];
  }

  const moved = new Map<string, { blocks: Record<string, Kept> }>();
  chapters.forEach((chapter, at) => {
    const found = texts[at]!.flatMap(({ id, source }) => {
      const one = next(source);
      return one ? [[id, one] as const] : [];
    });
    if (found.length > 0) moved.set(chapter.id, { blocks: Object.fromEntries(found) });
  });
  return moved;
}
