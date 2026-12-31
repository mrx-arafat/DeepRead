// Where the chapters of a PDF without bookmarks begin, when no heading says "Chapter N": from its contents page, or from
// short lines that open new pages. Three that agree are needed: a wrong chapter is worse than a plain part of the book.

import { endsSentence } from "./runningHeads.ts";
import { asWritten, isLabelWord, labelIn, plainDigits } from "./scripts.ts";

export type Line = { text: string; x: number; x2: number; y: number; size: number; tableId?: string; parts?: { style?: { bold?: boolean } }[] };
export type Page = { num: number; lines: Line[]; view: number[] };
export type Stats = { bodySize: number; leading: number };
export type Start = { title: string; page: number; /** The top of its title; null when it starts with the page. */ y: number | null };
/** A link to a place in the book. `rect` is on the page, from the bottom left. */
export type PageLink = { page: number; rect: number[]; to: number; top: number | null };

const ENOUGH = 3;
const CONTENTS = /^(?:table of )?contents$|^(?:inhalt(?:sverzeichnis)?|sommaire|table des mati[eè]res|[ií]ndice|contenido|sum[aá]rio|সূচিপত্র|সূচী?পত্র|সূচি)$/iu;
/** Front matter that looks like a contents page and lists something else. */
const OTHER_LIST = /^(?:(?:list of )?(?:illustrations|figures|tables|plates|maps|abbreviations)|index)$/i;
/** A Roman number up to 89, and no word spelled with its letters ("mill", "civil"). */
const ROMAN = "(?=[ivxl])(?:xl|l?x{0,3})(?:ix|iv|v?i{0,3})";
/** "The Mill . . . . 12": a title, then its page. A Roman page number is in small letters: the II of "World War II" is no page. */
const ROW = new RegExp(`^(.*\\p{L}.*?)[\\s.\\u2026\\u00B7_]+(\\d{1,4}|${ROMAN})$`, "u");
/** The 3 of "Chapter 3" is no page. */
const LABEL_WORD = /^(?:chapter|chap\.?|part|book|volume|section|lesson|letter|day|act|scene)$/i;
/** What can stand over a title and belongs to it. */
const LABEL = /^(?:chapter|chap\.?|part|book|volume|section|lesson|letter|day|act|scene)?\s*(?:\d{1,3}|[ivxlc]{1,7})?[.:]?$/i;
/** "3. The Mill" may be printed without its number over the chapter. */
export const NUMBERED = /^(?:(?:chapter|chap\.?)\s+)?(?:\p{Nd}{1,3}|[ivxlc]{1,7})[.):\u0964]?\s+/iu;

const keyOf = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

type Row = { /** The ways its title may be printed, the fullest first. */ titles: string[]; printed: string | null; x: number; line: Line; to?: number; top?: number | null };

/** The pages at the front where a contents page can stand. */
export const frontPages = (numPages: number): number => Math.min(numPages, Math.max(20, Math.ceil(numPages * 0.1)));

function rowsOf(page: Page, headed: number): Row[] {
  const rows: Row[] = [];
  let above: Line | null = null;
  for (const line of page.lines.slice(headed + 1)) {
    const text = line.text.trim();
    const match = ROW.exec(plainDigits(text));
    const named = match && text.slice(0, match[1]!.length).trim();
    const numbered = named && !LABEL_WORD.test(named) && !isLabelWord(named) ? match : null;
    const title = numbered ? named! : text;
    // A long title has its page only on its last line. Whether the line above is part of it shows where the title stands.
    const wrapped = numbered && above && above.y - line.y < 2 * line.size ? `${above.text.trim()} ${title}` : null;
    if (/\p{L}/u.test(title)) rows.push({ titles: wrapped ? [wrapped, title] : [title], printed: numbered?.[2]!.toLowerCase() ?? null, x: wrapped ? Math.min(above!.x, line.x) : line.x, line });
    above = numbered ? null : line;
  }
  return rows;
}

/** The chapters only: a contents page that lists every section would cut the book into scraps. */
function topRows<T extends { x: number }>(rows: T[], size: number, numPages: number): T[] {
  const indents: number[] = [];
  for (const x of rows.map((row) => row.x).sort((a, b) => a - b)) if (indents.length === 0 || x - indents.at(-1)! > 0.8 * size) indents.push(x);
  for (const indent of indents) {
    const taken = rows.filter((row) => row.x <= indent + 0.8 * size);
    if (taken.length >= ENOUGH && numPages / taken.length <= 40) return taken;
  }
  return rows;
}

