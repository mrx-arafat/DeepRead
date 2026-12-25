// What a run of speed reading asks of the text: how long the rest of the chapter takes, and where a timed reading of the
// reader's own stops. Places in the text only, no page.

import { textForListening } from "../../../shared/footnotes.ts";
import type { Block } from "../../../shared/types.ts";
import { isTitleId, titleId } from "../listenBlocks.ts";
import { sentencesOf, type SentenceAt } from "../textRanges.ts";
import { countWords } from "./pace.ts";

/** A timed reading goes on for at least this many words: enough to mean something, and read in under a minute. */
export const MEASURE_WORDS = 150;

/** The words of a block that the mark would walk, from the sentence that starts at `from` on. */
function wordsIn(block: Block, from = 0): number {
  let words = 0;
  for (const sentence of sentencesOf([block])) if (sentence.start >= from) words += countWords(sentence.text);
  return words;
}

export type Stop = {
  /** The block the line stands under. */
  blockId: string;
  /** The words from where the reading starts down to the line. */
  words: number;
};

/**
 * Where "Stop here" goes for a reading that starts at `from`: under the first block that ends 150 words on or more, and
 * never under a heading, which belongs to what comes after it. Where the text ends sooner it is under the last block
 * there is. Null with nothing to read from there.
 */
export function stopAfter(blocks: Block[], from: SentenceAt): Stop | null {
  const first = blocks.findIndex((block) => block.id === from.blockId);
  if (first === -1) return null;
  let words = 0;
  let stop: Stop | null = null;
  for (let at = first; at < blocks.length; at += 1) {
    const block = blocks[at]!;
    const own = wordsIn(block, at === first ? from.start : 0);
    words += own;
    if (own === 0 || block.type === "heading") continue;
    stop = { blockId: block.id, words };
    if (words >= MEASURE_WORDS) break;
  }
  return stop;
}

/** For each block: its own words and letters, and the words of its chapter that come after it. */
export type Rest = Map<string, { own: number; length: number; after: number }>;

/** `blocks` are every chapter on the page, each one's title first (listenBlocks). */
export function restOf(blocks: Block[]): Rest {
  const rest: Rest = new Map();
  let after = 0;
  for (let at = blocks.length - 1; at >= 0; at -= 1) {
    const block = blocks[at]!;
    const own = wordsIn(block);
    rest.set(block.id, { own, length: textForListening(block).length, after });
    // A title opens its chapter: what stands before it is the end of another.
    after = isTitleId(block.id) ? 0 : after + own;
  }
  return rest;
}

/**
 * The whole minutes of reading left in the chapter from `at`, at `wpm` words a minute: 0 for under one, and null for a
 * place that is not on the page. Inside a block it goes by the share of its letters still to come.
 */
export function minutesLeft(rest: Rest, at: SentenceAt, wpm: number): number | null {
  const block = rest.get(at.blockId);
  if (!block) return null;
  const share = block.length > 0 ? Math.min(1, Math.max(0, 1 - at.start / block.length)) : 1;
  const minutes = (block.after + block.own * share) / wpm;
  return minutes < 1 ? 0 : Math.round(minutes);
}

/** The chapter a block is in: the one whose title comes last before it. Null for a block that is not on the page. */
export function chapterOf(blocks: Block[], blockId: string): string | null {
  let chapterId: string | null = null;
  for (const block of blocks) {
    if (isTitleId(block.id)) chapterId = block.id.slice(titleId("").length);
    if (block.id === blockId) return chapterId;
  }
  return null;
}

/** The first sentence that is not over at `at`: where a new run goes on from the place the last one stopped. */
export function sentenceAfter(blocks: Block[], at: SentenceAt): SentenceAt | null {
  const first = blocks.findIndex((block) => block.id === at.blockId);
  if (first === -1) return null;
  for (let index = first; index < blocks.length; index += 1) {
    const next = sentencesOf([blocks[index]!]).find((sentence) => index > first || at.start < sentence.end);
    if (next) return { blockId: next.blockId, start: next.start };
  }
  return null;
}
