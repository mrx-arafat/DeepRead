// A book read again from its file has the same words in other paragraphs, and words that were cut in two are whole. What
// the reader kept in it (their place, notes, words, connections) points at a paragraph and a character in it. The two texts
// differ in spaces, hyphens and breaks, hardly ever in letters, so a place is found again by the letters that follow it.
import type { ParsedBook } from "../shared/types.ts";

type Place = { chapterId: string; blockId: string; offset?: number };
type Passage = Place & { quote: string };

const LETTER = /[\p{L}\p{N}]/u;
/** Letters compared to know a spot again: enough to be the only such run nearby, then fewer where the text was mended. */
const RUNS = [48, 24, 12];
/** How far from where it should be a quote is looked for, in letters: about two pages. */
const NEAR = 4_000;

type Letters = {
  /** Every letter and digit of the book in reading order, in lower case. */
  text: string;
  /** For each of them, which block it is in and where in the block's text. */
  block: Uint32Array;
  offset: Uint32Array;
  blocks: { chapterId: string; blockId: string; text: string; from: number }[];
  byId: Map<string, number>;
};

function lettersOf(book: ParsedBook): Letters {
  const kept: string[] = [];
  const block: number[] = [];
  const offset: number[] = [];
  const blocks: Letters["blocks"] = [];
  const byId = new Map<string, number>();
  for (const chapter of book.chapters) {
    for (const { id, text } of chapter.blocks) {
      byId.set(id, blocks.length);
      blocks.push({ chapterId: chapter.id, blockId: id, text, from: kept.length });
      for (let at = 0; at < text.length; at++) {
        const letter = text[at]!;
        if (!LETTER.test(letter)) continue;
        const small = letter.toLowerCase();
        kept.push(small.length === 1 ? small : letter);
        block.push(blocks.length - 1);
        offset.push(at);
      }
    }
  }
  return { text: kept.join(""), block: Uint32Array.from(block), offset: Uint32Array.from(offset), blocks, byId };
}

const bare = (text: string): string => [...text].filter((letter) => LETTER.test(letter)).map((letter) => letter.toLowerCase()).join("");

/** Where `words` stands in `text` nearest to `near`, no farther than `within`; -1 when it does not. */
function nearest(text: string, words: string, near: number, within: number): number {
  if (!words) return -1;
  const ahead = text.indexOf(words, near);
  const behind = text.lastIndexOf(words, near);
  const best = behind !== -1 && (ahead === -1 || near - behind <= ahead - near) ? behind : ahead;
  return best !== -1 && Math.abs(best - near) <= within ? best : -1;
}

/** Finds what pointed into `before` again in `after`, the same book read anew. */
export function placeMover(before: ParsedBook, after: ParsedBook): {
  place<T extends Place>(place: T): T & { offset: number };
  passage<T extends Passage>(passage: T): T;
} {
  const old = lettersOf(before);
  const now = lettersOf(after);

  /** The letter of the old text at a character of a block, or the first after it. */
  function letterAt(at: number, offset: number): number {
    let letter = old.blocks[at]!.from;
    while (letter < old.text.length && old.block[letter] === at && old.offset[letter]! < offset) letter++;
    return letter;
  }

  /** The same letter in the new text. The words after it say where; those before it do when the ones after were mended. */
  function follow(letter: number): number {
    const guess = Math.round((letter / Math.max(1, old.text.length)) * now.text.length);
    for (const run of RUNS) {
      const within = run === RUNS[0] ? Number.POSITIVE_INFINITY : now.text.length * 0.02 + NEAR;
      const next = nearest(now.text, old.text.slice(letter, letter + run), guess, within);
      if (next !== -1 && letter + run <= old.text.length) return next;
      const last = letter >= run ? nearest(now.text, old.text.slice(letter - run, letter), guess - run, within) : -1;
      if (last !== -1) return Math.min(last + run, now.text.length - 1);
    }
    return Math.min(guess, now.text.length - 1);
  }

  function placeOf(letter: number): { chapterId: string; blockId: string; offset: number } {
    const { chapterId, blockId } = now.blocks[now.block[letter]!]!;
    return { chapterId, blockId, offset: now.offset[letter]! };
  }

  return {
    place(place) {
      const at = old.byId.get(place.blockId);
      // A chapter's title is no paragraph and keeps its id.
      if (at === undefined || now.text === "") return { ...place, offset: place.offset ?? 0 };
      return { ...place, ...placeOf(follow(letterAt(at, place.offset ?? 0))) };
    },

    passage(passage) {
      const at = old.byId.get(passage.blockId);
      if (at === undefined || now.text === "") return passage;
      const { quote } = passage;
      const { text } = old.blocks[at]!;
      const firstLine = quote.split("\n")[0]!.trimEnd();
      const said = passage.offset !== undefined && text.startsWith(firstLine, passage.offset) ? passage.offset : text.indexOf(firstLine);
      const letter = follow(letterAt(at, said === -1 ? (passage.offset ?? 0) : said));
      const words = bare(quote);
      const from = now.text.startsWith(words, letter) ? letter : nearest(now.text, words, letter, NEAR);
      // Words the new text does not have: the quote is the reader's, so it stays as they kept it, near where it was.
      if (!words || from === -1) {
        const { chapterId, blockId, offset } = placeOf(letter);
        return { ...passage, chapterId, blockId, ...(passage.offset !== undefined && { offset }) };
      }

      const last = from + words.length - 1;
      const start = placeOf(from);
      const lead = /^[^\p{L}\p{N}]*/u.exec(quote)![0].trimStart();
      const tail = /[^\p{L}\p{N}]*$/u.exec(quote)![0].trimEnd();
      const lines: string[] = [];
      for (let index = now.block[from]!; index <= now.block[last]!; index++) {
        const line = now.blocks[index]!.text;
        let begin = index === now.block[from] ? start.offset : 0;
        let end = index === now.block[last] ? now.offset[last]! + 1 : line.length;
        if (lines.length === 0 && lead && line.slice(0, begin).endsWith(lead)) begin -= lead.length;
        if (index === now.block[last] && tail && line.startsWith(tail, end)) end += tail.length;
        if (lines.length === 0) start.offset = begin;
        if (LETTER.test(line)) lines.push(line.slice(begin, end));
      }
      return { ...passage, ...start, quote: lines.join("\n") };
    },
  };
}
