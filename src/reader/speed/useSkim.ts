import { useCallback, useEffect, useMemo, useState } from "react";
import type { Block } from "../../../shared/types.ts";
import { createRangeCache, paintMark, type RangeCache } from "../markRanges.ts";
import { subscribeMounts } from "../mountRegistry.ts";
import { softenedSpan } from "./skim.ts";

const MARK = "dr-soft";
const NONE: ReadonlySet<string> = new Set();

/**
 * The ranges Skim softens now: one for each paragraph of `mounted` that has more than its opening and that the reader
 * has not opened. Asked by what is on the page, never by what is in the book: a chapter of hundreds of paragraphs has a
 * few dozen mounted on a phone (useChunkWindow.ts), and only those are split into sentences and given a range.
 */
export function softRanges(mounted: Iterable<string>, blocks: ReadonlyMap<string, Block>, opened: ReadonlySet<string>, cache: RangeCache): Range[] {
  const ranges: Range[] = [];
  for (const blockId of mounted) {
    const block = opened.has(blockId) ? undefined : blocks.get(blockId);
    const span = block && softenedSpan(block);
    const range = span && cache.rangeIn(blockId, span);
    if (range) ranges.push(range);
  }
  return ranges;
}

/** The paragraphs on the page now, by block id. Every other kind of block is read whole. */
function mountedParagraphs(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>("p[data-block]"), (element) => element.dataset.block!);
}

/**
 * Skim: every paragraph's first sentence keeps its ink and the rest is softened, so the eye can run down the openings.
 * `opened` are the paragraphs the reader pressed to read whole; pressing one again softens it as before.
 *
 * Painted as a highlight, so the text itself is never touched, and painted again straight from the mount signal as
 * chunks of text come and go: no render. A range is kept while its paragraph stays on the page, and the mark is left
 * alone when the same paragraphs are there as before.
 */
export function useSkim(on: boolean, blocks: Block[]): { opened: ReadonlySet<string>; toggleBlock: (blockId: string) => void } {
  const [opened, setOpened] = useState(NONE);
  const [cache] = useState(createRangeCache);
  // Turned off, Skim forgets what was opened: turned on again, it starts from first sentences everywhere.
  if (!on && opened.size > 0) setOpened(NONE);
  const byId = useMemo(() => (on ? new Map(blocks.map((block) => [block.id, block])) : null), [on, blocks]);

  useEffect(() => {
    // Off: the ranges of the last paint are let go, and with them the paragraphs they point into.
    if (!byId) return cache.sweep();
    if (!("highlights" in CSS)) return;
    const paint = () => {
      paintMark(MARK, softRanges(mountedParagraphs(), byId, opened, cache));
      cache.sweep();
    };
    paint();
    const unsubscribe = subscribeMounts(paint);
    return () => {
      unsubscribe();
      paintMark(MARK, null);
    };
  }, [byId, opened, cache]);

  const toggleBlock = useCallback((blockId: string) => {
    setOpened((before) => {
      const next = new Set(before);
      if (!next.delete(blockId)) next.add(blockId);
      return next;
    });
  }, []);

  return { opened, toggleBlock };
}
