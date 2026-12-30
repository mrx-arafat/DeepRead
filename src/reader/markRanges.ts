// Where the marks a note or highlight paints sit on the page, kept between paints. Chunks of text come and go as the
// reader scrolls (mountRegistry.ts) and each change repaints the marks; working out where a quote sits is a search through
// the chapter's blocks, and a range is a walk through a block's text nodes, so both are done once and reused until the
// text they were made from changes.
import type { Chapter, Note } from "../../shared/types.ts";
import { readableBlocks } from "./book.ts";
import { blockElement } from "./mountRegistry.ts";
import { quoteSpans, rangeInBlock, rangeOver, setHighlight, wholeText, type Span } from "./textRanges.ts";
import { translationOver } from "./tongue/covered.ts";

/** `whole` when the span is all the words of its block: the paragraph itself is marked, in whatever language it is read. */
export type Placed = { blockId: string; span: Span; whole?: true };

// Notes and chapters never change once loaded, so where a note's passage sits is worked out once per pair.
const placements = new WeakMap<Note, { chapter: Chapter; placed: Placed[] }>();

/** The blocks (and the span in each) a note's passage covers: none while its chapter is not on the page. */
export function placementsOf(note: Note, chapters: readonly Chapter[]): Placed[] {
  const chapter = chapters.find((item) => item.id === note.chapterId);
  if (!chapter) return [];
  const known = placements.get(note);
  if (known?.chapter === chapter) return known.placed;
  // A highlight and the reader's own question know where their words start: of two equal phrases the right one is marked.
  const offset = note.mode === "highlight" || note.mode === "ask" ? note.offset : undefined;
  const blocks = readableBlocks(chapter);
  const placed = quoteSpans(blocks, note.blockId, note.quote, offset).map((mark): Placed => {
    const text = blocks.find((block) => block.id === mark.blockId)?.text;
    return text !== undefined && wholeText(text, mark.span) ? { ...mark, whole: true } : mark;
  });
  placements.set(note, { chapter, placed });
  return placed;
}

type Entry = { element: HTMLElement; range: Range };

/** A range still describes its text: the nodes it starts and ends in are the same text nodes, in the block, on the page. */
function holds(entry: Entry, element: HTMLElement | null): boolean {
  const { range } = entry;
  return (
    element === entry.element &&
    element.isConnected &&
    range.startContainer.nodeType === Node.TEXT_NODE &&
    range.endContainer.nodeType === Node.TEXT_NODE &&
    element.contains(range.startContainer) &&
    element.contains(range.endContainer)
  );
}

export type RangeCache = {
  /** The range over a span of a block on the page (the one made before when the block has not changed), or null. */
  rangeIn(blockId: string, span: Span): Range | null;
  /** Ends a pass: ranges that nothing asked for in it are let go, so blocks that left the page are not held on to. */
  sweep(): void;
};

/** A cache that also knows the translation standing in a block's place, on a page in the reader's language alone. */
export type MarkCache = RangeCache & {
  /** The range over that translation's words (the one made before while they are the same words on the page), or null. */
  translationOf(blockId: string): Range | null;
};

export function createRangeCache(): MarkCache {
  let kept = new Map<string, Entry>();
  let used = new Map<string, Entry>();
  /** The range kept under `key` while it still describes `element`'s text, else the one `make` makes now. */
  function rangeFor(key: string, element: HTMLElement | null, make: (element: HTMLElement) => Range | null): Range | null {
    const known = kept.get(key) ?? used.get(key);
    if (known && holds(known, element)) {
      used.set(key, known);
      return known.range;
    }
    const range = element ? make(element) : null;
    if (range && element) used.set(key, { element, range });
    return range;
  }
  return {
    rangeIn(blockId, span) {
      return rangeFor(`${blockId}:${span.start}:${span.end}`, blockElement(blockId), () => rangeInBlock(blockId, span));
    },
    translationOf(blockId) {
      const block = blockElement(blockId);
      return rangeFor(`${blockId}:translation`, block && translationOver(block), rangeOver);
    },
    sweep() {
      kept = used;
      used = new Map();
    },
  };
}

/**
 * The ranges a note's passage covers on the page now. A highlight over a whole paragraph covers its translation too,
 * where that stands in the paragraph's place: the paragraph is what is marked, and there its own words are out of sight.
 */
export function rangesOfNote(note: Note, chapters: readonly Chapter[], cache: MarkCache): Range[] {
  return placementsOf(note, chapters).flatMap(({ blockId, span, whole }) => {
    const translation = whole && note.mode === "highlight" ? cache.translationOf(blockId) : null;
    return [cache.rangeIn(blockId, span), translation].filter((range) => range !== null);
  });
}

const sameRanges = (a: readonly Range[], b: readonly Range[]) => a.length === b.length && a.every((range, at) => range === b[at]);

const painted = new Map<string, readonly Range[]>();

/**
 * `setHighlight`, left alone when the named mark already covers exactly these ranges: painting it again would only make
 * the page restyle for the same result.
 */
export function paintMark(name: string, ranges: Range[] | null): void {
  const next = ranges ?? [];
  const before = painted.get(name) ?? [];
  if (sameRanges(before, next)) return;
  if (next.length === 0) painted.delete(name);
  else painted.set(name, next);
  setHighlight(name, ranges);
}
