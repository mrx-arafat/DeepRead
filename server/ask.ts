// Answering a reader's own question about the book: which paragraphs are sent, whether a line the model quotes is really
// in them, and what of its reply reaches the reader. The prompts are in prompts.ts and the route in routes-ai.ts.
import { partOfChapter } from "../shared/bookPlace.ts";
import { MAX_ASK_ANSWER_CHARS, MAX_ASK_AROUND_CHARS, MAX_ASK_NEXT, MAX_ASK_NEXT_CHARS, MAX_ASK_SOURCES, MAX_ASK_SOURCE_CHARS } from "../shared/types.ts";
import type { AskScope, AskSource, Block, Chapter, ParsedBook } from "../shared/types.ts";
import { readableBlocks } from "../src/reader/book.ts";
import { matchQuoteAt } from "../src/reader/quoteSource.ts";
import { completeText, LlmError } from "./llm.ts";
import type { Llm } from "./llm.ts";
import { askPrompt, searchWordsPrompt } from "./prompts.ts";

/**
 * A paragraph that may be sent to the model. Its number there is its place in the list sent, from 1. It brings every
 * block of its chapter, sent or not, so that a line found in it can say how far into the chapter it stands.
 */
export type AskParagraph = { chapter: { id: string; title: string; blocks: readonly { id: string; text: string }[] }; block: { id: string; text: string } };

/** The text a question may be answered from, in reading order. `at` is the paragraph the asked words end in. */
export type AskPassage = { paragraphs: AskParagraph[]; at: number };

/** Where the reader asked: the note's own place. An empty `quote` is a chapter's own Ask box. */
export type AskPlace = { blockId: string; quote: string; offset?: number };

export type AskQuestion = {
  book: ParsedBook;
  chapter: Chapter;
  passage: AskPassage;
  /** The words the reader selected, or "" for a chapter's own question. */
  quote: string;
  question: string;
  scope: AskScope;
  /** The thread so far, oldest first. */
  history: { question: string; answer: string }[];
  /** English name of the reader's own language, e.g. "Bangla". */
  language: string;
};

/**
 * What the reader is sent, in order. A source always comes before the mark "[[n]]" that uses it. The questions an answer
 * leads on to come after all of it, once, and only when there are some.
 */
export type AskEvent =
  | { event: "source"; data: AskSource & { n: number } }
  | { event: "delta"; data: { text: string } }
  | { event: "next"; data: { questions: string[] } };

/** At most this much text is sent whole. A longer one is sent as the pages around the passage and those a search finds. */
const WHOLE_CHARS = 120_000;
const NEAR_CHARS = 30_000;
/** Of the pages around the passage, this share comes before it. With the scope "read" nothing comes after it. */
const NEAR_BEFORE = 0.8;
const FAR_CHARS = 60_000;
/** How much of a text is sent: all of it up to `whole`, else `near` of the pages around the passage and `far` of those a search finds. */
export type SendRoom = { whole: number; near: number; far: number };
const ASK_ROOM: SendRoom = { whole: WHOLE_CHARS, near: NEAR_CHARS, far: FAR_CHARS };
/** How long an answer may be, and how many lines of the book may stand in it. */
export type AnswerRoom = { chars: number; sources: number };
const ANSWER_ROOM: AnswerRoom = { chars: MAX_ASK_ANSWER_CHARS, sources: MAX_ASK_SOURCES };
/** The most words the model may name for the search, and the most that are searched for in all. */
const MAX_MODEL_WORDS = 12;
const MAX_SEARCH_WORDS = 24;
const MAX_SEARCH_WORD_CHARS = 40;
/** Fewer copied characters than this say nothing: "the boat" is in a hundred paragraphs. */
const MIN_QUOTE_CHARS = 8;
/** A mark the model never closes must not hold back the rest of the answer. */
const MAX_MARK_CHARS = 600;
/** Nor may the reader wait for questions that do not come: this much other text after the answer, or this much of them with no end. */
const MAX_AFTER_ANSWER_CHARS = 200;
const MAX_NEXT_CHARS = 400;
/** This close to its room an answer stops at the next sentence end, so it is whole and still fits. */
const LAST_SENTENCE_CHARS = 400;
const NO_ANSWER = "The AI gave no answer this time. Please ask again.";

