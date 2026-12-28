// The summary after a chapter: every point it makes, what leads to what, and where earlier chapters spoke of the same.
// Each line of it points at the book's own words, checked the way an answer to a question is (ask.ts).
import type { AskSource, Chapter, ParsedBook } from "../shared/types.ts";
import { chooseParagraphs, commonWords, createAskReader, sendable, type AnswerRoom, type AskEvent, type AskParagraph, type SendRoom } from "./ask.ts";
import { isRecord } from "./http.ts";
import { LlmError, type Llm } from "./llm.ts";
import type { Prompt } from "./prompts.ts";

/** A longer chapter is sent as its beginning and its end, this much of each. */
const HALF_CHAPTER_CHARS = 200_000;
/** Of the chapters before it: about ten thousand tokens at most, the pages just before and those that share its words. */
const EARLIER_ROOM: SendRoom = { whole: 40_000, near: 8_000, far: 30_000 };
const RECAP_ROOM: AnswerRoom = { chars: 12_000, sources: 40 };
/** One point for about this many words, so a short chapter is not padded and a long one is not cut to a handful. */
const WORDS_A_POINT = 300;
const POINTS = { least: 4, most: 18 };

export type RecapPassage = { own: AskParagraph[]; earlier: AskParagraph[]; /** Whether the middle of the chapter was too much to send. */ cut: boolean; points: number };

const paragraphsOf = (chapter: Chapter): AskParagraph[] => sendable(chapter).map((block) => ({ chapter, block }));

/** Both ends of a chapter that is too long to send whole, a paragraph at a time. */
function bothEnds(all: AskParagraph[]): AskParagraph[] {
  const from = (list: AskParagraph[]): number => {
    let size = 0;
    const over = list.findIndex((one) => (size += one.block.text.length) > HALF_CHAPTER_CHARS);
    return over === -1 ? list.length : Math.max(over, 1);
  };
  const head = from(all);
  const tail = Math.max(head, all.length - from([...all].reverse()));
  return [...all.slice(0, head), ...all.slice(tail)];
}

/** What a summary is written from: the chapter, and what the chapters before it say of the same things. Never a later one: that would tell what is to come. */
export function recapPassage(book: ParsedBook, chapter: Chapter): RecapPassage {
  const all = paragraphsOf(chapter);
  const own = bothEnds(all);
  const text = own.map((one) => one.block.text).join("\n");
  const before = book.chapters.slice(0, book.chapters.findIndex((one) => one.id === chapter.id));
  const paragraphs = before.filter((one) => (one.kind ?? "body") === "body").flatMap(paragraphsOf);
  const earlier = chooseParagraphs({ paragraphs, at: paragraphs.length - 1 }, commonWords(`${chapter.title}\n${text}`), EARLIER_ROOM);
  const words = text.split(/\s+/).length;
  return { own, earlier, cut: own.length < all.length, points: Math.min(POINTS.most, Math.max(POINTS.least, Math.round(words / WORDS_A_POINT))) };
}

/** A summary as it is kept with the book: its text, with "[[1]]" where source 1 stands. */
export type KeptRecap = { text: string; sources: AskSource[] };

export function keptRecap(value: unknown): KeptRecap | null {
  return isRecord(value) && typeof value.text === "string" && value.text !== "" && Array.isArray(value.sources) ? (value as KeptRecap) : null;
}

/** A kept summary, as the events a fresh one arrives in. */
export function* recapEvents({ text, sources }: KeptRecap): Generator<AskEvent> {
  for (const [index, source] of sources.entries()) yield { event: "source", data: { n: index + 1, ...source } };
  yield { event: "delta", data: { text } };
}

/** Writes the summary: its events as they come and, when it is whole, the summary to keep. Throws LlmError when none came. */
export async function* writeRecap({ own, earlier }: RecapPassage, prompt: Prompt, helper: Llm, signal: AbortSignal): AsyncGenerator<AskEvent, KeptRecap> {
  const reader = createAskReader([...earlier, ...own], [], RECAP_ROOM);
  const kept: KeptRecap = { text: "", sources: [] };
  function* keep(events: AskEvent[]): Generator<AskEvent> {
    for (const one of events) {
      if (one.event === "next") continue;
      if (one.event === "delta") kept.text += one.data.text;
      else {
        const { n: _n, ...source } = one.data;
        kept.sources.push(source);
      }
      yield one;
    }
  }
  for await (const piece of helper.streamText({ task: "recap", ...prompt, signal })) {
    yield* keep(reader.push(piece));
    if (reader.done) break;
  }
  yield* keep(reader.end());
  if (!reader.answered) throw new LlmError("failed", "The AI sent back an empty answer. Please try again.");
  return kept;
}
