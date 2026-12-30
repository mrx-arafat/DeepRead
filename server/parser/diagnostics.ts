import type { PDFPageProxy } from "pdfjs-dist";
import type { BlockDiagnostic, BookDiagnostics, PageDiagnostic } from "../../shared/diagnostics.ts";
import { endsInClause, endsLikeProse, startsLowerCase } from "./runningHeads.ts";

type Rect = [number, number, number, number];
export type OcrCounts = { rejectedWords: number; acceptedWords: number; confidenceSum: number };
export type OcrStats = OcrCounts & { pageAttempted: boolean; failed: boolean };
export type Evidence = { page: number; rect: Rect; chars: number; words: number; sum: number; min: number };
type Word = { s: string; x: number; y: number; w: number; size: number; ascent?: number; descent?: number; confidence?: number };

/** Letters and digits survive the parser's spacing and line-end hyphen repairs. */
export const alnum = (text: string) => (text.match(/[\p{L}\p{N}]/gu) ?? []).length;

export function pageFragment(page: number): Evidence {
  return { page, rect: [Infinity, Infinity, -Infinity, -Infinity], chars: 0, words: 0, sum: 0, min: Infinity };
}

function includeRect(target: Rect, [x0, y0, x1, y1]: Rect) {
  target[0] = Math.min(target[0], x0);
  target[1] = Math.min(target[1], y0);
  target[2] = Math.max(target[2], x1);
  target[3] = Math.max(target[3], y1);
}

// Native glyph heights use the font's ascent and descent. OCR supplies measured word rectangles.
export function includeWord(fragment: Evidence, word: Word) {
  includeRect(fragment.rect, [word.x, word.y + word.size * (word.descent ?? 0), word.x + word.w, word.y + word.size * (word.ascent ?? 1)]);
  fragment.chars += alnum(word.s);
  if (word.confidence === undefined) return;
  fragment.words++;
  fragment.sum += word.confidence;
  fragment.min = Math.min(fragment.min, word.confidence);
}

type Line = { evidence: Evidence; carriedFrom?: Evidence; orphan?: boolean };
type SourceBlock = { page: number; lines?: Line[]; noteLines?: Line[]; labelEvidence?: Evidence; /** Stands for a page that could not be read. */ unread?: true } & (
  | { kind: "image"; x: number; y: number; width: number; height: number }
  | { kind: "body" | "small" | "large" | "heading" | "table" | "orphan" }
);
/** What was left out at the edge of a page as a page number, a running head or a running foot. */
export type EdgeRemoval = {
  /** The line without its page number: empty for a number alone. */
  words: string;
  /** Letters and digits left out, the page number's among them. */
  chars: number;
  /** At the foot of its page, where notes stand too. */
  foot: boolean;
  /** Set in smaller type than the text, or in capitals. */
  ownType: boolean;
  /** The text reads on past it, here or where the same line stands on other pages. */
  readsPast: boolean;
};
type Page = {
  num: number; rawAlnum: number; droppedAlnum: number; removed: EdgeRemoval[]; failed?: boolean;
  viewport?: ReturnType<PDFPageProxy["getViewport"]>;
  upright?: ReturnType<PDFPageProxy["getViewport"]> | null;
  quality?: { sparse: boolean; garbled: boolean; recovered: boolean; ocrFailed: boolean; ocrStats?: OcrStats };
  items: { s: string }[];
};

function normalizedBox(fragment: Evidence, viewport: Page["viewport"], upright?: Page["upright"]) {
  if (!viewport || !fragment.rect.every(Number.isFinite)) return;
  const [left, bottom, right, top] = fragment.rect;
  const [ax, ay] = upright ? [left, upright.height - bottom] : viewport.convertToViewportPoint(left, bottom);
  const [bx, by] = upright ? [right, upright.height - top] : viewport.convertToViewportPoint(right, top);
  const { width, height } = upright ?? viewport;
  const clip = (n: number) => Math.min(1, Math.max(0, n));
  const x0 = clip(Math.min(ax, bx) / width), x1 = clip(Math.max(ax, bx) / width);
  const y0 = clip(Math.min(ay, by) / height), y1 = clip(Math.max(ay, by) / height);
  if (x0 < x1 && y0 < y1) return { page: fragment.page, x0, y0, x1, y1 };
}