const STOP_WORDS = new Set(
  "the a an and or but of to in on at for with from by as is are was were be been being he she it they them his her its their this that these those who whom what why how when where which does did do has have had not no so if then than into about i you we me my your our one some any all more most can could would should will shall may might just very there here out up down over after before again".split(" "),
);

/** The text a chapter gives the model: what the reader sees of it, without pictures and empty blocks. */
export const sendable = (chapter: Chapter): Block[] => readableBlocks(chapter).filter((block) => block.type !== "image" && block.text.trim() !== "");

/**
 * The block the asked words end in, as its place in the chapter's blocks; -1 when the block or the words are not there.
 * The words are found the way the reader's own marks are (quoteSpans in src/reader/quoteSource.ts): whole in the block, or
 * from somewhere in it over the blocks that follow.
 */
function passageEnd(chapter: Chapter, { blockId, quote, offset }: AskPlace): number {
  const named = chapter.blocks.findIndex((block) => block.id === blockId);
  if (named === -1 || quote === "") return named;
  const blocks = sendable(chapter);
  const at = blocks.findIndex((block) => block.id === blockId);
  const text = blocks[at]?.text;
  if (text === undefined) return -1;
  if ((offset !== undefined && text.startsWith(quote, offset)) || text.includes(quote)) return named;
  const firstLine = quote.split(/\s*\n\s*/)[0] ?? "";
  if (!firstLine) return -1;
  const start = offset !== undefined && text.startsWith(firstLine, offset) ? offset : text.indexOf(firstLine);
  const last = matchQuoteAt(blocks, at, quote, start)?.at(-1);
  return last ? chapter.blocks.findIndex((block) => block.id === last.blockId) : -1;
}

/**
 * The text a question may be answered from. With the scope "read" it ends with the block the asked words end in, and that
 * block is whole; with "book" it is the whole book. Title pages, contents and the matter after the book are left out,
 * unless the reader is in them. Null when the block or the words are not in the chapter, or there is no text to send.
 */
export function askPassage(book: ParsedBook, chapter: Chapter, place: AskPlace, scope: AskScope): AskPassage | null {
  const end = passageEnd(chapter, place);
  if (end === -1) return null;
  const paragraphs: AskParagraph[] = [];
  let at = -1;
  let passed = false;
  reading: for (const one of book.chapters) {
    const own = one.id === chapter.id;
    // A book parsed before chapters had kinds is all body.
    if (!own && (one.kind ?? "body") !== "body") continue;
    const kept = new Set(sendable(one));
    for (const [index, block] of one.blocks.entries()) {
      if (passed && scope === "read") break reading;
      if (kept.has(block)) {
        paragraphs.push({ chapter: one, block });
        if (!passed) at = paragraphs.length - 1;
      }
      if (own && index === end) passed = true;
    }
  }
  return paragraphs.length === 0 ? null : { paragraphs, at: Math.max(at, 0) };
}

/** Whether all of the text is sent: then no search words are needed. */
export function sentWhole(passage: AskPassage, whole = WHOLE_CHARS): boolean {
  let size = 0;
  for (const one of passage.paragraphs) size += one.block.text.length;
  return size <= whole;
}

