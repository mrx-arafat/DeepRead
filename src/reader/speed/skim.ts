// Skim: which words of a paragraph step back so that its first sentence stands out. Places in the text only, no page.

import type { Block } from "../../../shared/types.ts";
import { textForListening } from "../../../shared/footnotes.ts";
import { sentenceSpans, type Span } from "../textRanges.ts";
import { countWords } from "./pace.ts";

/** An opening shorter than this many words ("Why?", "Not so.") says too little alone: the next sentence is kept with it. */
const SHORT_OPENING = 5;

// Blocks never change once loaded, so each is split once: Skim asks again every time text comes onto the page.
const known = new WeakMap<Block, Span | null>();

/**
 * What Skim softens in one block: from the end of its first sentence (of its second, after a very short opening) to
 * the end of its last. Null when nothing is: one sentence only, or anything but a plain paragraph.
 */
export function softenedSpan(block: Block): Span | null {
  const found = known.get(block);
  if (found !== undefined) return found;
  let span: Span | null = null;
  // A heading, a list item, a caption, a footnote, a table or code is read whole.
  if (block.type === "paragraph" && !block.format) {
    // Split as the voice and the pacer split it, so all three agree on where the first sentence ends. A footnote mark
    // is a space here and has the same place in the text.
    const text = textForListening(block);
    const sentences = sentenceSpans(text);
    const opening = sentences[0];
    const kept = opening && countWords(text.slice(opening.start, opening.end)) < SHORT_OPENING ? 2 : 1;
    const first = sentences[kept];
    if (first) span = { start: first.start, end: sentences.at(-1)!.end };
  }
  known.set(block, span);
  return span;
}

/** What Skim softens: all but the first sentence of each paragraph longer than one sentence. Never headings or lists. */
export function softenedSpans(blocks: Block[]): { blockId: string; span: Span }[] {
  return blocks.flatMap((block) => {
    const span = softenedSpan(block);
    return span ? [{ blockId: block.id, span }] : [];
  });
}
