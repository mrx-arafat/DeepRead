// "Last time you read": two or three sentences for a reader who comes back to a book, over the raw text of "Where I left off".
// They are written from only what the reader has read, and each stands on a line of the book, checked as an answer's is (ask.ts).
import { MIN_REMINDER_WORDS, type AskSource, type Chapter, type ParsedBook, type TextPlace } from "../shared/types.ts";
import { countWords } from "../src/reader/speed/pace.ts";
import { createAskReader, sendable, type AnswerRoom, type AskParagraph } from "./ask.ts";
import { isRecord } from "./http.ts";
import { completeText, LlmError, type Llm } from "./llm.ts";
import type { Prompt } from "./prompts.ts";

/** About this much of the text before the reader's place is sent, a paragraph at a time: some 2,000 words. */
const ROOM_CHARS = 12_000;
/** Three sentences are asked for; a model that writes more is cut here. */
const MOST_SENTENCES = 4;
const REMINDER_ROOM: AnswerRoom = { chars: 1_600, sources: 6 };

export const wordsIn = (paragraphs: AskParagraph[]): number => paragraphs.reduce((sum, one) => sum + countWords(one.block.text), 0);

/**
 * The last pages the reader read, up to the letter they stopped at. The paragraph they stopped in is cut there, so
 * nothing after it can be sent, quoted or shown beside a quote. A chapter only just begun is led up to by the end of the
 * main chapter before it. Null when the place is not in the chapter.
 */
export function readSoFar(book: ParsedBook, chapter: Chapter, place: TextPlace): AskParagraph[] | null {
  const at = chapter.blocks.findIndex((block) => block.id === place.blockId);
  if (at === -1 || place.start > chapter.blocks[at]!.text.length) return null;
  const before = new Set(chapter.blocks.slice(0, at));
  const read: AskParagraph[] = [];
  for (const block of sendable(chapter)) {
    if (before.has(block)) read.push({ chapter, block });
    else if (block.id === place.blockId) {
      const text = block.text.slice(0, place.start);
      if (text.trim()) read.push({ chapter, block: { ...block, text } });
    }
  }
  if (wordsIn(read) < MIN_REMINDER_WORDS) {
    const previous = book.chapters.slice(0, book.chapters.findIndex((one) => one.id === chapter.id)).findLast((one) => (one.kind ?? "body") === "body");
    if (previous) read.unshift(...sendable(previous).map((block) => ({ chapter: previous, block })));
  }
  let from = read.length;
  for (let room = ROOM_CHARS; from > 0 && room > 0; room -= read[from]!.block.text.length) from--;
  return read.slice(from);
}

/**
 * What a reminder is kept under: the text to the end of the paragraph the reader stopped in, and not to their letter. A
 * place is the first letter of a line, which is another one on another screen, and the reminder should be found there too.
 * It is for the key alone and is never sent. With the whole paragraph in it, a paragraph that is repaired is asked for anew.
 */
export function readToParagraphEnd(book: ParsedBook, chapter: Chapter, { blockId }: TextPlace): AskParagraph[] {
  const stopped = chapter.blocks.find((block) => block.id === blockId);
  return (stopped && readSoFar(book, chapter, { blockId, start: stopped.text.length })) ?? [];
}

/** A reminder as it is kept with the book. Its text is empty when nothing the AI wrote stood. */
export type KeptReminder = { text: string; sources: AskSource[] };

export function keptReminder(value: unknown): KeptReminder | null {
  return isRecord(value) && typeof value.text === "string" && Array.isArray(value.sources) ? (value as KeptReminder) : null;
}

/** Words up to their marks, with a full stop that was written after the marks. */
const MARKED = /(.*?)((?:\s*\[\[\d+\]\])+)([.!?\u0964\u06D4\u061F]*)/g;
/** The end of a sentence with another one after it. The stop after a title or an initial ends none: "Mr. Bell". */
const EARLIER_SENTENCES = /^.*(?:(?<!(?:^|[^\p{L}\p{M}])(?:Mrs?|Ms|Dr|St|Jr|Sr|Rev|Col|Gen|Lt|Sgt|Capt|Prof|Mme|Mlle|Messrs|vs|etc|No|\p{L}))\.|[!?\u0964\u06D4\u061F])["'\u201D\u2019)]*\s+(?=["'\u201C\u2018(]*[\p{Lu}\p{Lo}])/su;

/** Only the sentences that stand on a line of the book: one without a mark may be what the AI remembers, and not what the reader has read. */
export function provenSentences(text: string): string {
  const proven = text.split("\n").flatMap((line) =>
    [...line.matchAll(MARKED)].flatMap(([, words = "", marks = "", stop = ""]) => {
      const said = (words.replace(EARLIER_SENTENCES, "") + stop).replace(/^[-*\u2022\s]+/, "").trim();
      return said ? [`${said} ${marks.trim()}`] : [];
    }),
  );
  return proven.slice(0, MOST_SENTENCES).join(" ");
}

/** Asks for the reminder and checks it. Throws LlmError when no answer came. */
export async function writeReminder(read: AskParagraph[], prompt: Prompt, helper: Llm): Promise<KeptReminder> {
  // No signal: a reader who closes the dialog early finds the reminder there the next time, for the same one request.
  const reply = await completeText(helper, { task: "reminder", ...prompt });
  const reader = createAskReader(read, [], REMINDER_ROOM);
  const sources: AskSource[] = [];
  let text = "";
  for (const one of [...reader.push(reply), ...reader.end()]) {
    if (one.event === "delta") text += one.data.text;
    else if (one.event === "source") {
      const { n: _n, ...source } = one.data;
      sources.push(source);
    }
  }
  if (!reader.answered) throw new LlmError("failed", "The AI sent back an empty answer. Please try again.");
  const proven = provenSentences(text);
  return { text: proven, sources: proven ? sources : [] };
}
