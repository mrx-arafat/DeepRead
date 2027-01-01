// Explaining a chapter back: what the page and the server agree on. At a chapter's end the reader tells the chapter in
// their own words, spoken or typed, and is shown what they have, what they left out and what the book says otherwise,
// each point with its line of the book. Nothing is scored, and what the reader said is neither kept nor logged.
import type { LangCode } from "./types.ts";

/**
 * The longest explanation the server takes, in characters as JavaScript counts them. Three minutes of fast speech are
 * about 3,500, so a reader who types has room too. The shortest is one character that is not white space.
 */
export const EXPLAIN_BACK_MAX_CHARS = 6_000;

/**
 * POST /api/ai/explain-back. The rights, the reader's limits, the model and the cancelling are the chapter summary's
 * (POST /api/ai/chapter with the kind "recap"): closing the request stops the model.
 *
 * What cannot be checked is refused before the answer begins, as JSON {error, message}: 400 "invalid_request" (no book,
 * chapter or text), 400 "explain_back_too_long" (its message is for the reader), 400 "invalid_lang", and 404 for a book
 * or a chapter that is not there.
 */
export type ExplainBackRequest = {
  bookId: string;
  chapterId: string;
  /** What the reader said or typed, in any language, as they checked it. */
  text: string;
  /** The reader's language. */
  lang: LangCode;
  /** As for the summary: the reader has the page in `lang`, so the answer is written in it. Otherwise it is in English. */
  own?: boolean;
};

/**
 * The answer comes as the chapter summary does (streamRecap in src/api.ts): server-sent events `source` {n, chapterId,
 * blockId, offset, quote, before, after, part} and `delta` {text}, then exactly one `done` {} or `error` {message,
 * retry}. Put together, the text is the summary's kind: parts that each begin with their name, bold and with a colon
 * ("**You left out:**"), lines that start with "- ", and "[[1]]" where source 1 stands, always at the end of its
 * point. So recapParts (src/reader/recap/recapParts.ts) reads it as it is: each part comes out with the kind "other",
 * its `name` one of those below, and its `lines`.
 *
 * The names are these in every language the answer is written in. A part with nothing to say is left out. Every
 * source is a line of this chapter: a point whose line is not in the chapter comes without a mark, never with a line
 * from elsewhere. The answer is never cached: asking again with the same words writes a new one.
 */
export const EXPLAIN_BACK_PARTS = {
  /** The main points the reader told rightly. Up to five lines, each with its line of the book. */
  have: "You have it",
  /** The points that matter most among those the reader did not tell. Up to three lines, each with its line of the book. */
  missed: "You left out",
  /** Where the book says otherwise than the reader did, with what it does say. Up to three lines, each with its line of the book. */
  again: "Look again",
  /**
   * Instead of the three above, when the reader said too little to go by, or spoke of something else than this chapter:
   * one or two kind sentences that say so, then one question to start from, the last line of the part. No mark.
   */
  start: "Start here",
} as const;

export type ExplainBackPart = keyof typeof EXPLAIN_BACK_PARTS;