/** The chapters in the order they are listed, and only when enough of them were seen to be where the list says. */
function agreed(starts: (Start & { seen: boolean })[], pages: Page[]): Start[] | null {
  const seen = starts.filter((start) => start.seen);
  if (seen.length < ENOUGH || seen.length < starts.length / 2) return null;
  const inOrder: Start[] = [];
  for (const [at, { seen: sure, ...start }] of starts.entries()) {
    const next = starts.slice(at + 1).find((other) => other.seen);
    const from = inOrder.at(-1)?.page ?? 0;
    if (start.page < from) continue;
    // One whose title was not seen on its page (it can be a picture) must not cut a sentence that runs on from the page before.
    const before = pages[start.page - 2]?.lines.at(-1);
    if (!sure && (start.page === from || (next && start.page >= next.page) || (before && !endsSentence(before.text)))) continue;
    inOrder.push(start);
  }
  return inOrder.length >= ENOUGH ? inOrder : null;
}

/** From a contents page whose lines are links to the chapters. */
export function chaptersFromLinks(pages: Page[], links: PageLink[], stats: Stats): Start[] | null {
  const rows: Row[] = [];
  for (const page of pages.slice(0, frontPages(pages.length))) {
    const onPage = links.filter((link) => link.page === page.num);
    if (onPage.length < ENOUGH) continue;
    const here: Row[] = [];
    for (const line of page.lines) {
      const link = onPage.find(({ rect: [left, bottom, right, top] }) => line.y + 0.3 * line.size > bottom! && line.y + 0.3 * line.size < top! && right! > line.x && left! < line.x2);
      if (!link || link.to === page.num) continue;
      const match = ROW.exec(line.text.trim());
      const title = (match && !LABEL_WORD.test(match[1]!.trim()) ? match[1]! : line.text).trim();
      const last = here.at(-1);
      if (last && last.to === link.to && last.top === link.top) last.titles[0] += ` ${title}`; // a title over two lines
      else if (/[\p{L}\p{N}]/u.test(title)) here.push({ titles: [title], printed: null, x: line.x, line, to: link.to, top: link.top });
    }
    // Links in running text lead to notes and to other pages; a contents page is links and little else.
    if (here.length >= page.lines.length / 2) rows.push(...here);
  }
  const chapters = topRows(rows, stats.bodySize, pages.length);
  if (new Set(chapters.map((row) => row.to)).size < ENOUGH) return null;
  return agreed(chapters.map((row) => ({ title: row.titles[0]!, page: row.to!, y: topOf(pages[row.to! - 1]!, row.top ?? null), seen: true })), pages);
}

/** A link leads to the top of the page as often as to the title: with nothing above it, the chapter starts with its page. */
const topOf = (page: Page, top: number | null): number | null => (top == null || page.lines.every((line) => line.y <= top) ? null : top);

/**
 * From the printed contents page. A title is looked for at the top of the pages, or anywhere on the page its number leads
 * to. The numbers are the printed ones, so how far they are from the PDF's own is learned from the titles that were found.
 */
export function chaptersFromContentsPage(pages: Page[], stats: Stats, labels: Record<string, string> | undefined): Start[] | null {
  const rows: Row[] = [];
  let last = 0;
  for (const page of pages.slice(0, frontPages(pages.length))) {
    if (last && page.num > last + 1) break;
    const top = page.lines.slice(0, 3).map((line) => line.text.trim());
    if (top.some((text) => OTHER_LIST.test(text))) continue;
    const headed = top.findIndex((text) => CONTENTS.test(text) || CONTENTS.test(asWritten(text)));
    const found = rowsOf(page, headed);
    const numbered = found.filter((row) => row.printed);
    if (headed < 0 && (numbered.length < (last ? 1 : ENOUGH) || numbered.length < page.lines.length / 2)) continue;
    rows.push(...(numbered.length >= found.length / 2 ? numbered : found));
    last = page.num;
  }
  const listed = topRows(rows, stats.bodySize, pages.length).filter((row) => !/^(?:fig(?:ure)?|table|plate)\b/i.test(row.titles[0]!));
  if (listed.length < ENOUGH) return null;

  const heads = new Map<string, { page: number; y: number | null }[]>();
  for (const page of pages.slice(last)) {
    for (let from = 0; from < Math.min(page.lines.length, 5); from++) {
      // "CHAPTER 3" over the title belongs to it.
      const y = page.lines.slice(0, from).every((line) => LABEL.test(line.text.trim())) ? null : page.lines[from]!.y + page.lines[from]!.size;
      let text = "";
      for (const line of page.lines.slice(from, from + 4)) {
        text += keyOf(line.text);
        heads.set(text, [...(heads.get(text) ?? []), { page: page.num, y }]);
      }
    }
  }
  const labelled = new Map(Object.entries(labels ?? {}).map(([page, label]) => [label.toLowerCase(), Number(page)]));
  const named = listed.map((row) => {
    const titles = row.titles.flatMap((title) => [title, title.replace(NUMBERED, "")]);
    const title = titles.find((text) => heads.has(keyOf(text)));
    return { row, title: title === undefined ? row.titles.at(-1)! : row.titles.find((full) => full === title || full.replace(NUMBERED, "") === title)!, places: title === undefined ? [] : heads.get(keyOf(title))! };
  });
  const votes = new Map<number, number>();
  for (const { row, places } of named) if (/^\d+$/.test(row.printed ?? "")) for (const place of places) votes.set(place.page - Number(row.printed), (votes.get(place.page - Number(row.printed)) ?? 0) + 1);
  const [ahead, agreeing] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  let from = last;
  return agreed(named.flatMap(({ row, title, places }) => {
    const said = labelled.get(row.printed ?? "") ?? (agreeing >= ENOUGH && /^\d+$/.test(row.printed ?? "") ? Number(row.printed) + ahead : null);
    // Without a number the first page after the chapter before it that opens with the title is the one.
    const place = said === null ? (row.printed ? undefined : places.find((other) => other.page > from)) : places.find((other) => other.page === said);
    if (!place && (said === null || said <= last || said > pages.length)) return [];
    const start = { title, page: place?.page ?? said!, y: place?.y ?? null, seen: Boolean(place) };
    from = Math.max(from, start.page);
    return [start];
  }), pages);
}