/** Every word of a text worth searching for, in its order and as often as it is there: lower case, the common ones left out. */
function wordsWorth(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{M}\p{N}'\u2019]+/gu) ?? [];
  return words
    .map((word) => word.replace(/['\u2019]s$/, "").replace(/^['\u2019]+|['\u2019]+$/g, ""))
    .filter((word) => word.length > 2 && word.length <= MAX_SEARCH_WORD_CHARS && !STOP_WORDS.has(word));
}

/** The words of a question or of the model's list that are worth searching for, each once. */
export const searchWords = (text: string): string[] => [...new Set(wordsWorth(text))];

/** The words a text uses most, for finding where else a book speaks of the same things. */
export function commonWords(text: string): string[] {
  const counts = new Map<string, number>();
  for (const word of wordsWorth(text)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, MAX_SEARCH_WORDS).map(([word]) => word);
}

const INSIDE_WORD = /[\p{L}\p{M}\p{N}]$/u;

/** How often `word` starts a word of `text`; both are lower case. "whale" is in "whales", not in "narwhale". */
function startsOfWord(text: string, word: string): number {
  let found = 0;
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) {
    // Two code units back, so a letter outside the basic plane is seen whole.
    if (at === 0 || !INSIDE_WORD.test(text.slice(Math.max(0, at - 2), at))) found += 1;
  }
  return found;
}

/**
 * The paragraphs sent for a question: all of them when they are few enough. Otherwise the pages around the passage, and
 * those the search words find anywhere in the text, each with the paragraph before and after it. `words` are lower case.
 * No index is kept: a 1.4 MB book is searched for 24 words in about 20 ms.
 */
export function chooseParagraphs(passage: AskPassage, words: string[], room = ASK_ROOM): AskParagraph[] {
  const { paragraphs, at } = passage;
  if (sentWhole(passage, room.whole)) return paragraphs;
  const length = (index: number) => paragraphs[index]!.block.text.length;
  const picked = new Set<number>();
  let near = 0;
  for (let index = at; index >= 0 && near < room.near * NEAR_BEFORE; index--) near += length(index), picked.add(index);
  for (let index = at + 1; index < paragraphs.length && near < room.near; index++) near += length(index), picked.add(index);

  // A word that few paragraphs have counts for more, and a long paragraph needs it more often to count the same.
  const counts = paragraphs.map((one) => {
    const text = one.block.text.toLowerCase();
    return words.map((word) => startsOfWord(text, word));
  });
  const have = words.map((_, word) => counts.reduce((sum, row) => sum + (row[word]! > 0 ? 1 : 0), 0));
  const score = counts.map((row, index) =>
    row.reduce((sum, count, word) => sum + (count ? Math.log(1 + paragraphs.length / (1 + have[word]!)) * (count / (count + 0.5 + length(index) / 1500)) : 0), 0),
  );
  const best = paragraphs
    .map((_, index) => index)
    .filter((index) => score[index]! > 0 && !picked.has(index))
    .sort((a, b) => score[b]! - score[a]! || a - b);
  let far = 0;
  for (const index of best) {
    if (far > room.far) break;
    for (const beside of [index - 1, index, index + 1]) {
      if (!paragraphs[beside] || picked.has(beside) || paragraphs[beside].chapter.id !== paragraphs[index]!.chapter.id) continue;
      picked.add(beside);
      far += length(beside);
    }
  }
  return [...picked].sort((a, b) => a - b).map((index) => paragraphs[index]!);
}

/** A pattern for copied words that lets case, spaces, quotation marks and dashes differ from the book's. */
function loosely(words: string): RegExp {
  const pattern = words
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/['\u2018\u2019\u201A\u201B\u02BC`]/g, "['\u2018\u2019\u201A\u201B\u02BC`]")
    .replace(/["\u201C\u201D\u201E\u201F\u00AB\u00BB]/g, '["\u201C\u201D\u201E\u201F\u00AB\u00BB]')
    .replace(/[-\u2010-\u2015\u2212]+/g, "[-\u2010-\u2015\u2212]+")
    .replace(/\s+/g, "\\s+");
  return new RegExp(pattern, "iu");
}

/** A letter as a reader sees one: two code units that make one, or a letter with the signs on it. */
const LETTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** `text` when it is at most `most` long, otherwise its start, ending at a word. */
function startAtWord(text: string, most: number): string {
  if (text.length <= most) return text;
  const head = text.slice(0, most + 1);
  const space = head.search(/\s\S*$/);
  // A script without spaces is cut where the room ends, never inside a letter.
  return (space > most / 2 ? head.slice(0, space) : text.slice(0, LETTERS.segment(text).containing(most)!.index)).trimEnd();
}

/** `text` when it is at most `most` long, otherwise its end, beginning at a word. */
function endAtWord(text: string, most: number): string {
  if (text.length <= most) return text;
  const tail = text.slice(-(most + 1));
  const space = tail.search(/\s/);
  if (space !== -1 && space < most / 2) return tail.slice(space + 1).trimStart();
  const from = text.length - most;
  const letter = LETTERS.segment(text).containing(from)!;
  return text.slice(letter.index === from ? from : letter.index + letter.segment.length).trimStart();
}

/**
 * The words of a block on each side of a line in it, as a source shows them around the line: white space is one space,
 * the space that touches the line stays, and a side is "" where the line touches the block's start or end. A side that
 * is too long keeps the words nearest the line, with the sign that the block goes on.
 */
function around(text: string, offset: number, quote: string): Pick<AskSource, "before" | "after"> {
  const before = text.slice(0, offset).replace(/\s+/g, " ").trimStart();
  const after = text.slice(offset + quote.length).replace(/\s+/g, " ").trimEnd();
  return {
    before: before.length <= MAX_ASK_AROUND_CHARS ? before : `\u2026${endAtWord(before, MAX_ASK_AROUND_CHARS - 1)}`,
    after: after.length <= MAX_ASK_AROUND_CHARS ? after : `${startAtWord(after, MAX_ASK_AROUND_CHARS - 1)}\u2026`,
  };
}

/**
 * Where the words the model says it copied are in the paragraphs sent: in paragraph `n` first, then in any other. The
 * quote and its offset are read from the block's own text, so `block.text.startsWith(quote, offset)` always holds, and
 * so are the words around it. Null when the words are not there.
 */
export function findQuote(paragraphs: AskParagraph[], n: number, words: string): AskSource | null {
  const copied = words.trim();
  // As written first: the book's line may itself begin with a quotation mark. Then without marks the model put around it.
  const bare = copied.replace(/^["'\u2018\u201C]+|["'\u2019\u201D]+$/g, "").trim();
  const patterns = [...new Set([copied, bare])].filter((one) => one.length >= MIN_QUOTE_CHARS).map(loosely);
  const named = paragraphs[n - 1];
  for (const one of named ? [named, ...paragraphs.filter((other) => other !== named)] : paragraphs) {
    for (const pattern of patterns) {
      const found = pattern.exec(one.block.text);
      if (!found) continue;
      const quote = startAtWord(found[0], MAX_ASK_SOURCE_CHARS);
      if (!quote) continue;
      const part = partOfChapter(one.chapter.blocks, one.block.id, found.index);
      return { chapterId: one.chapter.id, blockId: one.block.id, offset: found.index, quote, ...around(one.block.text, found.index, quote), part };
    }
  }
  return null;
}

const ANSWER_OPENS = "<answer>";
const ANSWER_CLOSES = "</answer>";
const NEXT_OPENS = "<next>";
const NEXT_CLOSES = "</next>";
/** After a mark that was dropped, the space before one of these goes too: "sailed [[..]]." becomes "sailed." */
const CLOSING_MARK = /^[.,;:!?)\u0964\u0965\u3001\u3002\uFF0C\uFF01\uFF1F\u060C\u061B\u061F\u06D4]/;
const SENTENCE_END = /[.!?\u0964\u0965\u2026]["')\]\u201D\u2019]*$/;
const SENTENCE_END_NO_SPACE = /[\u3002\uFF01\uFF1F]/g;
/** A single bracket right after one of these is the text's own, like the "[0]" of "a[0]". */
const BEFORE_OWN_BRACKET = /[\p{L}\p{M}\p{N}_)\]]/u;
/** A list sign or a number before a question the model offers after its answer, and quotation marks around one. */
const LIST_SIGN = /^(?:[-*\u2022\u2013\u2014]|\(?\p{Nd}{1,2}[.)])\s+/u;
const IN_QUOTATION_MARKS = /^["'\u201C\u2018\u00AB](.*)["'\u201D\u2019\u00BB]$/u;
/** A bracket in such a question is a mark or a tag, or a piece of one. */
const MARK_OR_TAG = /[[\]<>]/;

/** How much of the end of `text` may be the start of `tag`. */
function tagBegun(text: string, tag: string): number {
  let length = Math.min(tag.length - 1, text.length);
  while (length > 0 && !tag.startsWith(text.slice(-length))) length -= 1;
  return length;
}

/**
 * Where `tag` starts in `text`, when that is in its first `room` characters. "none": it does not start there. "wait":
 * not known yet, as the text is shorter than the room or ends in what may be the tag's start. Only the places in the
 * text decide, so the answer is the same however the text came in pieces.
 */
function tagWithin(text: string, tag: string, room: number): number | "none" | "wait" {
  const at = text.indexOf(tag);
  if (at !== -1) return at < room ? at : "none";
  return text.length - tagBegun(text, tag) < room ? "wait" : "none";
}

/**
 * Where the answer that is open at `from` ends in `text`, and where what comes after it begins: at its closing tag,
 * or at the questions when the model left that tag out or wrote it after them. Null when it does not end there.
 */
function answerEnd(text: string, from: number): { at: number; rest: number } | null {
  const closes = text.indexOf(ANSWER_CLOSES, from);
  const next = text.indexOf(NEXT_OPENS, from);
  if (next !== -1 && (closes === -1 || next < closes)) return { at: next, rest: next };
  return closes === -1 ? null : { at: closes, rest: closes + ANSWER_CLOSES.length };
}

/** Two questions are the same when their letters and digits are. */
const sameQuestion = (question: string): string => question.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");

export type AskReader = {
  /** Takes the next piece of the model's reply, cut anywhere, and gives what the reader can be sent now. */
  push(text: string): AskEvent[];
  /** The reply is over: gives what was still waiting. */
  end(): AskEvent[];
  /** Whether any of an answer was sent. */
  readonly answered: boolean;
  /** Nothing more will be sent: the questions after the answer were read or will not come, or the answer is as long as a note may keep. */
  readonly done: boolean;
};

/**
 * Turns the model's reply into what the reader is sent. Only what is inside <answer> and </answer> goes out, so thinking
 * or instructions written around it never do. A mark "[[12: copied words]]" becomes "[[1]]" with the book's own line as
 * its source when the words are in a paragraph sent, and is dropped when they are not, as are a bare paragraph number
 * and a mark the reply ends in the middle of. Words go out as they come; only white space and what may still become a
 * mark or a tag wait for what follows.
 * After the answer the model writes the questions it leads on to, between <next> and </next>, one on a line. They are
 * sent once, when they are whole, each as the reader may be shown it: `asked` are the questions of the thread, which
 * are not offered again. Nothing else that comes after the answer is ever sent, and an answer whose closing tag is
 * missing ends where the questions begin.
 */
export function createAskReader(paragraphs: AskParagraph[], asked: string[] = [], { chars, sources: most } = ANSWER_ROOM): AskReader {
  const long = chars - LAST_SENTENCE_CHARS;
  // "start": nothing but white space so far. "live": the reply began with <answer>, and its text goes out as it comes.
  // "apart": something else came first, so nothing goes out before the reply is over. "closed": the answer has ended.
  let stage: "start" | "live" | "apart" | "closed" = "start";
  /** Reply text not yet known to be answer or not. */
  let held = "";
  /** Reply text after the answer. */
  let after = "";
  const known = new Set(asked.map(sameQuestion));
  /** Answer text not yet sent: it begins with what may become a mark. */
  let pending = "";
  /** The character before `pending` in the answer. */
  let before = "";
  /** White space not yet sent: what comes after it decides whether it is. */
  let space = "";
  /** A mark was dropped since the last thing sent. */
  let gap = false;
  let sent = 0;
  /** The last words sent end a sentence. A mark after them changes nothing. */
  let sentenceOver = false;
  let done = false;
  let out = "";
  let found: AskEvent[] = [];
  const sources: (AskSource & { n: number })[] = [];

  /** The answer text in what has come, as far as it is known. What comes after the answer is kept in `after`. */
  function answerText(text: string, ended: boolean): string {
    if (stage === "closed") {
      after += text;
      return "";
    }
    held += text;
    if (stage === "start") {
      const begun = held.trimStart();
      if (begun.startsWith(ANSWER_OPENS)) {
        stage = "live";
        held = begun.slice(ANSWER_OPENS.length);
      } else if (!ANSWER_OPENS.startsWith(begun)) stage = "apart";
    }
    if (stage === "live") {
      const end = answerEnd(held, 0);
      // An end that may be the start of a tag that ends the answer waits. When the reply is over, it was one that never finished.
      const tag = end ? 0 : Math.max(tagBegun(held, ANSWER_CLOSES), tagBegun(held, NEXT_OPENS));
      const inner = end ? held.slice(0, end.at) : held.slice(0, held.length - tag);
      if (end) after = held.slice(end.rest);
      held = !end && !ended ? held.slice(held.length - tag) : "";
      if (end || ended) stage = "closed";
      return inner + (ended && tag === 1 ? "<" : "");
    }
    if (ended) {
      stage = "closed";
      // The model's rules name both tags, so a reply that repeats them has them in the middle of a line. The answer is
      // the last one that starts a line.
      const opens = [...held.matchAll(/(?:^|\n)[ \t]*<answer>/g)].at(-1);
      if (!opens) return "";
      const from = opens.index + opens[0].length;
      const end = answerEnd(held, from);
      if (end) after = held.slice(end.rest);
      return held.slice(from, end?.at);
    }
    return "";
  }

  /**
   * The questions the model wrote after its answer, or null while more of the reply is needed to know them. A line is a
   * question when it is not empty, fits, holds no mark and no tag, and was not asked or offered before. None are given
   * when they do not begin soon after the answer, or do not end in the room they have.
   */
  function questionsAfter(ended: boolean): string[] | null {
    const open = tagWithin(after, NEXT_OPENS, MAX_AFTER_ANSWER_CHARS);
    if (typeof open !== "number") return open === "wait" && !ended ? null : [];
    const inside = after.slice(open + NEXT_OPENS.length);
    const close = tagWithin(inside, NEXT_CLOSES, MAX_NEXT_CHARS);
    if (close === "none") return [];
    if (close === "wait" && !ended) return null;
    // The reply ended inside them: its last line may be half a question.
    const whole = close === "wait" ? inside.lastIndexOf("\n") + 1 : close;
    const questions: string[] = [];
    for (const line of inside.slice(0, whole).split("\n")) {
      const question = line.trim().replace(LIST_SIGN, "").replace(IN_QUOTATION_MARKS, "$1").replace(/\s+/g, " ").trim();
      const same = sameQuestion(question);
      if (!same || question.length > MAX_ASK_NEXT_CHARS || MARK_OR_TAG.test(question) || known.has(same)) continue;
      known.add(same);
      questions.push(question);
      if (questions.length === MAX_ASK_NEXT) break;
    }
    return questions;
  }

  /** Sends a run of text without white space, or a whole mark, with the white space before it when that stays. */
  function write(piece: string, whole = false): void {
    const kept = !gap ? space : CLOSING_MARK.test(piece) ? "" : space.includes("\n") ? space.replace(/[^\n]/g, "") : space.slice(0, 1);
    let text = (sent === 0 ? "" : kept) + piece;
    space = "";
    gap = false;
    const room = chars - sent;
    if (text.length > room) {
      done = true;
      if (whole) return;
      text = text.slice(0, room).replace(/[\uD800-\uDBFF]$/, "");
    } else if (!whole && sent + text.length >= long) {
      // A script that puts no space after a full stop: stop at the first one past the mark.
      SENTENCE_END_NO_SPACE.lastIndex = Math.max(0, long - sent - 1);
      const stop = SENTENCE_END_NO_SPACE.exec(text);
      if (stop) {
        done = true;
        text = text.slice(0, stop.index + 1);
      }
    }
    out += text;
    sent += text.length;
    if (!whole) sentenceOver = SENTENCE_END.test(text);
  }

  /** The number of a line the model quoted, or null when the answer has all the sources it may have. */
  function numberOf(source: AskSource): number | null {
    const same = sources.find(
      (one) => one.chapterId === source.chapterId && one.blockId === source.blockId && one.offset === source.offset && one.quote.length === source.quote.length,
    );
    if (same) return same.n;
    if (sources.length >= most) return null;
    const numbered = { n: sources.length + 1, ...source };
    sources.push(numbered);
    // What was written before it goes first, so the order the reader gets is the order of the answer.
    flush();
    found.push({ event: "source", data: numbered });
    return numbered.n;
  }

  function flush(): void {
    if (out) found.push({ event: "delta", data: { text: out } });
    out = "";
  }

  /** Takes `count` characters off the front of what waits. */
  function skip(count: number): void {
    before = pending[count - 1] ?? before;
    pending = pending.slice(count);
  }

  /**
   * Reads the mark `pending` begins with. False when more of the reply is needed to know what it is.
   * A mark is "[[12: copied words]]". "[12: copied words]", "[[12]]" and "[12]" are taken for one too, so that no
   * paragraph number reaches the reader.
   */
  function readMark(ended: boolean): boolean {
    if (!ended && /^\[\[?\s*\d*\s*$/.test(pending)) return false;
    const head = /^\[(\[?)\s*(\d+)\s*(:?)/.exec(pending);
    const double = head?.[1] === "[";
    if (!head || (!double && BEFORE_OWN_BRACKET.test(before))) {
      write("[");
      skip(1);
      return true;
    }
    const close = double ? "]]" : "]";
    const rest = pending.slice(head[0].length);
    if (head[3] === "") {
      // A number alone. "[[12, 13]]" and the like are not marks: they stay as the model wrote them.
      if (rest.startsWith(close)) {
        gap = true;
        skip(head[0].length + close.length);
      } else if (rest === "" || close.startsWith(rest)) {
        if (!ended) return false;
        gap = true;
        skip(pending.length);
      } else {
        write("[");
        skip(1);
      }
      return true;
    }
    const end = rest.indexOf(close);
    if (end === -1) {
      if (!ended && pending.length <= MAX_MARK_CHARS) return false;
      // Never closed. At the end of the reply all of it goes; in the middle only its start, and the words read on.
      gap = true;
      skip(ended ? pending.length : head[0].length);
      return true;
    }
    const source = findQuote(paragraphs, Number(head[2]), rest.slice(0, end));
    const n = source && numberOf(source);
    if (n) write(`[[${n}]]`, true);
    else gap = true;
    skip(head[0].length + end + close.length);
    return true;
  }

  function take(text: string, ended: boolean): AskEvent[] {
    pending += text;
    while (pending && !done) {
      const blank = /^\s+/.exec(pending)?.[0];
      if (blank) {
        // A long answer stops where a sentence does.
        if (sent >= long && sentenceOver) done = true;
        space += blank;
        skip(blank.length);
      } else if (pending.startsWith("[")) {
        if (!readMark(ended)) break;
      } else {
        const stop = pending.search(/[\s[]/);
        const run = stop === -1 ? pending : pending.slice(0, stop);
        write(run);
        skip(run.length);
      }
    }
    if (done || ended) pending = "";
    flush();
    const events = found;
    found = [];
    return events;
  }

  /** Passes on what came: when that ended the answer, what was still waiting, and after it the questions it leads on to. */
  function read(text: string, ended: boolean): AskEvent[] {
    if (done) return [];
    const inner = answerText(text, ended);
    const closed = stage === "closed";
    const events = take(inner, closed);
    // The reply goes on, or the answer is as long as a note may keep and ends with no questions.
    if (!closed || done) return events;
    // No answer: no questions either.
    const questions = sent === 0 ? [] : questionsAfter(ended);
    if (!questions) return events;
    done = true;
    if (questions.length) events.push({ event: "next", data: { questions } });
    return events;
  }

  return {
    push: (text) => read(text, false),
    end: () => read("", true),
    get answered() {
      return sent > 0;
    },
    get done() {
      return done;
    },
  };
}

/**
 * Answers one question: the paragraphs to send are chosen, the model answers, and its reply is checked as it comes.
 * A text too long to send whole needs search words first, and the model names them in a short call of its own. That
 * makes two calls for one question, and a reader with a daily number of requests must pay for one: the question's
 * first call goes to `first`, which counts, and a call after it to `later`, the same helper without the count.
 * Throws LlmError when no answer came; aborting `signal` stops whichever call is running.
 */
export async function* answerQuestion(ask: AskQuestion, helpers: { first: Llm; later: Llm }, signal: AbortSignal): AsyncGenerator<AskEvent> {
  let helper = helpers.first;
  // A follow-up such as "why?" has no words of its own: the earlier questions carry them.
  let words = searchWords([ask.question, ask.quote, ...ask.history.map((turn) => turn.question).reverse()].join("\n"));
  if (!sentWhole(ask.passage)) {
    try {
      const named = await completeText(helper, { task: "search", ...searchWordsPrompt(ask), signal });
      words = [...new Set([...searchWords(named).slice(0, MAX_MODEL_WORDS), ...words])];
    } catch (error) {
      // The reader left, has used up the day, or has no helper: there is no answer to go on to.
      if (signal.aborted || (error instanceof LlmError && (error.kind === "limit" || error.kind === "cli_missing"))) throw error;
      // Anything else only costs the better search: the words of the question are searched for instead.
    }
    helper = helpers.later;
  }
  const paragraphs = chooseParagraphs(ask.passage, words.slice(0, MAX_SEARCH_WORDS));
  const reader = createAskReader(paragraphs, [...ask.history.map((turn) => turn.question), ask.question]);
  for await (const piece of helper.streamText({ task: "ask", ...askPrompt(ask, paragraphs), signal })) {
    yield* reader.push(piece);
    // Leaving the loop stops the model: what it writes after its answer and the questions under it is never waited for.
    if (reader.done) break;
  }
  yield* reader.end();
  if (!reader.answered) throw new LlmError("failed", NO_ANSWER);
}
