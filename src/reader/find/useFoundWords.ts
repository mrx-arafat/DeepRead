import { useEffect } from "react";
import { wordsIn, type SearchQuery } from "../../../shared/search.ts";
import type { Chapter } from "../../../shared/types.ts";
import { blockElement, subscribeMounts } from "../mountRegistry.ts";
import { rangeInBlock, setHighlight, type Span } from "../textRanges.ts";

/** Marks every found word in the text on the page, and again as text comes and goes, without rendering any of it. */
export function useFoundWords(query: SearchQuery | null, chapters: readonly Chapter[]): void {
  useEffect(() => {
    if (!query || !("highlights" in CSS)) return;
    const words = wordsIn(query);
    const spans = new Map<string, Span[]>();
    for (const block of chapters.flatMap((chapter) => chapter.blocks)) {
      const found = block.hidden || block.type === "image" ? [] : words(block.text);
      if (found.length > 0) spans.set(block.id, found.map(({ offset, length }) => ({ start: offset, end: offset + length })));
    }
    let frame = 0;
    const paint = () => {
      frame = 0;
      const ranges = [...spans].flatMap(([id, list]) => (blockElement(id) ? list.map((span) => rangeInBlock(id, span)) : []));
      setHighlight("dr-found", ranges.filter((range) => range !== null));
    };
    paint();
    // Chunks of text arrive several at a time: once a frame is enough.
    const unsubscribe = subscribeMounts(() => {
      frame ||= requestAnimationFrame(paint);
    });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      setHighlight("dr-found", null);
    };
  }, [query, chapters]);
}
