// The words kept from this book, underlined on the page where each was met.
import { useEffect, useState } from "react";
import type { Chapter, KeptWord } from "../../shared/types.ts";
import { readableBlocks } from "../reader/book.ts";
import { createRangeCache, paintMark } from "../reader/markRanges.ts";
import { subscribeMounts } from "../reader/mountRegistry.ts";
import { quoteSpans } from "../reader/textRanges.ts";

export function useWordMarks(words: readonly KeptWord[] | null, bookId: string, chapters: Chapter[]): void {
  const [cache] = useState(createRangeCache);
  useEffect(() => {
    const mine = words?.filter((word) => word.bookId === bookId) ?? [];
    // Painted again as chunks of text come and go (mountRegistry.ts).
    const paint = () => {
      const ranges = mine.flatMap((word) => {
        const chapter = chapters.find((item) => item.id === word.chapterId);
        if (!chapter) return [];
        return quoteSpans(readableBlocks(chapter), word.blockId, word.word, word.offset).flatMap(({ blockId, span }) => cache.rangeIn(blockId, span) ?? []);
      });
      cache.sweep();
      paintMark("dr-kept", ranges);
    };
    paint();
    const unsubscribe = subscribeMounts(paint);
    return () => {
      unsubscribe();
      paintMark("dr-kept", null);
    };
  }, [words, bookId, chapters, cache]);
}
