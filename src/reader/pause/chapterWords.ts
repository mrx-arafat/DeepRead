import type { KeptWord } from "../../../shared/types.ts";
import { wordKey } from "../../../shared/words.ts";

/** The words kept from one chapter, in the order they stand in it, each once: from the first line it was kept with. `blockIds` are the chapter's, in reading order. */
export function chapterWords(words: readonly KeptWord[], bookId: string, chapterId: string, blockIds: readonly string[]): KeptWord[] {
  const order = new Map(blockIds.map((id, at) => [id, at]));
  // A block the book no longer has goes last: its word is still the reader's.
  const place = (word: KeptWord): number => order.get(word.blockId) ?? blockIds.length;
  const met = new Set<string>();
  return words
    .filter((word) => word.bookId === bookId && word.chapterId === chapterId)
    .sort((a, b) => place(a) - place(b) || a.offset - b.offset)
    .filter((word) => {
      const key = wordKey(word.word);
      if (met.has(key)) return false;
      met.add(key);
      return true;
    });
}
