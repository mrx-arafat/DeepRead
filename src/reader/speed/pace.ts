// How long the reader's eyes stay on each few words at a chosen speed. Nothing here knows about the page.

import type { Sentence, Span } from "../textRanges.ts";

/** Reading speeds on offer, in words a minute. */
export const PACE = { min: 100, max: 800, step: 10, start: 250 } as const;

/** The words shown together: more of them at higher speeds, since the eyes cannot stop much more than four times a second. */
export function groupSize(wpm: number): 1 | 2 | 3 {
  if (wpm < 200) return 1;
  return wpm < 400 ? 2 : 3;
}

/** One stop of the mark, as a place in its block's text. */
export type PaceStep = { blockId: string; start: number; end: number; words: number; ms: number };

export type PaceOptions = {
  /** Only the stops from this place in the block's text on: where a new speed takes over. */
  from?: number;
  /** Places in the block's text where the page starts a new line: no stop runs over one. */
  lineStarts?: ReadonlySet<number>;
};

const LETTER = /[\p{L}\p{N}]/u;
const LETTERS = /[\p{L}\p{N}]/gu;
// What a dash or an ellipsis joins without a space is still two words: "colour--oblong".
const PIECES = /.*?(?:\u2014|--+|\u2026|\.{3,}|$)/gu;
// Writing that puts no spaces between its words.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const unspacedWords = new Intl.Segmenter("en", { granularity: "word" });

/**
 * The words of `text` as a reader sees them, each with the punctuation around it. What stands alone between two words (a
 * dash, a Bengali full stop) belongs to the word before it. Text with no letter or digit in it has no words.
 */
export function wordSpans(text: string): Span[] {
  const spans: Span[] = [];
  let opening: number | null = null;
  const add = (part: string, start: number): void => {
    const end = start + part.length;
    const before = spans.at(-1);
    if (LETTER.test(part)) {
      spans.push({ start: opening ?? start, end });
      opening = null;
    } else if (before) before.end = end;
    else opening ??= start;
  };
  for (const token of text.matchAll(/\S+/gu)) {
    for (const piece of token[0].matchAll(PIECES)) {
      const start = token.index + piece.index;
      if (UNSPACED.test(piece[0])) for (const part of unspacedWords.segment(piece[0])) add(part.segment, start + part.index);
      else if (piece[0]) add(piece[0], start);
    }
  }
  return spans;
}

/** Whether there is anything to read in `text`: a line of stars between two parts has no words. */
export function hasWords(text: string): boolean {
  return LETTER.test(text);
}

/** How many words a reader reads in `text`. */
export function countWords(text: string): number {
  return wordSpans(text).length;
}

/** A word takes some time however short it is, and past this many letters it takes no more: a web address is not read out. */
const BASE = 4;
const MAX_LETTERS = 12;
/** The rest the eyes take at the end of a clause and of the sentence, in letters. */
const CLAUSE_REST = 3;
const SENTENCE_REST = 6;
const CLAUSE_END = /[,;:\u2014\u060c\u3001\uff0c][^\p{L}\p{N}]*$/u;

function weight(word: string, last: boolean): number {
  const letters = Math.min(word.match(LETTERS)?.length ?? 0, MAX_LETTERS);
  return BASE + letters + (last ? SENTENCE_REST : CLAUSE_END.test(word) ? CLAUSE_REST : 0);
}

/**
 * A sentence's stops. Their `ms` add up to exactly words / wpm minutes: long words and the ends of clauses take a larger
 * share of that time, never more of it. A word's share is the same at every speed and in every group, so the stops from
 * the middle of a sentence on (`from`) take just what was left of it. No words, no stops.
 */
export function paceSteps(sentence: Sentence, wpm: number, { from = sentence.start, lineStarts }: PaceOptions = {}): PaceStep[] {
  const spans = wordSpans(sentence.text);
  const words = spans.map((span, at) => ({
    start: sentence.start + span.start,
    end: sentence.start + span.end,
    weight: weight(sentence.text.slice(span.start, span.end), at === spans.length - 1),
  }));
  const msPerWeight = (words.length * 60_000) / wpm / words.reduce((sum, word) => sum + word.weight, 0);

  const lines: (typeof words)[] = [];
  for (const word of words) {
    if (word.start < from) continue;
    const line = lines.at(-1);
    if (line && !lineStarts?.has(word.start)) line.push(word);
    else lines.push([word]);
  }
  return lines.flatMap((line) => {
    // Seven words by threes are 3, 2 and 2, not 3, 3 and a last one that is gone before it is seen.
    const groups = Math.ceil(line.length / groupSize(wpm));
    return Array.from({ length: groups }, (_, at) => {
      const group = line.slice(Math.ceil((at * line.length) / groups), Math.ceil(((at + 1) * line.length) / groups));
      return {
        blockId: sentence.blockId,
        start: group[0]!.start,
        end: group.at(-1)!.end,
        words: group.length,
        ms: group.reduce((sum, word) => sum + word.weight, 0) * msPerWeight,
      };
    });
  });
}
