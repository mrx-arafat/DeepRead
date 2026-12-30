// Finding words and sentences inside a block of book text.
// Inline typography can split DOM text nodes; every logical offset still refers to `block.text`.

import { HIGHLIGHT_COLORS } from "../../shared/types.ts";
import type { Block, HighlightColor } from "../../shared/types.ts";
import { textForListening } from "../../shared/footnotes.ts";
import { NUMBER_WORD, noteNumbers } from "../../shared/speech-audio.ts";
import { matchQuoteAt } from "./quoteSource.ts";
import { blockText, offsetInBlock, rangeWithin } from "./domText.ts";
import { blockElement } from "./mountRegistry.ts";

export type Span = { start: number; end: number };

export type Sentence = Span & { blockId: string; text: string };

/** Where a sentence sits in the book. Unlike a list index, it stays true when more chapters are added. */
export type SentenceAt = { blockId: string; start: number };

const words = new Intl.Segmenter("en", { granularity: "word" });
const sentences = new Intl.Segmenter("en", { granularity: "sentence" });

// A single hyphen between two words makes one term ("sense-data", "self-evident"); a dash or "--" does not.
const HYPHENS = new Set(["-", "\u2010", "\u2011"]);

// Borrowed phrases whose words mean nothing on their own in English: "priori" alone is no help to a reader.
// The first group is what stands before the phrase: a lookbehind would stop old iPhones loading the reader.
const PHRASES = new RegExp(
  `(^|[^\\p{L}\\p{N}])(${[
    "a priori",
    "a posteriori",
    "a fortiori",
    "ad hoc",
    "ad hominem",
    "ad infinitum",
    "ad nauseam",
    "bona fide",
    "ceteris paribus",
    "de facto",
    "de jure",
    "en masse",
    "et al",
    "et cetera",
    "inter alia",
    "ipso facto",
    "modus operandi",
    "mutatis mutandis",
    "non sequitur",
    "par excellence",
    "per se",
    "prima facie",
    "quid pro quo",
    "reductio ad absurdum",
    "status quo",
    "sui generis",
    "tabula rasa",
    "vice versa",
  ]
    .map((phrase) => phrase.replaceAll(" ", "\\s+"))
    .join("|")})(?![\\p{L}\\p{N}])`,
  "giu",
);

/** The word touching `offset`, a hyphenated term as one, or null when the offset sits in spaces or punctuation. */
function plainWordAt(text: string, offset: number): Span | null {
  const parts = [...words.segment(text)];
  const hit = parts.findIndex(
    (part) => part.isWordLike && offset >= part.index && offset <= part.index + part.segment.length,
  );
  if (hit === -1) return null;
  const joins = (i: number) =>
    HYPHENS.has(parts[i]?.segment ?? "") && Boolean(parts[i - 1]?.isWordLike && parts[i + 1]?.isWordLike);
  let first = hit;
  while (joins(first - 1)) first -= 2;
  let last = hit;
  while (joins(last + 1)) last += 2;
  const end = parts[last]!;
  return { start: parts[first]!.index, end: end.index + end.segment.length };
}

/**
 * A selection with each word it cuts in two taken whole. One that lies inside a single word stays as the reader made it.
 * Where it runs on into another paragraph, `end` is Infinity here, and `start` is -1 in the paragraph it ends in.
 */
export function wholeWords(text: string, start: number, end: number): Span {
  const first = plainWordAt(text, start);
  const last = plainWordAt(text, end);
  if ((first && first.start <= start && end <= first.end) || (last && last.start <= start && end <= last.end)) return { start, end };
  return {
    start: first && first.start < start && start < first.end ? first.start : start,
    end: last && last.start < end && end < last.end ? last.end : end,
  };
}

/**
 * The word touching `offset`, or null when the offset sits in spaces or punctuation.
 * A hyphenated term ("sense-data") or a borrowed phrase ("a priori") counts as one word.
 */
export function wordAt(text: string, offset: number): Span | null {
  const word = plainWordAt(text, offset);
  if (!word) return null;
  for (const match of text.matchAll(PHRASES)) {
    const phrase = { start: match.index + match[1]!.length, end: match.index + match[0].length };
    if (phrase.start <= word.start && word.end <= phrase.end) return phrase;
    if (phrase.start > word.end) break;
  }
  return word;
}

