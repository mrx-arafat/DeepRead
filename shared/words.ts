// The words a reader keeps ("My words"). The page shows a change at once and DeepRead stores it, each applying it with
// this same function, as with notes (notes.ts). Words go one at a time, never as a whole list, so words kept on another
// device in the meantime stay.
import type { KeptWord } from "./types.ts";

/** The most a reader keeps. The list is one file, read and written whole, so it has an end. */
export const MAX_KEPT_WORDS = 2_000;
export const MAX_WORD_CHARS = 100;
/** The tutor says each in a few words; a long answer is cut, not refused. */
export const MAX_WORD_MEANING_CHARS = 400;
/** The longest line kept with a word: enough to see how it is used, and still a line. */
export const MAX_WORD_LINE_CHARS = 320;
export const MAX_WORD_TITLE_CHARS = 200;

export type WordChange = { kind: "put"; word: KeptWord } | { kind: "remove"; id: string };

type WordPlace = Pick<KeptWord, "bookId" | "blockId" | "offset" | "word" | "lang">;

/** Whether two are the one word on the one page, explained in the one language: kept twice (on two devices), it is one. */
export function sameWordPlace(a: WordPlace, b: WordPlace): boolean {
  return a.bookId === b.bookId && a.blockId === b.blockId && a.offset === b.offset && a.word === b.word && a.lang === b.lang;
}

/** What makes two the same word wherever they were met: "Insolent" at the start of a line is "insolent". */
export const wordKey = (word: string): string => word.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

export function applyWordChange(words: readonly KeptWord[], change: WordChange): KeptWord[] {
  if (change.kind === "remove") return words.filter((word) => word.id !== change.id);
  return [...words.filter((word) => word.id !== change.word.id && !sameWordPlace(word, change.word)), change.word];
}

type Span = { start: number; end: number };

/**
 * The line kept with a word: its sentence, with what is around the word when the sentence is long. It is cut between
 * words, and an ellipsis stands where it was. `lineOffset` is where the word starts in it.
 */
export function lineAround(text: string, sentence: Span, word: Span, max = MAX_WORD_LINE_CHARS): Pick<KeptWord, "line" | "lineOffset"> {
  const start = Math.min(sentence.start, word.start);
  const end = Math.max(sentence.end, word.end);
  // Room for both ellipses.
  const room = max - 2;
  let from = start;
  let to = end;
  if (end - start > room) {
    from = Math.max(start, Math.min(word.start - Math.floor((room - (word.end - word.start)) / 2), end - room));
    to = Math.min(end, from + room);
    // To the next space, so neither end is half a word; a stretch without one (a long address) is cut where it is.
    const first = from > start ? text.slice(from, word.start).search(/\s/) : -1;
    if (first !== -1) from += first + 1;
    const last = to < end ? /\s\S*$/.exec(text.slice(word.end, to)) : null;
    if (last) to = word.end + last.index;
  }
  const before = from > start ? "…" : "";
  return { line: before + text.slice(from, to) + (to < end ? "…" : ""), lineOffset: before.length + word.start - from };
}
