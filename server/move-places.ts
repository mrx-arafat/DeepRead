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

function placeOf(now: Letters, letter: number): { chapterId: string; blockId: string; offset: number } {
  const { chapterId, blockId } = now.blocks[now.block[letter]!]!;
  return { chapterId, blockId, offset: now.offset[letter]! };
}

/** The passage of `count` letters from `from` on, with its words as they stand there. `quote`: how it was kept, for the marks at its ends. */
function passageAt(now: Letters, from: number, count: number, quote: string): { chapterId: string; blockId: string; offset: number; quote: string } {
  const last = from + count - 1;
  const start = placeOf(now, from);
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
  return { ...start, quote: lines.join("\n") };
}

/** Whether the letters `said` stand at `place`, with those of `lead` right before them. They can run on into the paragraphs after it. */
function standsAt(book: ParsedBook, { chapterId, blockId, offset }: Place, lead: string, said: string): boolean {
  const blocks = book.chapters.find(({ id }) => id === chapterId)?.blocks ?? [];
  const at = blocks.findIndex(({ id }) => id === blockId);
  if (at === -1) return false;
  const { text } = blocks[at]!;
  const own = bare(text).length;
  let letters = "";
  for (let next = at; next < blocks.length && letters.length < own + said.length; next++) letters += bare(blocks[next]!.text);
  if (offset === undefined) {
    const found = letters.indexOf(said);
    return found !== -1 && found < own;
  }
  const from = bare(text.slice(0, offset)).length;
  return letters.startsWith(said, from) && letters.slice(0, from).endsWith(lead);
}

/**
 * Where `quote` is by now, when it is not at `place`: that was kept in a browser, or on a page still open, while the book
 * was read again. `before` is the text right in front of it, to know the spot by. Null when it has not moved, and when
 * there is no telling where it went: too short to know, not in the book, or in it more than once.
 */
export function movedPassage(book: ParsedBook, place: Place, quote: string, before = ""): { chapterId: string; blockId: string; offset: number; quote: string } | null {
  const [lead, said] = [bare(before), bare(quote)];
  const words = lead + said;
  if (!said || words.length < RUNS.at(-1)! || standsAt(book, place, lead, said)) return null;
  const now = lettersOf(book);
  const found: number[] = [];
  for (let at = now.text.indexOf(words); at !== -1; at = now.text.indexOf(words, at + 1)) found.push(at);
  // Words are read again into the chapter they were in, nearly always.
  const near = found.filter((at) => now.blocks[now.block[at]!]!.chapterId === place.chapterId);
  const [from, ...others] = near.length > 0 ? near : found;
  return from === undefined || others.length > 0 ? null : passageAt(now, from + lead.length, said.length, quote);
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

  return {
    place(place) {
      const at = old.byId.get(place.blockId);
      // A chapter's title is no paragraph and keeps its id.
      if (at === undefined || now.text === "") return { ...place, offset: place.offset ?? 0 };
      return { ...place, ...placeOf(now, follow(letterAt(at, place.offset ?? 0))) };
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
        const { chapterId, blockId, offset } = placeOf(now, letter);
        return { ...passage, chapterId, blockId, ...(passage.offset !== undefined && { offset }) };
      }
      return { ...passage, ...passageAt(now, from, words.length, quote) };
    },
  };
}