function lowConfidence(words: number, sum: number, min: number) {
  return words > 0 && (min < 60 || sum / words < 75);
}

function blockFragments(block: SourceBlock) {
  if (block.kind === "image") {
    const figure = pageFragment(block.page);
    figure.rect = [block.x, block.y - block.height, block.x + block.width, block.y];
    return [figure];
  }
  if (block.labelEvidence) return [block.labelEvidence];
  const fragments = new Map<number, Evidence>();
  function add(source: Evidence) {
    const fragment = fragments.get(source.page) ?? pageFragment(source.page);
    includeRect(fragment.rect, source.rect);
    fragment.chars += source.chars;
    fragment.words += source.words;
    fragment.sum += source.sum;
    fragment.min = Math.min(fragment.min, source.min);
    fragments.set(source.page, fragment);
  }
  for (const line of block.lines ?? block.noteLines ?? []) {
    if (line.carriedFrom) add(line.carriedFrom);
    add(line.evidence);
  }
  return fragments.values();
}

// Page lists stay short enough for the book's warning panel, including on long scans.
function pageList(numbers: number[]) {
  const ranges: [number, number][] = [];
  for (const page of numbers) {
    const last = ranges.at(-1);
    if (last && last[1] + 1 === page) last[1] = page;
    else ranges.push([page, page]);
  }
  const shown = ranges.slice(0, 12).map(([a, b]) => a === b ? String(a) : `${a}-${b}`);
  if (ranges.length > 12) shown.push("...");
  return `${numbers.length === 1 ? "page" : "pages"} ${shown.join(", ")}`;
}

/** What was rightly left out at the edges. Asked again here, of what is in fact gone, so that a mistake shows as text that is missing. */
function edgeMatter(pages: Page[]): (line: EdgeRemoval) => boolean {
  const titleOf = (words: string) => words.toLowerCase().replace(/[^\p{L}]/gu, "");
  const times = new Map<string, number>();
  // As a title, numbers aside, and word for word: a title has letters only, so the two never meet.
  for (const { words } of pages.flatMap((page) => page.removed)) for (const key of [titleOf(words), `= ${words}`]) times.set(key, (times.get(key) ?? 0) + 1);
  return ({ words, foot, ownType, readsPast }) => {
    if (!words) return true;
    if (!(ownType || readsPast) || words.split(/\s+/).length > 14) return false;
    const repeats = times.get(titleOf(words))! >= 3;
    if (endsLikeProse(words)) {
      const stamp = ownType && times.get(`= ${words}`)! >= 8 && !/^[\d*†‡§]/.test(words);
      return !endsInClause(words) && (stamp || (repeats && readsPast && !foot));
    }
    return repeats || ownType || !startsLowerCase(words);
  };
}

