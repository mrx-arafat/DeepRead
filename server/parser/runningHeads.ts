// What tells a running head or a page number from the book's own text at the edge of a page.
// In doubt a line is the book's own: a running head left in is ugly, a lost sentence is a fault.
import { includeWord, pageFragment } from "./diagnostics.ts";
import type { Evidence } from "./diagnostics.ts";

type Part = { text: string; x: number; x2: number; /** What the part was drawn from; its measures go into the line's evidence. */ item: Parameters<typeof includeWord>[1] };
export type EdgeLine = {
  page: number; x: number; x2: number; y: number; size: number; text: string;
  parts: Part[]; cells?: { x: number; x2: number; text: string }[]; evidence: Evidence;
};
/** The left and right edges of a page's text. */
export type Column = { left: number; right: number };

export const PAGE_NUMBER = /^(?:page\s*)?(\d{1,6}|[ivxlcdm]{1,15})(?:\s*(?:of|\/)\s*\d+)?$/i;
/** The dashes, bars and dots a page number is framed with. */
export const EDGE_MARKS = /^[\s\-\u2013\u2014|\u2022\u00B7]+|[\s\-\u2013\u2014|\u2022\u00B7]+$/g;

/** What a sentence ends with, in Bangla and Hindi, Chinese and Urdu too. */
export const CLOSED = /[.!?:;\u2026\u0964\u0965\u3002\uFF01\uFF1F\u06D4\u061F]["'\u201D\u2019\u00BB)\]]*$/u;
const PAUSED = /[,\u3001\uFF0C]["'\u201D\u2019\u00BB)\]]*$/u;

/** Whether a sentence has ended with this line. */
export const endsSentence = (text: string): boolean => CLOSED.test(text.trim());
/** In the middle of a sentence, or of a numbered one ("12 the river"). */
export const startsLowerCase = (text: string): boolean => /^(?:\d+[.)]?\s+)?["'\u201C\u2018(\[]*\p{Ll}/u.test(text.trim());
/** Set in capitals throughout, with letters enough to say so. */
export const inCapitals = (text: string): boolean => /\p{Lu}.*\p{Lu}.*\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
/** Breaks off at a comma, as no title does. */
export const endsInClause = (text: string): boolean => PAUSED.test(text.trim());
/** Ends as a sentence or a clause does, which few running heads in ordinary letters do. */
export const endsLikeProse = (text: string): boolean => !inCapitals(text) && (endsSentence(text) || endsInClause(text));

/** A capital or a number opens a sentence or a title. A script without capitals never says so. */
export const opensAfresh = (text: string): boolean => /^["'\u201C\u2018(\[]*[\p{Lu}\p{N}]/u.test(text.trim());

/** Whether a sentence plainly runs from `before` into `after`, so that a title between them is no part of the text. */
export const readsOn = (before: string | undefined, after: string | undefined): boolean =>
  before !== undefined && after !== undefined && !endsSentence(before) && startsLowerCase(after);

/**
 * The page number that stands level with other text but apart from it, in the margin or across a wide gap, as the parts
 * it is made of. Null when the number may belong to the words beside it ("12 The river", "Day 3").
 */
export function numberApart(line: EdgeLine, column: Column | null): { label: string; parts: Part[] } | null {
  const { parts, size } = line;
  for (const side of ["start", "end"] as const) {
    const inward = side === "start" ? parts : [...parts].reverse();
    let taken = 1;
    while (taken < inward.length && gapBetween(inward[taken - 1]!, inward[taken]!) <= 0.6 * size) taken++;
    if (taken === inward.length) continue;
    const own = side === "start" ? inward.slice(0, taken) : inward.slice(0, taken).reverse();
    const label = PAGE_NUMBER.exec(own.map((part) => part.text).join("").replace(EDGE_MARKS, ""))?.[1];
    if (!label) continue;
    const inMargin = column !== null && (side === "start" ? own.at(-1)!.x2 <= column.left - 0.3 * size : own[0]!.x >= column.right + 0.3 * size);
    if (inMargin || gapBetween(inward[taken - 1]!, inward[taken]!) >= 1.5 * size) return { label, parts: own };
  }
  return null;
}

const gapBetween = (a: Part, b: Part): number => Math.max(a.x, b.x) - Math.min(a.x2, b.x2);

/** Takes `gone` off the line, so what is left has the text, edges and source box it would have had without them. False, and nothing changed, when the text does not show them plainly. */
export function takeOff(line: EdgeLine, gone: Part[]): boolean {
  const said = gone.map((part) => part.text).join("").replace(/\s+/g, " ").trim();
  const first = line.parts[0] === gone[0];
  const rest = line.parts.filter((part) => !gone.includes(part));
  const plain = first ? line.text.startsWith(`${said} `) : line.text.endsWith(` ${said}`);
  if (!plain || !rest.length) return false;
  line.text = first ? line.text.slice(said.length).trim() : line.text.slice(0, -said.length).trim();
  line.parts = rest;
  line.x = rest[0]!.x;
  line.x2 = Math.max(...rest.map((part) => part.x2));
  line.evidence = pageFragment(line.page);
  for (const { item } of rest) includeWord(line.evidence, item);
  // The number was a cell of its own, being that far from the rest.
  line.cells = line.cells?.filter((cell) => cell.x2 >= line.x && cell.x <= line.x2);
  return true;
}