/** The word after `from` (or before it when `step` is -1); with no `from`, the first (or last) word. Null past the end. */
export function stepWord(text: string, from: Span | null, step: 1 | -1): Span | null {
  const parts = [...words.segment(text)].filter((part) => part.isWordLike);
  const next =
    step === 1
      ? parts.find((part) => part.index >= (from?.end ?? 0))
      : parts.findLast((part) => part.index + part.segment.length <= (from?.start ?? text.length));
  return next ? wordAt(text, next.index) : null;
}

/** Where the term sits in a short selection ("a priori", "common sense"), or null when the selection is a passage. */
export function termSpan(text: string): Span | null {
  // From the first letter or digit to the last, leaving out quotes and full stops picked up by the drag.
  const match = /[\p{L}\p{N}](?:[\s\S]*[\p{L}\p{N}])?/u.exec(text);
  if (!match) return null;
  const term = match[0];
  const isTerm =
    term.length <= 40 && /^[\p{L}\p{M}\p{N}'\u2019\u2010\u2011\s-]+$/u.test(term) && term.split(/\s+/).length <= 3;
  return isTerm ? { start: match.index, end: match.index + term.length } : null;
}

// Titles and citation words that a name or phrase always follows, never a new sentence. "etc." is left out: it usually does end one.
const ABBREVIATIONS = new Set(
  "mr. mrs. ms. dr. prof. st. mt. messrs. rev. capt. col. gen. lt. sgt. cf. e.g. i.e. viz. vs.".split(" "),
);

// Words that open a sentence far more often than a surname does: "of A and B. There may be" ends at "B.".
const OPENERS = new Set(
  `the a an this that these those there here it its he she they we you i in on at by for from to of with as if but and or
  so thus hence then now when where while what which who how why one some all any no not such let our his her their my
  your is are was were do does did can may must shall will should would could yet still however therefore also even
  only each every both many most other another since because although though after before until unless whether nor
  perhaps indeed`.split(/\s+/),
);

/** The segmenter breaks after "G." in "G. E. Moore", after "Mr.", after "Why?" and in "p. 12.": whether `next` carries on `before`. */
function continues(text: string, before: Span, next: Span): boolean {
  const last = /\S+$/.exec(text.slice(before.start, before.end))?.[0].replace(/^[("'\u2018\u201c[]+/, "") ?? "";
  if (ABBREVIATIONS.has(last.toLowerCase())) return true;
  // "see p. 12." and "In Vol. 2 Hume agrees": the word names the number after it, and the voice says "page 12".
  if (NUMBER_WORD.test(last) && /^\d/.test(text.slice(next.start, next.end))) return true;
  // "Why?" she asked. The segmenter waits for a capital after a full stop, but never after "?" or "!".
  if (/[?!]["'\u2019\u201d)\]]*$/.test(last) && /^\p{Ll}/u.test(text.slice(next.start)) && !text.slice(before.end, next.start).includes("\n")) return true;
  // An initial or a dotted acronym ("G.", "U.S."): it ends the sentence only when a sentence opener comes next.
  if (!/^(?:\p{Lu}\.)+$/u.test(last)) return false;
  const after = text.slice(next.start, next.end);
  if (/^\p{Lu}\.(?:\s|$)/u.test(after)) return true;
  const word = /^[("'\u2018\u201c[]*(\p{Lu}[\p{L}'\u2019-]*)/u.exec(after)?.[1];
  return word !== undefined && !OPENERS.has(word.toLowerCase());
}

/** Sentences of `text` with surrounding whitespace trimmed off. */
export function sentenceSpans(text: string): Span[] {
  const spans: Span[] = [];
  for (const part of sentences.segment(text)) {
    const trimmed = part.segment.trim();
    if (!trimmed) continue;
    const start = part.index + part.segment.indexOf(trimmed);
    const span = { start, end: start + trimmed.length };
    const before = spans.at(-1);
    if (before && continues(text, before, span)) before.end = span.end;
    else spans.push(span);
  }
  return endedAtNotes(text, spans);
}

/**
 * `spans` with a sentence ended after each footnote number stuck to its last word ("...along the quay.1 Later, most"):
 * the segmenter sees no end there, or cuts before the number ("Was it true?" / "6 Nobody asked."), and the number is
 * not said (forVoice), so it belongs to the sentence it is stuck to.
 */
function endedAtNotes(text: string, spans: Span[]): Span[] {
  const notes = noteNumbers(text).filter((note) => note.ends);
  if (!notes.length) return spans;
  const cut: Span[] = [];
  for (const span of spans) {
    let from = span.start;
    for (const note of notes) {
      if (note.start < from || note.end > span.end) continue;
      const before = cut.at(-1);
      if (note.start > from) cut.push({ start: from, end: note.end });
      else if (before?.end === note.start) before.end = note.end;
      else continue;
      from = note.end + (/^\s*/.exec(text.slice(note.end))?.[0].length ?? 0);
    }
    if (from < span.end) cut.push({ start: from, end: span.end });
  }
  return cut;
}

// Blocks never change once loaded, so each is split once, not again every time a chapter is appended.
const splitBlocks = new WeakMap<Block, Sentence[]>();

// A heading is a title, not prose: "CHAPTER I. APPEARANCE AND REALITY" is one thing to say, not two sentences.
// A long "heading" is more likely a paragraph the parser mistook for one, so it is split like any text.
const MAX_HEADING = 160;

function spansOf(block: Block, text: string): Span[] {
  // An ornament between two parts ("* * *", "//") is nothing to say.
  if (!/[\p{L}\p{N}]/u.test(text)) return [];
  if (block.type !== "heading" || text.length > MAX_HEADING) return sentenceSpans(text);
  const title = text.trim();
  return title ? [{ start: text.indexOf(title), end: text.indexOf(title) + title.length }] : [];
}

/** Every sentence of `blocks`, in reading order. */
export function sentencesOf(blocks: Block[]): Sentence[] {
  return blocks.flatMap((block) => {
    let list = splitBlocks.get(block);
    if (!list) {
      const text = textForListening(block);
      list = spansOf(block, text).map((span) => ({
        ...span,
        blockId: block.id,
        text: text.slice(span.start, span.end),
      }));
      splitBlocks.set(block, list);
    }
    return list;
  });
}

/** Index of the sentence at `at`, or -1 when it is not in the list. */
export function sentenceIndex(sentences: Sentence[], at: SentenceAt): number {
  return sentences.findIndex((sentence) => sentence.blockId === at.blockId && sentence.start === at.start);
}

/**
 * Where a quote the reader selected sits, starting in block `blockId`: one span in each block it covers, none if it
 * is not there. `offset`, where it starts in that block when known, tells apart the same words said twice there.
 */
export function quoteSpans(blocks: Block[], blockId: string, quote: string, offset?: number): { blockId: string; span: Span }[] {
  // Figures have no selectable text and contribute no line to a copied multi-block passage.
  blocks = blocks.filter((block) => block.type !== "image" && block.text.trim() !== "");
  let at = blocks.findIndex((block) => block.id === blockId);
  const text = blocks[at]?.text ?? "";
  const whole = offset !== undefined && text.startsWith(quote, offset) ? offset : text.indexOf(quote);
  if (whole !== -1) return [{ blockId, span: { start: whole, end: whole + quote.length } }];
  const firstLine = quote.split(/\s*\n\s*/)[0] ?? "";
  if (firstLine) {
    const start = offset !== undefined && text.startsWith(firstLine, offset) ? offset : text.indexOf(firstLine);
    const match = matchQuoteAt(blocks, at, quote, start);
    if (match) return match;
  }
  // A selection over several paragraphs: the copied text breaks lines between them. It runs from somewhere in the
  // first paragraph to its end, over whole ones, into the start of the last. A note card in between came along too.
  const [first = "", ...rest] = quote.split(/\s*\n\s*/);
  if (!first || !text.endsWith(first)) return [];
  const spans = [{ blockId, span: { start: text.length - first.length, end: text.length } }];
  for (const part of rest) {
    const next = blocks[at + 1];
    if (!part || !next?.text.startsWith(part)) continue;
    spans.push({ blockId: next.id, span: { start: 0, end: part.length } });
    at += 1;
  }
  return spans;
}

/** Whether `span` holds every word of `text`, whatever space stands around them: a block marked whole. */
export function wholeText(text: string, span: Span): boolean {
  return text.slice(0, span.start).trim() === "" && text.slice(span.end).trim() === "";
}

/** The book block element that contains `node`, if any. */
export function blockOf(node: Node | null): HTMLElement | null {
  const element = node instanceof Element ? node : (node?.parentElement ?? null);
  return element?.closest<HTMLElement>("[data-block]") ?? null;
}

/** The place in a text of the page that is nearest a point of the window. */
export function caretAt(x: number, y: number): { node: Text; offset: number } | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (doc.caretPositionFromPoint) {
    const caret = doc.caretPositionFromPoint(x, y);
    return caret?.offsetNode instanceof Text ? { node: caret.offsetNode, offset: caret.offset } : null;
  }
  const range = doc.caretRangeFromPoint?.(x, y);
  return range?.startContainer instanceof Text
    ? { node: range.startContainer, offset: range.startOffset }
    : null;
}

/** A range around the word under the pointer, or null if the pointer is not on a word. */
export function wordRangeAtPoint(x: number, y: number): Range | null {
  const caret = caretAt(x, y);
  const block = caret && blockOf(caret.node);
  if (!caret || !block) return null;
  const span = wordAt(blockText(block), offsetInBlock(block, caret.node, caret.offset));
  if (!span) return null;
  const range = rangeWithin(block, span.start, span.end);
  if (!range) return null;
  // The caret snaps to the nearest text even from empty space, so confirm the pointer hit the word.
  const slack = 3;
  const hit = [...range.getClientRects()].some(
    (rect) =>
      x >= rect.left - slack && x <= rect.right + slack && y >= rect.top - slack && y <= rect.bottom + slack,
  );
  return hit ? range : null;
}

/** A range over part of a rendered block (or chapter title), or null if it is not on the page. */
export function rangeInBlock(blockId: string, span: Span): Range | null {
  const element = blockElement(blockId);
  return element ? rangeWithin(element, span.start, span.end) : null;
}

/** A range over all the words of an element on the page, from its first text to its last. */
export function rangeOver(element: HTMLElement): Range | null {
  return rangeWithin(element, 0, blockText(element).length);
}

// Where marks overlap, a later one here is painted over an earlier one: a word looked up inside the sentence
// being read keeps its own mark, passages with notes lie under everything passing, and the reader's own
// highlights lie under those, so the sentence and word being read aloud still show on a highlighted passage.
// The text Skim softens lies under even the highlights: they bring the full ink back, as soft ink is too faint to
// read on their colours. The mark of the pacer gives way only to a word looked up and the word cursor. The wash of a
// paragraph picked in its translation (tongue/picked.ts) lies under the highlights as well: one that is highlighted
// keeps its colour while the reader chooses.
const LAYERS = ["dr-soft", "dr-picked", ...HIGHLIGHT_COLORS.map(highlightMark), "dr-kept", "dr-connected", "dr-note", "dr-note-active", "dr-search", "dr-found", "dr-sentence", "dr-spoken", "dr-found-now", "dr-pace", "dr-word", "dr-cursor"];

/** The named mark a highlight colour is painted with, styled by its own `::highlight(dr-hl-<colour>)` rule. */
export function highlightMark(color: HighlightColor): string {
  return `dr-hl-${color}`;
}

/** Paint (or clear) a named highlight without touching the DOM. Styled via `::highlight(name)`. */
export function setHighlight(name: string, range: Range | Range[] | null) {
  if (!("highlights" in CSS)) return;
  const ranges = [range ?? []].flat();
  if (!ranges.length) {
    CSS.highlights.delete(name);
    return;
  }
  const highlight = new Highlight(...ranges);
  highlight.priority = LAYERS.indexOf(name);
  CSS.highlights.set(name, highlight);
}

/** The text a named highlight marks now, if any. */
export function highlighted(name: string): Range | null {
  if (!("highlights" in CSS)) return null;
  const range = CSS.highlights.get(name)?.values().next().value;
  return range instanceof Range ? range : null;
}