const inCapitals = (text: string): boolean => /\p{Lu}.*\p{Lu}.*\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);

/** From short lines set apart at the top of a page: centred, in capitals or in bold, after a page that was left unfinished. */
export function chaptersFromPageTops(pages: Page[], stats: Stats): Start[] | null {
  const bottoms = pages.flatMap((page) => (page.lines.length ? [page.lines.at(-1)!.y] : []));
  const bottom = median(bottoms);
  const styles = new Map<string, Start[]>();
  for (const [at, page] of pages.entries()) {
    const before = pages[at - 1]?.lines;
    if (before?.length && before.at(-1)!.y < bottom + 2.5 * stats.leading) continue;
    const middle = (page.view[0]! + page.view[2]!) / 2;
    const styleOf = (line: Line): string | null => {
      if (line.tableId || line.size < 0.95 * stats.bodySize || line.text.length > 60 || /[.,;:]$/.test(line.text.trim()) || !/\p{L}/u.test(line.text)) return null;
      const centred = Math.abs((line.x + line.x2) / 2 - middle) < 1.5 * line.size && line.x2 - line.x < 0.6 * (page.view[2]! - page.view[0]!);
      const bold = Boolean(line.parts?.length) && line.parts!.every((part) => part.style?.bold);
      return centred || bold || inCapitals(line.text) ? [centred && "centred", bold && "bold", inCapitals(line.text) && "capitals"].filter(Boolean).join(" ") : null;
    };
    const first = page.lines[0];
    const style = first && styleOf(first);
    if (!style) continue;
    let end = 1;
    while (end < 3 && page.lines[end] && styleOf(page.lines[end]!) === style && page.lines[end - 1]!.y - page.lines[end]!.y < 2 * first.size) end++;
    const next = page.lines[end];
    // The text has to begin under it, further down than a next line would be.
    if (!next || page.lines[end - 1]!.y - next.y < 1.4 * stats.leading || styleOf(next) === style) continue;
    styles.set(style, [...(styles.get(style) ?? []), { title: page.lines.slice(0, end).map((line) => line.text.trim()).join(" "), page: page.num, y: null }]);
  }
  for (const starts of [...styles.values()].sort((a, b) => b.length - a.length)) {
    const apart = median(starts.slice(1).map((start, i) => start.page - starts[i]!.page));
    if (starts.length >= ENOUGH && apart >= 3 && new Set(starts.map((start) => keyOf(start.title))).size === starts.length) return starts;
  }
  return null;
}

const HEADED = new RegExp(`^([\\p{L}\\p{M}]+)\\.?\\s*(\\d+|${ROMAN}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?![\\p{L}\\p{M}\\p{N}])`, "iu");

/** "Chapter 3" as its word and its number. */
function labelOf(title: string): { word: string; number: string } | null {
  const [, word, number] = HEADED.exec(plainDigits(title.trim())) ?? [];
  return word && number ? { word: word.toLowerCase(), number: number.toLowerCase() } : labelIn(title);
}

/** Two headings on different pages that start with the same word and a different number: certain without a third. */
export function numberedAlike(heads: { title: string; page: number }[]): boolean {
  const named = heads.flatMap(({ title, page }) => {
    const label = labelOf(title);
    return label && !/^(?:fig|figure|table|plate|map|chart|page|exhibit|চিত্র|ছবি|সারণি|সারণী|ছক|পৃষ্ঠা)$/i.test(label.word) ? [{ ...label, page }] : [];
  });
  return named.some((one) => named.some((other) => other.word === one.word && other.number !== one.number && other.page !== one.page));
}