export function collectDiagnostics(pages: Page[], emitted: Map<string, SourceBlock>, warnings: string[]): BookDiagnostics {
  const counts = pages.map(() => ({ kept: 0, recognized: false, lowConfidence: false, orphan: false }));
  const blocks: Record<string, BlockDiagnostic> = {};
  for (const [id, block] of emitted) {
    if (block.unread) {
      blocks[id] = { boxes: [], flags: [] };
      continue;
    }
    const boxes: BlockDiagnostic["boxes"] = [];
    const flags: string[] = [];
    let words = 0, sum = 0, min = Infinity;
    for (const fragment of blockFragments(block)) {
      const page = pages[fragment.page - 1]!;
      const count = counts[fragment.page - 1]!;
      // Cropped figure labels retain PDF coordinates. Reflowed lines and figures use the upright page.
      const box = normalizedBox(fragment, page.viewport, block.labelEvidence ? undefined : page.upright);
      if (box) boxes.push(box);
      // Figure labels add readable words outside the PDF text layer.
      if (!block.labelEvidence) count.kept += fragment.chars;
      if (fragment.words) count.recognized = true;
      if (lowConfidence(fragment.words, fragment.sum, fragment.min)) count.lowConfidence = true;
      words += fragment.words;
      sum += fragment.sum;
      min = Math.min(min, fragment.min);
    }
    if (words) flags.push("ocr");
    if (lowConfidence(words, sum, min)) flags.push("low-confidence");
    if (block.kind === "orphan" || block.lines?.some((line) => line.orphan) || !boxes.length) {
      flags.push("orphan-text");
      counts[block.page - 1]!.orphan = true;
    }
    blocks[id] = { boxes, flags, ...(words ? { minConfidence: min } : {}) };
  }

  const isEdgeMatter = edgeMatter(pages);
  let expectedTotal = 0, keptTotal = 0, rejectedWords = 0;
  const rejectedPages: number[] = [];
  const diagnostics = pages.map((page, index): PageDiagnostic => {
    const { kept, recognized, lowConfidence, orphan } = counts[index]!;
    const { quality } = page;
    const ocrStats = quality?.ocrStats;
    const native = !quality?.recovered && page.items.some((it) => it.s.trim());
    let source: PageDiagnostic["source"] = native ? "native" : "blank";
    if (recognized || quality?.recovered) source = native ? "mixed" : "ocr";
    const lostLine = page.removed.some((line) => !isEdgeMatter(line));
    const expected = Math.max(0, page.rawAlnum - page.droppedAlnum - page.removed.filter(isEdgeMatter).reduce((sum, line) => sum + line.chars, 0));
    const coverage = expected ? Math.min(1, kept / expected) : undefined;
    expectedTotal += expected;
    keptTotal += Math.min(expected, kept);
    const flags: string[] = [];
    if (source === "ocr" || source === "mixed") flags.push("ocr");
    if (quality?.garbled) flags.push("garbled-native");
    if (quality?.sparse) flags.push("sparse");
    if (page.failed) flags.push("page-failed");
    if (quality?.ocrFailed || ocrStats?.failed || (ocrStats?.pageAttempted && !quality?.recovered)) flags.push("ocr-failed");
    if (lowConfidence) flags.push("low-confidence");
    // A whole line of the text is never too little to mention.
    if (lostLine || (coverage !== undefined && coverage < 0.97)) flags.push("low-coverage");
    if (orphan || expected > kept) flags.push("orphan-text");
    if (ocrStats?.rejectedWords) {
      rejectedPages.push(page.num);
      rejectedWords += ocrStats.rejectedWords;
    }
    const diagnostic: PageDiagnostic = { page: page.num, source, flags };
    if (coverage !== undefined) diagnostic.coverage = coverage;
    if (ocrStats?.acceptedWords) diagnostic.ocrMeanConfidence = ocrStats.confidenceSum / ocrStats.acceptedWords;
    return diagnostic;
  });
  for (const block of Object.values(blocks)) {
    for (const flag of ["garbled-native", "low-coverage"]) {
      if (block.boxes.some((box) => diagnostics[box.page - 1]!.flags.includes(flag))) block.flags.push(flag);
    }
  }
  const flagged = (flag: string) => diagnostics.filter((p) => p.flags.includes(flag)).map((p) => p.page);
  const low = flagged("low-confidence");
  if (low.length) warnings.push(`Text on ${pageList(low)} was recognized from images with low confidence. Check the wording in Original pages.`);
  const unread = flagged("page-failed");
  if (unread.length) warnings.push(`Text on ${pageList(unread)} could not be read. Check Original pages.`);
  const failed = flagged("ocr-failed").filter((page) => !unread.includes(page));
  if (failed.length) warnings.push(`Some image text on ${pageList(failed)} could not be recognized. Check Original pages.`);
  const lossy = flagged("low-coverage");
  if (lossy.length) {
    const overall = keptTotal / expectedTotal;
    const percentage = overall < 0.97 ? ` (${(100 * overall).toFixed(1)}% kept across the book)` : "";
    warnings.push(`Text coverage check found missing text on ${pageList(lossy)}${percentage}. Check Original pages.`);
  }
  if (rejectedWords) warnings.push(`Local OCR left out ${rejectedWords} ${rejectedWords === 1 ? "word" : "words"} on ${pageList(rejectedPages)}. Check Original pages.`);
  return { version: 1, pages: diagnostics, blocks };
}
