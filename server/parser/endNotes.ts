// Which footnote a number in the text belongs to, when the file does not raise it ("Calcutta.1") or prints its notes at
// the end of the chapter or the book. A number is linked only when it can belong to one note: a wrong note is worse than none.

import { noteNumbers } from "../../shared/speech-audio.ts";
import type { Block, Chapter } from "../../shared/types.ts";
import { CLOSED } from "./runningHeads.ts";
import { namesNotes, plainDigits } from "./scripts.ts";

/** A number that may point to a note. `stuck`: as large as the text, so it may be any number. */
export type Marker = { block: Block; start: number; end: number; label: string; page: number; chapter: number; stuck?: boolean };
type Note = { block: Block; label: string };
/** One list of notes, counted up by one; a number the file lost may be missing. `name`: the heading over it; `before`: the block of its chapter the list starts at. */
type List = { notes: Note[]; name: string; chapter: number; before: number };

/** On a word or a closing quote or bracket, with nothing between: "Calcutta1 was". */
const ON_A_WORD = /(?<=\p{Ll}{3}|\p{L}[)"\u201d\u2019\]])\d{1,3}(?=[\s.,;:!?)\]"\u201d\u2019]|$)/gu;

/** The same in a script with its own digits and no capitals, after "।" or a comma too: "কলকাতা।১ তারপর". */
const OWN_DIGITS = /(?<=[\p{L}\p{M}]{2}["'\u201d\u2019)\]]*[\u0964!?,;]?["'\u201d\u2019)\]]*)(?:(?![0-9])\p{Nd}){1,3}(?=[\s.,;:!?)\]"\u201d\u2019\u0964]|$)/gu;

/** The numbers of a printed line that may point to a note though they are as large as its words. */
export function stuckNumbers(line: string): { start: number; end: number }[] {
  // The word a comma's number needs after it may stand on the next line.
  const found = [...noteNumbers(line), ...noteNumbers(`${line.trimEnd()} a`), ...[...line.matchAll(ON_A_WORD), ...line.matchAll(OWN_DIGITS)].map((match) => ({ start: match.index, end: match.index + match[0].length }))];
  return [...new Map(found.map(({ start, end }) => [start, { start, end }])).values()].sort((a, b) => a.start - b.start);
}

/** The heading over a list of notes. */
export const isNotes = (text: string): boolean => /^(?:chapter |end ?|foot ?)?notes(?: and (?:references|sources))?[.:]?$/i.test(text) || namesNotes(text);
const NOTE = /^(\d{1,3})(?:[.)\u0964]\s*|\s+)(?=\S)/;
const wordsOf = (text: string): string[] => text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

type PrintedLine = { text: string; size: number; y: number };
/** How far under a heading its first note can stand: a line or two about the chapter's motto often come first. */
const NEAR = 8;
/**
 * The notes of the whole book: the one large "Notes" of the book, at the top of a page of its second half, with numbered
 * notes under it. With one after each chapter there is no such place. `rest` is the book without the lines of the notes:
 * under "Notes" the chapters are named again, and each of those lines would open its chapter a second time. The notes
 * last until a heading with no note close under it, or one that opens a part of its own (`isMatter`: an index).
 */
export function gatheredNotes<Page extends { num: number; lines: PrintedLine[] }>(
  pages: Page[], bodySize: number, isLabel: (text: string) => boolean, isMatter: (text: string) => boolean,
): { page: number; line: PrintedLine; rest: Page[] } | null {
  const isLarge = (line: PrintedLine) => line.size >= 1.1 * bodySize;
  const heads = pages.flatMap((page) => page.lines.filter((line) => isLarge(line) && isNotes(line.text.trim())).map((line) => ({ page, line })));
  const [head] = heads;
  if (!head || heads.length > 1 || head.page.lines[0] !== head.line || head.page.num <= pages.length / 2) return null;
  const lines = pages.filter((page) => page.num >= head.page.num).flatMap((page) => page.lines.map((line, i) => ({ line, first: i === 0 }))).slice(1);
  const labels = lines.map(({ line }) => NOTE.exec(plainDigits(line.text.trim()))?.[1]);
  const own = new Set<PrintedLine>();
  let last = 0;
  let count = 0;
  for (const [i, { line, first }] of lines.entries()) {
    const text = line.text.trim();
    const next = (label: string | undefined) => label !== undefined && (label === "1" || follows(label, last + 1));
    if ((isLarge(line) || (first && isLabel(text))) && (isMatter(text) || !labels.slice(i + 1, i + 1 + NEAR).some(next))) break;
    if (next(labels[i])) [last, count] = [Number(labels[i]), count + 1];
    own.add(line);
  }
  if (count < 3) return null;
  return { page: head.page.num, line: head.line, rest: pages.map((page) => (page.num < head.page.num ? page : { ...page, lines: page.lines.filter((line) => !own.has(line)) })) };
}

/** Whether a note numbered `label` can be the next one: `next` itself, or the one after it. */
export const follows = (label: string, next: number): boolean => Number(label) === next || Number(label) === next + 1;

function listsOf(chapters: Chapter[]): List[] {
  const lists: List[] = [];
  for (const [at, chapter] of chapters.entries()) {
    const all = isNotes(chapter.title.trim());
    let from = all ? 0 : -1;
    let list: List | null = null;
    let name = "";
    for (const [i, block] of chapter.blocks.entries()) {
      const text = block.text.trim();
      if (isNotes(text) && text.length < 40) {
        [from, list, name] = [i, null, ""];
        continue;
      }
      if (from < 0 || block.type === "image" || block.format === "footnote") continue;
      const label = block.type === "heading" ? undefined : NOTE.exec(plainDigits(text))?.[1];
      if (label && list && follows(label, Number(list.notes.at(-1)!.label) + 1)) list.notes.push({ block, label });
      else if (label && (label === "1" || !list)) lists.push((list = { notes: [{ block, label }], name, chapter: at, before: from }));
      else if (block.type === "heading" || (!label && text.length < 80 && !CLOSED.test(text))) [list, name] = [null, text];
      // Anything else is the next paragraph of a long note.
      // What follows a chapter's notes is not one of them, unless it is headed with the name of another chapter.
      if (!all && !list && lists.at(-1)?.chapter === at && namedChapter(name, chapters.slice(0, at + 1)) === null) break;
    }
  }
  return lists;
}

/** The chapter a list at the end of the book is for, by its heading: "Chapter 1", "The Mill" or "1. The Mill". */
function namedChapter(name: string, chapters: Chapter[]): number | null {
  const words = wordsOf(name).join(" ");
  if (!words) return null;
  const named = chapters.flatMap((chapter, at) => {
    const title = wordsOf(chapter.title).join(" ");
    return title && [[title, words], [words, title]].some(([long, short]) => long === short || long!.startsWith(`${short} `) || long!.endsWith(` ${short}`)) ? [at] : [];
  });
  return named.length === 1 ? named[0]! : null;
}

/** The number of each note of `list` among `markers`, which are in reading order. None when most cannot be told. */
function pairsOf(list: List, markers: Marker[]): [Marker, Block][] {
  const pairs = list.notes.flatMap(({ block, label }): [Marker, Block][] => {
    const all = markers.filter((marker) => marker.label === label);
    const raised = all.filter((marker) => !marker.stuck);
    const own = raised.length ? raised : all;
    return own.length === 1 ? [[own[0]!, block]] : [];
  });
  const inOrder = pairs.every(([marker], i) => i === 0 || markers.indexOf(pairs[i - 1]![0]) < markers.indexOf(marker));
  return inOrder && pairs.length >= list.notes.length / 2 ? pairs : [];
}

/** Links the numbers left over from the foot of the pages to the notes at the end of their chapter, or of the book. */
export function linkEndNotes(chapters: Chapter[], markers: Marker[]): void {
  const place = new Map<Block, number>();
  for (const chapter of chapters) for (const block of chapter.blocks) place.set(block, place.size);
  const free = markers.filter(({ block }) => place.has(block)).sort((a, b) => place.get(a.block)! - place.get(b.block)! || a.start - b.start);
  const lists = listsOf(chapters);
  const atEnd = lists.filter((list) => isNotes(chapters[list.chapter]!.title.trim()));
  const countedThrough = atEnd.every((list, i) => i === 0 || Number(list.notes[0]!.label) > Number(atEnd[i - 1]!.notes.at(-1)!.label));
  // The chapters whose numbers count from 1: as many of them as lists is the other way to tell which list is whose.
  const counted = [...new Set(free.filter((marker) => marker.label === "1").map((marker) => marker.chapter))].filter((at) => !atEnd.some((list) => list.chapter === at));
  for (const list of lists) {
    let own: Marker[];
    const before = (marker: Marker) => place.get(marker.block)! < place.get(chapters[list.chapter]!.blocks[list.before]!)!;
    // The notes of the whole book can stand in its last chapter, when nothing says that a new one begins there.
    const named = atEnd.includes(list) ? null : namedChapter(list.name, chapters.slice(0, list.chapter + 1));
    if (named !== null) own = free.filter((marker) => marker.chapter === named && before(marker));
    else if (!atEnd.includes(list)) own = free.filter((marker) => marker.chapter === list.chapter && before(marker));
    else {
      const at = countedThrough ? undefined : (namedChapter(list.name, chapters.slice(0, list.chapter)) ?? (counted.length === atEnd.length ? counted[atEnd.indexOf(list)] : -1));
      own = free.filter((marker) => (at === undefined ? marker.chapter < list.chapter : marker.chapter === at));
    }
    for (const [marker, note] of pairsOf(list, own)) link(marker, note);
  }
}

/** Makes `marker` open `note`. */
export function link({ block, start, end }: Marker, note: Block): void {
  note.format = "footnote";
  block.noteRefs = [...(block.noteRefs ?? []), { start, end, target: note.id }].sort((a, b) => a.start - b.start);
}
