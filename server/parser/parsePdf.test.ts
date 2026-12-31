import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { createCanvas } from "@napi-rs/canvas";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PDFPageProxy } from "pdfjs-dist";
import type { ParsedBook } from "../../shared/types.ts";
import { collectDiagnostics, pageFragment } from "./diagnostics.ts";
import { parsePdf } from "./parsePdf.mjs";
import { putSignsInOrder } from "./scripts.ts";
import type { ParseOptions } from "./parsePdf.mjs";
import * as visuals from "./pdfVisuals.mjs";

// The public-domain test book the reader-journey tests read: a Project Gutenberg PDF made from HTML.
const fixture = fileURLToPath(new URL("../../e2e/fixtures/problems-of-philosophy.pdf", import.meta.url));

describe("parsePdf on The Problems of Philosophy", () => {
  let book: ParsedBook;
  beforeAll(async () => {
    book = await parsePdf(fixture);
  }, 60_000);

  it("preserves the exact chapter and block text from the born-digital fixture", () => {
    // Captured from the parser before word repairs. Since then "all-" + "embracing", cut at a line end, keeps its printed hyphen. JSON also records empty blocks and boundaries.
    const text = JSON.stringify(book.chapters.map((c) => c.blocks.map((b) => b.text)));
    expect(createHash("sha256").update(text).digest("hex"))
      .toBe("25edcca17d69ffcaf056d71439ed54675507f1f19c5c9bc2a6a3009c7336c718");
  });

  it("preserves every Gutenberg block and its chapter placement", () => {
    // The block arrays from the parser before the layout repairs (0f70564).
    const blocks = book.chapters.map((chapter) => chapter.blocks);
    expect(blocks.flat()).toHaveLength(376);
    expect(createHash("sha256").update(JSON.stringify(blocks)).digest("hex"))
      .toBe("0567a9d7c6888b66af3d2acb7352cf31839b75930ccbb91fd0edf61daeaf0b0c");
  });

  it("should give every line of the contents page its own entry, without the stray dot of an empty number column", () => {
    const front = book.chapters[0]!;
    const blocks = front.blocks.map((block) => block.text);
    const rows = blocks.slice(blocks.indexOf("Contents") + 1);
    // As printed on pages 1 and 2 of the PDF, the number column and the title joined by a space.
    expect(rows).toEqual([
      "PREFACE",
      "CHAPTER I. APPEARANCE AND REALITY",
      "CHAPTER II. THE EXISTENCE OF MATTER",
      "CHAPTER III. THE NATURE OF MATTER",
      "CHAPTER IV. IDEALISM",
      "CHAPTER V. KNOWLEDGE BY ACQUAINTANCE AND KNOWLEDGE BY DESCRIPTION",
      "CHAPTER VI. ON INDUCTION",
      "CHAPTER VII. ON OUR KNOWLEDGE OF GENERAL PRINCIPLES",
      "CHAPTER VIII. HOW A PRIORI KNOWLEDGE IS POSSIBLE",
      "CHAPTER IX. THE WORLD OF UNIVERSALS",
      "CHAPTER X. ON OUR KNOWLEDGE OF UNIVERSALS",
      "CHAPTER XI. ON INTUITIVE KNOWLEDGE",
      "CHAPTER XII. TRUTH AND FALSEHOOD",
      "CHAPTER XIII. KNOWLEDGE, ERROR, AND PROBABLE OPINION",
      "CHAPTER XIV. THE LIMITS OF PHILOSOPHICAL KNOWLEDGE",
      "CHAPTER XV. THE VALUE OF PHILOSOPHY",
      "BIBLIOGRAPHICAL NOTE",
    ]);
    expect(front.blocks.slice(-rows.length).every((block) => block.type === "paragraph")).toBe(true);
  });
});

/** The Bangla letters a page can be drawn with: each has a code of the font, and the font's own map says which letter it is. */
const BANGLA = [...new Set("অআইউএওকখগঘচছজঝটঠডঢণতথদধনপফবভমযরলশষসহ\u09bcংঁািীুূৃেৈোৌ্।০১২৩৪৫৬৭৮৯.,")];
const bangla = (text: string): string => [...text.normalize("NFC")].map((letter) => (letter === " " ? letter : String.fromCharCode(33 + BANGLA.indexOf(letter)))).join("");
const letterMap = (map: [number, number][]): string => map.map((codes) => `<${codes[0].toString(16).padStart(2, "0")}> <${codes[1].toString(16).padStart(4, "0")}>`).join("\n");

// Small real PDFs exercise pdf.js item geometry as well as the layout heuristics.
function layoutPdf(content: string, garbled: boolean | "bangla" = false, extraPages: string[] = [], pageOptions = ""): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ${pageOptions} /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R /F4 8 0 R /F5 9 0 R >> >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding ${garbled ? "/ToUnicode 10 0 R" : ""} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold ${garbled === "bangla" ? "/Encoding /WinAnsiEncoding /ToUnicode 10 0 R" : ""} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>",
  ];
  if (garbled) {
    const map = garbled === "bangla" ? [[32, 32], ...BANGLA.map((letter, i) => [33 + i, letter.codePointAt(0)!])] as [number, number][] : Array.from({ length: 95 }, (_, i): [number, number] => [32 + i, 0xe000 + i]);
    const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Broken def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange ${map.length} beginbfchar\n${letterMap(map)}\nendbfchar endcmap CMapName currentdict /CMap defineresource pop end end`;
    objects.push(`<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`);
  }
  const kids = ["3 0 R"];
  for (const stream of extraPages) {
    const page = objects.length + 1;
    kids.push(`${page} 0 R`);
    objects.push(objects[2]!.replace("/Contents 4 0 R", `/Contents ${page + 1} 0 R`),
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
  return pdfObjects(objects);
}

function pdfObjects(objects: string[]): Buffer {
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, at) => {
    offsets.push(pdf.length);
    pdf += `${at + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

function draw(text: string, x: number, y: number, font = "F1", size = 12): string {
  const escaped = text.replace(/([\\()])/g, "\\$1");
  return `BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${escaped}) Tj ET`;
}

describe("printed page labels", () => {
  let dir: string;
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "deepread-folios-")); });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

  async function parseFolios(footers: string[], headers: string[] = []) {
    const pages = footers.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      `<< /Type /Pages /Kids [${pages}] /Count ${footers.length} /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> >>`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];
    for (const [i, footer] of footers.entries()) {
      const content = [
        draw("The path along the river led us to the ruins of a small village.", 60, 540),
        headers[i] ? draw(headers[i]!, 60, 756, "F1", 9) : "",
        footer ? draw(footer, 60, 36, "F1", 9) : "",
      ].join("\n");
      objects.push(`<< /Type /Page /Parent 2 0 R /Contents ${objects.length + 2} 0 R >>`,
        `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    }
    const path = join(dir, "folios.pdf");
    await writeFile(path, pdfObjects(objects));
    return parsePdf(path, { images: false, ocr: false });
  }

  it("keeps Roman front matter and the Arabic restart, filling only between observations", async () => {
    const book = await parseFolios(["", "ix", "", "xi", "xii", "Page 1 of 21", "Page 2 of 21", "3/21", ""]);
    expect(book.pageLabels).toEqual({ 2: "ix", 3: "x", 4: "xi", 5: "xii", 6: "1", 7: "2", 8: "3" });
    expect(book.chapters.flatMap((c) => c.blocks).map((b) => b.text).join(" ")).not.toMatch(/\b(?:xi|21)\b/);
  });

  it("reads numbers beside running titles and keeps a second Arabic run after a restart", async () => {
    const book = await parseFolios(["", "Garden 046", "047 Meadows", "", "049 Hills", "Islands 1", "2 Shores", "Woods 3", ""]);
    expect(book.pageLabels).toEqual({ 2: "046", 3: "047", 4: "048", 5: "049", 6: "1", 7: "2", 8: "3" });
  });

  it("requires three distinct pages in the same run even when heads and feet repeat a number", async () => {
    const marks = ["1", "2", "68", "4", "5"];
    expect(await parseFolios(marks, marks)).not.toHaveProperty("pageLabels");
    expect(await parseFolios(marks.map((mark) => `Gardens ${mark}`))).not.toHaveProperty("pageLabels");
  });

  it("preserves uppercase Roman labels and leaves a distant fragment unlabelled", async () => {
    const book = await parseFolios(["VI", "", "VIII", "IX", ...Array<string>(10).fill(""), "XX", "XXI"]);
    expect(book.pageLabels).toEqual({ 1: "VI", 2: "VII", 3: "VIII", 4: "IX" });
  });

  it("keeps a line of prose that happens to start with the printed page number", async () => {
    const prose = "47 small boats crossed the river that morning.";
    const book = await parseFolios(["45", "46", "47", "48"], ["", "", prose]);
    expect(book.pageLabels).toEqual({ 1: "45", 2: "46", 3: "47", 4: "48" });
    expect(book.chapters.flatMap((c) => c.blocks).map((b) => b.text).join(" ")).toContain(prose);
  });

  it("fills alternating missing folios beside a repeating chapter title", async () => {
    const book = await parseFolios(["41", "", "43", "", "45"], Array<string>(5).fill("Chapter 2"));
    expect(book.pageLabels).toEqual({ 1: "41", 2: "42", 3: "43", 4: "44", 5: "45" });
  });

  it("removes a running head that OCR spelled another way on some pages, and keeps a line that only shares its words", async () => {
    const heads = ["14 THE QUIET RIVER", "15 THE QUIET RIVER", "16 THE QUIET RIVER", "l7THEQUIETRIVER", "I l 8 THE QUI ' ETRIVER", "l9 THE QUIET", "The quiet river and its old village"];
    const text = (await parseFolios(heads.map(() => ""), heads)).chapters.flatMap((chapter) => chapter.blocks).map((block) => block.text).join(" ");
    expect(text).not.toMatch(/QUIETRIVER|ETRIVER/);
    expect(text).toContain("l9 THE QUIET");
    expect(text).toContain("The quiet river and its old village");
  });

  it("reads folios framed by the footer's printed separators", async () => {
    const book = await parseFolios(["- 47 -", "| 48 |", "-49-"]);
    expect(book.pageLabels).toEqual({ 1: "47", 2: "48", 3: "49" });
  });
});

describe("lines at the edges of a page", () => {
  const PAGES = 8, LINES = 41;
  const WORDS = "the river kept its slow way past the mill and the people went out to look at the water while the old ferryman told them what winter had done to his boat".split(" ");
  /** Made-up prose, no two lines alike. It runs on from page to page, or each page is complete in itself. */
  const proseOf = (p: number, complete = false) => Array.from({ length: LINES }, (_, l) => {
    const at = complete ? l : p * LINES + l;
    const words = [`${"abcdefgh"[p]}${"abcdefghijklmnopqrstu"[l % 21]}${"xz"[Math.floor(l / 21)]}o`, ...Array.from({ length: 9 }, (_, i) => WORDS[(p * 13 + l * 9 + i) % WORDS.length]!)].join(" ");
    const opened = at % 6 === 0 ? words[0]!.toUpperCase() + words.slice(1) : words;
    return at % 6 === 5 || (complete && l === LINES - 1) ? `${opened}.` : opened;
  });
  const yOf = (l: number) => 720 - l * 16;
  type Sheet = { text: string[]; /** Drawn beside or around the text. */ also?: string[] };
  let dir: string;
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "deepread-edges-")); });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });
  async function read(sheetOf: (p: number) => Sheet) {
    const sheets = Array.from({ length: PAGES }, (_, p) => sheetOf(p));
    const [first, ...rest] = sheets.map(({ text, also = [] }) => [...text.map((line, l) => draw(line, 72, yOf(l))), ...also].join("\n"));
    const path = join(dir, "edges.pdf");
    await writeFile(path, layoutPdf(first!, false, rest));
    const { chapters, diagnostics, pageLabels } = await parsePdf(path, { images: false, ocr: false });
    const text = chapters.flatMap((chapter) => chapter.blocks).map((block) => block.text).join(" ");
    return { text, lost: sheets.flatMap((sheet) => sheet.text).filter((line) => !text.includes(line)), diagnostics, pageLabels };
  }

  it.each<[string, (p: number) => Sheet]>([
    ["the first line, in the outer margin", (p) => ({ text: proseOf(p), also: [draw(String(p + 31), 540, yOf(0))] })],
    ["a low last line, in the left margin", (p) => ({ text: proseOf(p), also: [draw(String(p + 31), 48, yOf(LINES - 1))] })],
    ["a last line that stands high on the page", (p) => ({ text: proseOf(p).slice(0, -6), also: [draw(String(p + 31), 540, yOf(LINES - 7))] })],
    ["a short last line, across a wide gap", (p) => ({ text: [...proseOf(p).slice(0, -1), `and ${"abcdefgh"[p]}o went home`], also: [draw(String(p + 31), 300, yOf(LINES - 1))] })],
  ])("takes away only a page number that stands level with %s", async (_, sheetOf) => {
    const { text, lost, diagnostics, pageLabels } = await read(sheetOf);
    expect(lost).toEqual([]);
    expect(text).not.toMatch(/\d/);
    expect(pageLabels).toEqual(Object.fromEntries(Array.from({ length: PAGES }, (_, p) => [p + 1, String(p + 31)])));
    expect(diagnostics.pages.map((page) => page.coverage)).toEqual(Array(PAGES).fill(1));
    // The paragraphs are as they would be on pages with no number.
    const { text: plain } = await read((p) => ({ text: sheetOf(p).text }));
    expect(text).toBe(plain);
  });

  it.each<[string, (p: number) => Sheet]>([
    ["a numbered saying opens each page", (p) => ({ text: proseOf(p).map((line, l) => (l ? line : `${p + 1} ${line}`)) })],
    ["a title that counts on stands alone at the top", (p) => ({ text: proseOf(p, true), also: [draw(`Day ${p + 1}`, 72, 752)] })],
    // Between the third page and the fourth a sentence runs on, as one may anywhere.
    ["a refrain opens some of the pages", (p) => ({ text: proseOf(p, true).map((line, l) => (p === 2 && l === LINES - 1 ? line.slice(0, -1) : p === 3 && l === 0 ? line.toLowerCase() : line)), also: p % 2 ? [draw("And still the river kept its way", 72, 752)] : [] })],
    ["a short note stands at the foot", (p) => ({ text: proseOf(p).slice(0, -2), also: [draw(`1. Ibid., p. ${p * 7 + 3}.`, 72, 70, "F1", 9)] })],
  ])("keeps every line when %s", async (_, sheetOf) => {
    const { text, lost, diagnostics } = await read(sheetOf);
    expect(lost).toEqual([]);
    for (let p = 0; p < PAGES; p++) for (const [, line] of sheetOf(p).also?.map((op) => /Tm \((.*)\) Tj/.exec(op)!) ?? []) expect(text).toContain(line);
    expect(diagnostics.pages.flatMap((page) => page.flags)).toEqual([]);
  });

  it.each<[string, (p: number) => string]>([
    ["beside its number", (p) => draw(`Winter Tales ${p + 31}`, 250, 752)],
    ["close above the text", () => draw("Winter Tales", 250, yOf(-1))],
    ["changing with each chapter", (p) => draw(`${["xi", "xii", "xiii", "xiv", "1", "2", "3", "4"][p]} Winter ${["Boats", "Mills", "Roads", "Fairs"][p >> 1]}`, 250, 752, "F1", 9)],
    ["that is the publisher's stamp at each foot", () => draw("Winter Press. All rights reserved.", 72, 50, "F1", 8)],
  ])("still takes away a running head %s", async (_, head) => {
    const { text, lost, diagnostics } = await read((p) => ({ text: proseOf(p), also: [head(p)] }));
    expect(lost).toEqual([]);
    expect(text).not.toContain("Winter");
    expect(diagnostics.pages.flatMap((page) => page.flags)).toEqual([]);
  });

  it("flags a page whose text was taken for a running head, however little of the page it is", () => {
    const page = (words: string, readsPast: boolean) => ({
      num: 1, rawAlnum: 5000, droppedAlnum: 0, items: [{ s: words }], removed: [{ words, chars: 30, foot: false, ownType: false, readsPast }],
    });
    const flagsOf = (words: string, readsPast: boolean) => {
      const kept = { ...pageFragment(1), chars: 4970 };
      return collectDiagnostics([page(words, readsPast)], new Map([["c1-b1", { kind: "body", page: 1, lines: [{ evidence: kept }] }]]), []).pages[0]!.flags;
    };
    expect(flagsOf("Winter Tales", true)).not.toContain("low-coverage");
    expect(flagsOf("Winter Tales", false)).toContain("low-coverage");
    expect(flagsOf("and the people went out to look", true)).toContain("low-coverage");
    expect(flagsOf("He told them what winter had done.", true)).toContain("low-coverage");
  });
});

describe("parsePdf layout fidelity", () => {
  let dir: string;
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "deepread-layout-")); });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });
  const parse = async (name: string, content: string | string[], options: ParseOptions = {}, morePages: string[] = []) => {
    const pages = [content, ...morePages].flat();
    const path = join(dir, `${name}.pdf`);
    await writeFile(path, layoutPdf(pages[0]!, false, pages.slice(1)));
    const book = await parsePdf(path, options);
    return { book, blocks: book.chapters.flatMap((c) => c.blocks) };
  };

  it("records separate physical page boxes for one paragraph without changing its text or id", async () => {
    const first = "This paragraph starts at the bottom of the first printed page";
    const next = "and continues at the top of the next printed page.";
    const path = join(dir, "spanning.pdf");
    await writeFile(path, layoutPdf(draw(first, 60, 50), false, [draw(next, 72, 730), ""]));
    const { chapters, diagnostics } = await parsePdf(path);
    expect(chapters.flatMap((chapter) => chapter.blocks)).toMatchObject([
      { id: "c1-b1", text: `${first} ${next}`, page: 1 },
    ]);
    expect(diagnostics?.pages).toMatchObject([
      { page: 1, source: "native", coverage: 1, flags: [] },
      { page: 2, source: "native", coverage: 1, flags: [] },
      { page: 3, source: "blank" },
    ]);
    const [a, b] = diagnostics.blocks["c1-b1"]!.boxes;
    expect([a?.page, b?.page]).toEqual([1, 2]);
    expect(a?.x0).toBeCloseTo(60 / 612);
    expect(b?.x0).toBeCloseTo(72 / 612);
    expect(a!.y0).toBeGreaterThan(0.90);
    expect(b!.y1).toBeLessThan(0.10);
    for (const box of [a!, b!]) {
      expect(box.x0).toBeGreaterThanOrEqual(0);
      expect(box.x1).toBeLessThanOrEqual(1);
      expect(box.y0).toBeGreaterThanOrEqual(0);
      expect(box.y1).toBeLessThanOrEqual(1);
      expect(box.x1).toBeGreaterThan(box.x0);
      expect(box.y1).toBeGreaterThan(box.y0);
    }
  });

  it("maps cropped and rotated pages into the same top-left coordinates as Original pages", async () => {
    const content = draw("These words extend beyond the edge of the crop and still belong to this page.", 38, 300);
    const path = join(dir, "crop-rotation.pdf");
    const bytes = layoutPdf(content, false, [], "/CropBox [40 100 400 500] /Rotate 90");
    await writeFile(path, bytes);
    const { diagnostics } = await parsePdf(path, { images: false, ocr: false });
    const box = diagnostics.blocks["c1-b1"]!.boxes[0]!;
    expect(box.x0).toBeGreaterThan(0.45);
    expect(box.x1).toBeLessThan(0.55);
    expect(box.y0).toBe(0);
    expect(box.y1).toBe(1);
  });

  it("keeps both lines of a deferred note in its source box", async () => {
    const { book, blocks } = await parse("deferred-note", [
      draw("Here is enough native body text to establish the size of the main type.", 60, 700),
      draw("More body text belongs to the same page and stays in the main paragraph.", 60, 684),
      draw("1 A note in small print continues", 60, 100, "F1", 8),
      draw("on a second line.", 60, 90, "F1", 8),
    ].join("\n"));
    const note = blocks.find((b) => b.text === "1 A note in small print continues on a second line.")!;
    const box = book.diagnostics.blocks[note.id]!.boxes[0]!;
    expect(box.y0).toBeLessThan((792 - 100) / 792);
    expect(box.y1).toBeGreaterThanOrEqual((792 - 90) / 792);
    expect(book.diagnostics.pages[0]?.coverage).toBe(1);
  });

  it("detects missing source text even when the book keeps over 97 percent of its letters", async () => {
    const lines = Array.from({ length: 50 }, (_, i) => draw("This clearly printed line keeps enough letters in the rest of the book.", 50, 770 - i * 14));
    const visible = "The paragraph that remains is here.";
    const skipped = "Sideways words that the reflow parser skips.";
    const sideways = draw(skipped, 400, 200).replace("1 0 0 1", "0 1 -1 0");
    const path = join(dir, "coverage.pdf");
    await writeFile(path, layoutPdf(lines.join("\n"), false, [[draw(visible, 60, 700), sideways].join("\n")]));
    const { diagnostics, warnings } = await parsePdf(path, { ocr: false, images: false });
    const count = (s: string) => s.replace(/[^a-z]/gi, "").length;
    expect(diagnostics?.pages[1]?.coverage).toBeCloseTo(count(visible) / count(visible + skipped));
    expect(diagnostics.pages[1]?.flags).toEqual(expect.arrayContaining(["orphan-text", "low-coverage"]));
    expect(warnings.join(" ")).toMatch(/page 2.*Original pages/i);
  });

  it("counts discarded OCR words and flags weak text on a raster page", async () => {
    const words = ["The", "recognized", "paragraph", "contains", "enough", "words", "to", "read"];
    const confidences = [94, 95, 49, 91, 97, 94, 98, 96];
    const tsv = ["header", ...[...words, "noise"].map((word, i) =>
      ["5", 1, 1, 1, 1, i + 1, 30 + i * 110, 180, 100, 20, confidences[i] ?? 12, word].join("\t"))].join("\n");
    const ocr = vi.spyOn(visuals, "ocrRunnerForOneParse").mockReturnValue(async () => tsv);
    try {
      const path = join(dir, "weak-scan.pdf");
      await writeFile(path, scannedPdf());
      const { chapters, diagnostics, warnings } = await parsePdf(path);
      const blocks = chapters.flatMap((c) => c.blocks);
      expect(blocks[0]?.text).toBe(words.join(" "));
      expect(diagnostics?.pages[0]).toMatchObject({
        source: "ocr", coverage: 1, flags: expect.arrayContaining(["ocr", "sparse", "low-confidence"]),
        ocrMeanConfidence: confidences.reduce((sum, n) => sum + n) / words.length,
      });
      expect(diagnostics.blocks[blocks[0]!.id]).toMatchObject({
        minConfidence: 49, flags: expect.arrayContaining(["ocr", "low-confidence"]), boxes: [{ page: 1 }],
      });
      expect(diagnostics.blocks[blocks[1]!.id]?.boxes).toEqual([{ page: 1, x0: 0, y0: 0, x1: 1, y1: 1 }]);
      expect(warnings.join(" ")).toMatch(/page 1.*low confidence.*Original pages/i);
      expect(warnings.join(" ")).toMatch(/1 word\b/i);
    } finally {
      ocr.mockRestore();
    }
  });

  it("attributes recognized figure labels to the figure on a mixed page", async () => {
    const tsv = "header\n5\t1\t1\t1\t1\t1\t100\t50\t90\t20\t74\tLegend";
    const ocr = vi.spyOn(visuals, "ocrRunnerForOneParse").mockReturnValue(async () => tsv);
    try {
      const path = join(dir, "labeled-figure.pdf");
      await writeFile(path, scannedPdf(true));
      const { chapters, diagnostics } = await parsePdf(path);
      const blocks = chapters.flatMap((c) => c.blocks);
      expect(diagnostics?.pages[0]).toMatchObject({ source: "mixed", coverage: 1, ocrMeanConfidence: 74 });
      const label = blocks.find((b) => b.format === "figure-text")!;
      const evidence = diagnostics.blocks[label.id]!;
      expect(evidence.flags).toEqual(expect.arrayContaining(["ocr", "low-confidence"]));
      expect(evidence.minConfidence).toBe(74);
      const box = evidence.boxes[0]!;
      expect(box.x0).toBeCloseTo((30 + 100 / 1.5) / 612);
      expect(box.y0).toBeCloseTo((792 - 705 + 50 / 1.5) / 792);
      expect(diagnostics.blocks[blocks[0]!.id]?.flags).toEqual([]);
    } finally {
      ocr.mockRestore();
    }
  });

  it("retains the page confidence when OCR reads too little text to use", async () => {
    const path = join(dir, "short-ocr.pdf");
    await writeFile(path, layoutPdf(draw("This native page has enough readable words for import to succeed.", 60, 700), false,
      ["0 0 0 rg 100 400 200 100 re f"]));
    const tsv = "header\n5\t1\t1\t1\t1\t1\t30\t100\t80\t20\t64\tPartial";
    const ocr = vi.spyOn(visuals, "ocrRunnerForOneParse").mockReturnValue(async () => tsv);
    try {
      const { diagnostics } = await parsePdf(path);
      expect(diagnostics.pages[1]).toMatchObject({ source: "blank", ocrMeanConfidence: 64, flags: expect.arrayContaining(["ocr-failed"]) });
    } finally {
      ocr.mockRestore();
    }
  });

  it("records an OCR failure without losing the readable native page", async () => {
    const path = join(dir, "failed-ocr.pdf");
    await writeFile(path, layoutPdf(draw("This native page has enough readable words for import to succeed.", 60, 700), false,
      ["0 0 0 rg 100 400 200 100 re f"]));
    const ocr = vi.spyOn(visuals, "ocrRunnerForOneParse").mockReturnValue(async () => { throw new Error("Local OCR failed."); });
    try {
      const { diagnostics, warnings } = await parsePdf(path);
      expect(diagnostics?.pages[1]).toMatchObject({ source: "blank", flags: expect.arrayContaining(["ocr-failed"]) });
      expect(warnings.join(" ")).toMatch(/page 2.*Original pages/i);
    } finally {
      ocr.mockRestore();
    }
  });

  // PDF text rise moves a glyph off its baseline without moving the following word.
  const marked = (prefix: string, marker: string, suffix: string, y: number, rise: number) =>
    `BT /F1 12 Tf 60 ${y} Td (${prefix}) Tj /F1 7 Tf ${rise} Ts (${marker}) Tj /F1 12 Tf 0 Ts (${suffix}) Tj ET`;
  const native = { images: false, ocr: false };

  describe("the chapters of a book without bookmarks", () => {
    const WORDS = "the river ran slowly past the old mill and nobody in the village could say when it had last been turned by water".split(" ");
    /** `count` pages of prose, in paragraphs of seven lines that run on over the pages. `tops`: what stands above the text of a page. */
    const prose = (count: number, tops: Record<number, string> = {}, short: number[] = []) => Array.from({ length: count }, (_, at) => {
      const page = at + 1;
      const lines = Array.from({ length: short.includes(page) ? 9 : 26 }, (_, i) => {
        const line = at * 26 + i;
        const words = `${line % 7 === 0 ? `Then p${page}l${i}` : `p${page}l${i}`} ${WORDS.slice(line % 9, (line % 9) + 11).join(" ")}`;
        return draw(words + (line % 7 === 6 ? "." : ""), line % 7 === 0 ? 90 : 72, 660 - i * 22);
      });
      return [tops[page] ?? "", ...lines].join("\n");
    });
    const titles = (book: ParsedBook) => book.chapters.map((chapter) => [chapter.title, chapter.startPage]);
    const contents = (rows: string[], numbers: (number | "")[]) =>
      [draw("Contents", 72, 720), ...rows.flatMap((row, i) => [draw(row, 72, 680 - i * 24), draw(String(numbers[i]), 500, 680 - i * 24)])].join("\n");

    it("should take two headings with the same word and a number as chapters", async () => {
      const { book } = await parse("two-chapters", prose(8, { 1: draw("Chapter One", 72, 720, "F3", 20), 5: draw("Chapter Two", 72, 720, "F3", 20) }), native);
      expect(titles(book)).toEqual([["Chapter One", 1], ["Chapter Two", 5]]);
    });

    it("should take them from the printed contents page when their titles stand where it says", async () => {
      const names = ["The Mill", "A Visit to the Town", "What the Miller Said"];
      const pages = prose(16, { 4: draw(names[0]!, 72, 720), 8: draw(names[1]!, 72, 720), 13: draw(names[2]!, 72, 720) });
      pages[1] = contents(names.map((name, i) => `${i + 1}. ${name}`), [1, 5, 10]);
      const { book, blocks } = await parse("contents-page", pages, native);
      expect(titles(book)).toEqual([["Front Matter", 1], [`1. ${names[0]}`, 4], [`2. ${names[1]}`, 8], [`3. ${names[2]}`, 13]]);
      expect(blocks.filter((block) => block.type === "heading").map((block) => block.text)).toEqual(names);
    });

    it("should keep the chapters its large headings show when the contents page lists only some", async () => {
      const names = ["The Mill", "The Town", "The Hills", "The Sea"];
      const pages = prose(24, Object.fromEntries(names.map((name, i) => [4 + i * 5, draw(name, 72, 720, "F3", 20)])));
      pages[1] = contents(names.slice(0, 3), [2, 7, 12]);
      const { book } = await parse("contents-page-short", pages, native);
      expect(titles(book)).toEqual([["Front Matter", 1], ["The Mill", 4], ["The Town", 9], ["The Hills", 14], ["The Sea", 19]]);
    });

    it("should follow the links of a contents page that has no page numbers", async () => {
      const names = ["The Mill", "A Visit to the Town", "What the Miller Said"];
      const targets = [3, 8, 12];
      const pages = prose(15);
      pages[0] = contents(names, ["", "", ""]);
      // The PDF's objects: page 1 is 3, and each page after it has two, from 10 on.
      const links = targets.map((page, i) => `<< /Type /Annot /Subtype /Link /Rect [70 ${676 - i * 24} 300 ${692 - i * 24}] /Dest [${10 + (page - 2) * 2} 0 R /XYZ 0 792 0] >>`);
      const path = join(dir, "contents-links.pdf");
      await writeFile(path, layoutPdf(pages[0]!, false, pages.slice(1), `/Annots [${links.join(" ")}]`));
      expect(titles(await parsePdf(path, native))).toEqual([["Front Matter", 1], [names[0], 3], [names[1], 8], [names[2], 12]]);
    });

    it("should take short centred lines that open a new page, and no other short lines", async () => {
      const centred = (text: string, y = 720) => draw(text, 306 - text.length * 3, y);
      const pages = prose(18, { 1: centred("The Mill"), 6: centred("A Visit to the Town"), 9: draw("a line that only runs on", 72, 682), 12: centred("What the Miller Said") }, [5, 11]);
      expect(titles((await parse("page-tops", pages, native)).book)).toEqual([["The Mill", 1], ["A Visit to the Town", 6], ["What the Miller Said", 12]]);
    });

    it("should start the parts it makes itself at a paragraph", async () => {
      const { book } = await parse("no-chapters", prose(24), native);
      expect(book.madeParts).toBe(true);
      expect(titles(book)).toEqual([["Part 1", 1], ["Part 2", 11], ["Part 3", 21]]);
      for (const chapter of book.chapters) expect(chapter.blocks[0]!.text).toMatch(/^Then .*\.$/);
    });

    it("should make parts between two sentences when the book shows no paragraphs", async () => {
      const lines = (page: number) => Array.from({ length: 26 }, (_, i) => draw(`p${page}l${i} ${WORDS.slice(0, 11).join(" ")}${i % 7 === 6 ? "." : ""}`, 72, 660 - i * 22)).join("\n");
      const { book } = await parse("no-paragraphs", Array.from({ length: 30 }, (_, at) => lines(at + 1)), native);
      expect(titles(book)).toEqual([["Part 1", 1], ["Part 2", 11], ["Part 3", 21]]);
      for (const chapter of book.chapters.slice(0, -1)) expect(chapter.blocks.at(-1)!.text).toMatch(/\.$/);
    });
  });

  describe("a page that is not read the first time", () => {
    const pages = ["The first page ends here, before the page that is slow to read.", "The second page is slow, and its words belong between the others.", "The third page follows it, and it is read as quickly as the first."];
    const slowBook = async (name: string, second = draw(pages[1]!, 60, 700), [first, third] = [pages[0]!, pages[2]!]) => {
      const path = join(dir, name);
      await writeFile(path, layoutPdf(draw(first, 60, 700), false, [second, draw(third, 60, 700)]));
      return path;
    };
    /** Page 2 does not give its text for the first `times` times it is asked. */
    const stall = async (path: string, times: number) => {
      const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const task = getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0 });
      const proto = Object.getPrototypeOf(await (await task.promise).getPage(1)) as PDFPageProxy;
      await task.destroy();
      const read = proto.getTextContent;
      let asked = 0;
      return vi.spyOn(proto, "getTextContent").mockImplementation(function (this: PDFPageProxy, ...args) {
        return this.pageNumber === 2 && ++asked <= times ? new Promise(() => {}) : read.apply(this, args);
      });
    };
    const said = (book: ParsedBook) => book.chapters.flatMap((chapter) => chapter.blocks).map((block) => block.text).join(" ");

    it("should read it again after the others and put its words in their place", async () => {
      const path = await slowBook("slow-once.pdf");
      const slow = await stall(path, 1);
      try {
        const book = await parsePdf(path, { ...native, pageTimeoutMs: 100 });
        expect(said(book)).toBe(pages.join(" "));
        expect(book.diagnostics?.pages.map((page) => page.flags.includes("page-failed"))).toEqual([false, false, false]);
        expect(book.warnings.join(" ")).not.toMatch(/could not be read/i);
      } finally {
        slow.mockRestore();
      }
    });

    it("should keep the place of a page that cannot be read the second time either, and name it", async () => {
      // Read as one, these two would be a sentence the author never wrote.
      const around: [string, string] = ["The first page ends in the middle of a sentence that goes on to", "say something else on the third page, which starts with a small letter."];
      const path = await slowBook("slow-twice.pdf", undefined, around);
      const slow = await stall(path, 2);
      try {
        const book = await parsePdf(path, { ...native, pageTimeoutMs: 100, retryTimeoutMs: 200 });
        const blocks = book.chapters.flatMap((chapter) => chapter.blocks);
        expect(blocks.map(({ type, text, page, unread }) => ({ type, text, page, unread }))).toEqual([
          { type: "paragraph", text: around[0], page: 1, unread: undefined },
          { type: "image", text: "", page: 2, unread: true },
          { type: "paragraph", text: around[1], page: 3, unread: undefined },
        ]);
        expect(book.diagnostics?.pages[1]?.flags).toEqual(["page-failed"]);
        expect(book.warnings).toContain("Text on page 2 could not be read. Check Original pages.");
      } finally {
        slow.mockRestore();
      }
    });

    it("should draw a scanned page again when its picture was not ready in time", async () => {
      const path = await slowBook("slow-scan.pdf", "0 0 0 rg 100 400 200 100 re f");
      const drawPage = visuals.drawPageVisuals;
      let asked = 0;
      const drawing = vi.spyOn(visuals, "drawPageVisuals").mockImplementation((page, options) => (options?.pageNumber === 2 && ++asked === 1 ? new Promise(() => {}) : drawPage(page, options)));
      try {
        const book = await parsePdf(path, { ocr: false, pageTimeoutMs: 2_000 });
        expect(book.chapters.flatMap((chapter) => chapter.blocks).filter((block) => block.type === "image").map((block) => block.page)).toEqual([2]);
        expect(book.warnings.join(" ")).not.toMatch(/could not be read/i);
      } finally {
        drawing.mockRestore();
      }
    });
  });
  it("links two raised footnote markers after dehyphenation and keeps close notes separate", async () => {
    const { blocks } = await parse("raised-notes", [
      draw("Readers of chapter 12 noticed an extraor-", 60, 716),
      marked("dinary claim", "12", " and followed the evidence", 700, 3),
      marked("through a second source", "123", " before drawing a conclusion.", 684, 6),
      draw("12 First source with details", 60, 100, "F1", 8),
      draw("continued on this second line.", 70, 90, "F1", 8),
      draw("123 Second source.", 60, 80, "F1", 8),
    ].join("\n"), native);
    const body = blocks[0]!;
    expect(body.text).toBe("Readers of chapter 12 noticed an extraordinary claim12 and followed the evidence through a second source123 before drawing a conclusion.");
    const notes = blocks.filter((b) => b.format === "footnote");
    expect(notes.map((b) => b.text)).toEqual(["12 First source with details continued on this second line.", "123 Second source."]);
    const first = body.text.indexOf("12 and");
    const second = body.text.indexOf("123 before");
    expect(body.noteRefs).toEqual([{ start: first, end: first + 2, target: notes[0]!.id }, { start: second, end: second + 3, target: notes[1]!.id }]);
  });

  it.each([["*", "*", "*"], ["\x86", "\x86", "†"], ["2", "²", "2"]])("matches a raised %s to its printed footnote label", async (glyph, label, visible) => {
    const { blocks } = await parse("symbols", [
      marked("These words cite a source", glyph, " without interrupting the passage.", 700, 6),
      draw(`${label} Source of the quotation.`, 60, 80, "F1", 8),
    ].join("\n"), native);
    const body = blocks[0]!;
    const start = body.text.indexOf(visible);
    expect(body.noteRefs).toEqual([{ start, end: start + visible.length, target: blocks[1]!.id }]);
    expect(blocks[1]!.format).toBe("footnote");
  });

  it("links a superscript glyph embedded in ordinary text without treating a baseline number as a marker", async () => {
    const { blocks } = await parse("embedded-note", [
      draw("Chapter 2 describes the original account² and cites its source.", 60, 700),
      draw("2. Printed source.", 60, 80, "F1", 8),
    ].join("\n"), native);
    const start = blocks[0]!.text.indexOf("²");
    expect(blocks[0]!.noteRefs).toEqual([{ start, end: start + 1, target: blocks[1]!.id }]);
  });

  it.each([
    ["1 First printed note.", "1 Second printed note."],
    ["A source with no printed number.", "Another source with no printed number."],
  ])("keeps the marker without linking ambiguous footnotes", async (first, second) => {
    const { blocks } = await parse("ambiguous", [
      marked("The account cites this passage", "1", " near the end of the discussion.", 700, 6),
      draw(first, 60, 100, "F1", 8), draw(second, 60, 78, "F1", 8),
    ].join("\n"), native);
    expect(blocks[0]!.text).toContain("passage1 near");
    expect(blocks.flatMap((b) => b.noteRefs ?? []).map((ref) => ref.target)).toEqual([""]); // raised, and opens nothing
  });

  it("infers a single missing footnote number without adding it to the printed note", async () => {
    const { blocks } = await parse("missing-number", [
      marked("The account cites this passage", "7", " near the end of the discussion.", 700, 3),
      draw("Source of this quotation.", 60, 80, "F1", 8),
    ].join("\n"), native);
    expect(blocks[1]).toMatchObject({ format: "footnote", text: "Source of this quotation." });
    expect(blocks[0]!.noteRefs?.[0]?.target).toBe(blocks[1]!.id);
  });

  it("resolves repeated footnote numbers by physical page inside a continued paragraph", async () => {
    const { blocks } = await parse("continued-notes", [
      marked("A source", "1", " gives the first half of the account which continues", 690, 6),
      draw("1 Source on the first page.", 60, 80, "F1", 8),
    ].join("\n"), native, [[
      marked("on the next page where another source", "1", " gives the rest.", 700, 3),
      draw("1 Source on the second page.", 60, 80, "F1", 8),
    ].join("\n")]);
    const body = blocks[0]!;
    expect(body.text).toContain("continues on the next page");
    expect(body.noteRefs?.map((ref) => blocks.find((b) => b.id === ref.target)?.text)).toEqual(["1 Source on the first page.", "1 Source on the second page."]);
  });

  it("keeps numbered footnotes in the footer area even when their numbers track the page", async () => {
    const pages = ["First", "Second", "Third"].map((word, i) => [
      marked(`${word} observers`, String(i + 1), " each recorded the date and place of the discovery.", 600, 6),
      draw(`${i + 1} ${word} journal.`, 60, 74, "F1", 8),
      draw(String(i + 1), 300, 30, "F1", 9),
    ].join("\n"));
    const { blocks } = await parse("margin-notes", pages[0]!, native, pages.slice(1));
    expect(blocks.filter((b) => b.format === "footnote").map((b) => b.text)).toEqual(["1 First journal.", "2 Second journal.", "3 Third journal."]);
    expect(blocks.flatMap((b) => b.noteRefs ?? [])).toHaveLength(3);
    expect(blocks.some((b) => /^\d+$/.test(b.text))).toBe(false);
  });

  it("keeps equations and baseline numbers unlinked when a matching note is printed below", async () => {
    const { blocks } = await parse("exponents", [
      draw("Chapter 2 uses x² to discuss the height of an object in motion.", 60, 700),
      draw("2 Sources for this page.", 60, 80, "F1", 8),
    ].join("\n"), native);
    expect(blocks[0]!.noteRefs).toBeUndefined();
    expect(blocks[0]!.text).toContain("Chapter 2 uses x²");
  });

  it("does not infer an unlabelled note from a Roman folio or a centered imprint", async () => {
    for (const footer of ["iv", "Printed in London"]) {
      const { blocks } = await parse("imprint", [
        marked("These words bear a reference", "3", " whose note has not survived.", 700, 3),
        draw(footer, 270, 45, "F1", 8),
      ].join("\n"), native);
      expect(blocks.flatMap((b) => b.noteRefs ?? []).map((ref) => ref.target)).toEqual([""]);
    }
  });

  it("matches a note label printed against its first word", async () => {
    const { blocks } = await parse("tight-label", [
      marked("The survey cites an account", "23", " written long before the journey began.", 700, 3),
      draw("23First journal entry.", 60, 80, "F1", 8),
    ].join("\n"), native);
    expect(blocks[0]!.noteRefs?.[0]?.target).toBe(blocks[1]!.id);
    expect(blocks[1]!.format).toBe("footnote");
  });

  describe("a book in Bangla", () => {
    const WORDS = "নদীর ধারে পুরোনো কলটি অনেক দিন ধরে বন্ধ ছিল আর গ্রামের কেউ বলতে পারত না কবে সেটি শেষ বার জলে ঘুরেছিল".split(" ");
    const write = (text: string, x: number, y: number, size = 12) => draw(bangla(text), x, y, "F1", size);
    const digits = (n: number) => String(n).replace(/\d/g, (digit) => String.fromCodePoint(0x9e6 + Number(digit)));
    /** Pages of prose in paragraphs of six lines, `tops` over the text of a page and `ends` after its line 3 and line 9. */
    const pages = (count: number, tops: Record<number, string> = {}, ends: Record<number, [string, string]> = {}, as = (text: string) => text) => Array.from({ length: count }, (_, at) => [
      tops[at + 1] ?? "",
      ...Array.from({ length: 24 }, (_, i) => write(as(`${WORDS.map((_, w) => WORDS[(at * 5 + i * 3 + w) % WORDS.length]).slice(0, 9).join(" ")}${i === 3 && ends[at + 1] ? ` ${ends[at + 1]![0]}` : i === 9 && ends[at + 1] ? ` ${ends[at + 1]![1]}` : i % 6 === 5 ? "।" : ""}`), i % 6 === 0 ? 90 : 72, 660 - i * 22)),
    ].join("\n"));
    const read = async (name: string, drawn: string[]) => {
      const path = join(dir, `${name}.pdf`);
      await writeFile(path, layoutPdf(drawn[0]!, "bangla", drawn.slice(1)));
      return parsePdf(path, native);
    };
    const links = (book: ParsedBook) => {
      const blocks = book.chapters.flatMap((chapter) => chapter.blocks);
      return blocks.flatMap((block) => (block.noteRefs ?? []).map((ref) => [block.text.slice(ref.start - 4, ref.end), blocks.find((note) => note.id === ref.target && note.format === "footnote")?.text]));
    };

    /** Many PDFs give a sign that stands before its letter there too, as it is drawn and not as it is written. */
    const drawnOrder = (text: string) => text.normalize("NFC").replace(/((?:[ক-হ]\u09bc?্)*[ক-হ]\u09bc?)([িেৈো])/g, (_, letters: string, sign: string) => (sign === "ো" ? `ে${letters}া` : sign + letters));
    const asWritten = (text: string) => text.normalize("NFC");

    it.each([["written", asWritten], ["drawn", drawnOrder]])("should find the chapters of its contents page, mark their titles and take the page numbers out, letters as %s", async (order, as) => {
      const names = ["পুরোনো কল", "শহরে একদিন", "মাঝির কথা"].map(as);
      const drawn = pages(16, { 4: write(names[0]!, 72, 720), 8: write(names[1]!, 72, 720), 13: write(names[2]!, 72, 720) });
      drawn[1] = [write(as("সূচিপত্র"), 72, 720), ...[1, 5, 10].flatMap((number, i) => [write(names[i]!, 72, 680 - i * 24), write(digits(number), 500, 680 - i * 24)])].join("\n");
      const book = await read(`bangla-contents-${order}`, drawn.map((page, i) => (i < 3 ? page : `${page}\n${write(digits(i - 2), 300, 40, 10)}`)));
      expect(book.chapters.map((chapter) => [chapter.title, chapter.startPage])).toEqual([["Front Matter", 1], ...names.map((name, i) => [name, [4, 8, 13][i]])]);
      const blocks = book.chapters.flatMap((chapter) => chapter.blocks);
      expect(blocks.filter((block) => block.type === "heading").map((block) => block.text)).toEqual(names);
      expect(blocks.filter((block) => /^[০-৯]+$/.test(block.text))).toEqual([]);
    });

    const said = (book: ParsedBook) => book.chapters.map((chapter) => [chapter.title, ...chapter.blocks.map((block) => `${block.type}: ${block.text}`)]);
    const bold = (text: string, y: number) => draw(bangla(text), 72, y, "F3", 20);

    it("should put signs stored as they are drawn behind their letters, also in a heading too short to prove it", async () => {
      const book = (as: (text: string) => string) => pages(16, Object.fromEntries([[1, "পুরোনো কল"], [6, "শহরে একদিন"], [11, "মাঝির কথা"]].map(([page, name]) => [page, bold(as(name as string), 720)])), { 3: ["কলকাতা।১ তারপর", "সেটি"] }, as);
      const written = said(await read("bangla-in-order", book(asWritten)));
      expect(JSON.stringify(written)).toContain("গ্রামের কেউ বলতে পারত না কবে সেটি শেষ");
      expect(written.map(([title]) => title)).toEqual(["পুরোনো কল", "শহরে একদিন", "মাঝির কথা"]);
      expect(said(await read("bangla-as-drawn", book(drawnOrder)))).toEqual(written);
    });

    it("should keep a joined letter whole when each of its signs is a piece of its own", () => {
      const lines = Array.from({ length: 5 }, () => ({ text: "িস্নগ্ধ", parts: [..."িস্নগ্ধ"].map((text, x) => ({ text, item: { s: text, x, w: 1 } })) }));
      expect(putSignsInOrder(lines)).toBe(true);
      const pieces = lines[0]!.parts.map(({ item }) => item).filter(({ s }) => s).sort((one, other) => one.x - other.x);
      expect(pieces.map(({ s }) => s).join("")).toBe("স্নিগ্ধ");
      expect(pieces.slice(1).every(({ x }, i) => x - (pieces[i]!.x + pieces[i]!.w) <= 0)).toBe(true); // no gap to part the word
    });

    it("should move no sign where most say the text is right, in a font that is right, or for a handful of signs", async () => {
      const slips = { 2: ["িক িখ িগ", "িঘ িচ িছ"] as [string, string] };
      expect(JSON.stringify(said(await read("bangla-slips", pages(6, {}, slips))))).toMatch(/িক িখ িগ.*িঘ িচ িছ/);
      const mixed = JSON.stringify(said(await read("bangla-two-fonts", pages(6, { 3: bold("িক সেটি বাকি", 720) }, {}, drawnOrder))));
      expect(mixed).toContain("িক সেটি বাকি");
      expect(mixed).toContain("গ্রামের কেউ বলতে");
      const quote = drawnOrder("সে কেউ নয়");
      expect(JSON.stringify(said(await read("bangla-quote", [[...Array.from({ length: 12 }, (_, i) => draw(`Line ${i} of a book that is in English all the way through.`, 72, 700 - i * 22, "F5")), write(quote, 72, 400)].join("\n")])))).toContain(quote);
    });

    it.each([["অধ্যায় ১", "অধ্যায় ২"], ["প্রথম অধ্যায়", "দ্বিতীয় অধ্যায়"], ["অধ্যায় ১ পুরোনো কল", "অধ্যায় ২ শহরে একদিন"], ["প্রথম অধ্যায়", drawnOrder("দ্বিতীয় অধ্যায়")], [drawnOrder("পরিচ্ছেদ ১"), drawnOrder("পরিচ্ছেদ ২")]])("should take two numbered headings as chapters: %s", async (first, second) => {
      const book = await read("bangla-two", pages(8, { 1: write(first, 72, 720, 20), 5: write(second, 72, 720, 20) }));
      expect(book.chapters.map((chapter) => [chapter.title, chapter.startPage])).toEqual([[first, 1], [second, 5]].map(([title, page]) => [(title as string).normalize("NFC"), page]));
    });

    it("should link its note numbers at the foot of the page and at the end of a chapter", async () => {
      const ends: [string, string] = ["কলকাতা।১ তারপর", "শহরে,২ তখন"];
      const foot = await read("bangla-foot", pages(3, {}, { 1: ends }).map((page, i) => (i ? page : `${page}\n${write("১। শহরের পুরোনো নাম।", 72, 110, 8)}\n${write("২. একই কথা।", 72, 96, 8)}`)));
      expect(links(foot)).toEqual([["াতা।১", "১। শহরের পুরোনো নাম।"], ["হরে,২", "২. একই কথা।"]].map(([number, note]) => [number!.slice(-5), note]));
      const drawn = pages(9, { 1: write("অধ্যায় ১", 72, 720, 20), 4: write("অধ্যায় ২", 72, 720, 20), 7: write("অধ্যায় ৩", 72, 720, 20) }, { 1: ends, 4: ends, 7: ends });
      for (const [i, at] of [2, 5, 8].entries()) drawn[at] = [write("টীকা", 72, 660, 14), write(`১। প্রথম কথা ${digits(i + 1)}।`, 72, 630, 10), write(`২। শেষ কথা ${digits(i + 1)}।`, 72, 614, 10)].join("\n");
      expect(links(await read("bangla-end", drawn)).map(([, note]) => note)).toEqual([1, 2, 3].flatMap((n) => [`১। প্রথম কথা ${digits(n)}।`, `২। শেষ কথা ${digits(n)}।`]));
    });
  });

  describe("numbers printed as large as the text, and notes gathered at an end", () => {
    const LINE = "the river ran slowly past the old mill and nobody could say when";
    /** Prose of 14 lines; `ends` says what line 3 and line 10 end with. */
    const page = (id: string, ends: string[] = [], top = 660) =>
      Array.from({ length: 14 }, (_, i) => draw(`${id}l${i} ${LINE}${i === 3 && ends[0] ? ` ${ends[0]}` : i === 10 && ends[1] ? ` ${ends[1]}` : i % 5 === 4 ? "." : ""}`, i % 5 === 0 ? 90 : 72, top - i * 20)).join("\n");
    const title = (text: string) => draw(text, 72, 720, "F3", 20);
    const rows = (texts: string[], y: number, size = 10) => texts.map((text, i) => draw(text, 72, y - i * 16, "F1", size)).join("\n");
    /** Each linked number and what its note says. */
    const links = (book: ParsedBook) => {
      const blocks = book.chapters.flatMap((chapter) => chapter.blocks);
      return blocks.flatMap((block) => (block.noteRefs ?? []).map((ref) => [block.text.slice(ref.start - 4, ref.end), blocks.find((note) => note.id === ref.target && note.format === "footnote")?.text]));
    };

    it.each([
      ["after a full stop, small notes", "at Calcutta.1 Then", "at Hull,2 then", 8],
      ["on a word, small notes", "at Calcutta1 then", "at Hull2 then", 8],
      ["after a full stop, notes nearly as large as the text", "at Calcutta.1 Then", "at Hull,2 then", 10.8],
      ["after a full stop, notes as large as the text", "at Calcutta.1 Then", "at Hull,2 then", 12],
    ])("should link a number %s", async (_, first, second, size) => {
      const { book } = await parse("stuck-numbers", `${page("a", [first, second])}\n${rows(["1. A town in the east.", "2. A port in the north."], 110, size)}`, native, [page("b")]);
      expect(links(book)).toEqual([[first.slice(first.indexOf("1") - 4, first.indexOf("1") + 1), "1. A town in the east."], [second.slice(second.indexOf("2") - 4, second.indexOf("2") + 1), "2. A port in the north."]]);
    });

    it("should link the notes at the end of each chapter to that chapter's numbers", async () => {
      const chapter = (n: number) => [title(`Chapter ${n}`), page(`c${n}`, ["at Calcutta.1 Then", "at Hull.2 Then"]), draw("Notes", 72, 330, "F3", 14), rows([`1. First of chapter ${n}.`, `2. Second of chapter ${n}.`], 300)].join("\n");
      const { book } = await parse("chapter-notes", chapter(1), native, [chapter(2), chapter(3)]);
      expect(links(book)).toEqual([1, 2, 3].flatMap((n) => [["tta.1", `1. First of chapter ${n}.`], ["ull.2", `2. Second of chapter ${n}.`]]));
    });

    it("should link the notes at the end of each chapter when they are counted through the book", async () => {
      const chapter = (n: number) => [title(`Chapter ${n}`), page(`c${n}`, [`at Calcutta.${n * 2 - 1} Then`, `at Hull.${n * 2} Then`]), draw("Notes", 72, 330, "F3", 14), rows([`${n * 2 - 1}. Odd note.`, `${n * 2}. Even note.`], 300)].join("\n");
      const { book } = await parse("counted-through", chapter(1), native, [chapter(2), chapter(3)]);
      expect(links(book).map(([, note]) => note)).toEqual([1, 3, 5].flatMap((n) => [`${n}. Odd note.`, `${n + 1}. Even note.`]));
    });

    it("should link the notes at the end of the book to the chapter each list is named after", async () => {
      const chapter = (n: number) => [title(`Chapter ${n}`), page(`c${n}`, ["at Calcutta.1 Then", "at Hull.2 Then"])].join("\n");
      const notes = [title("Notes"), ...[1, 2, 3].map((n) => `${draw(`Chapter ${n}`, 72, 700 - n * 90, "F3", 12)}\n${rows([`1. First of chapter ${n}.`, `2. Second of chapter ${n}.`], 680 - n * 90)}`)].join("\n");
      const { book } = await parse("book-notes", chapter(1), native, [chapter(2), chapter(3), notes]);
      expect(book.chapters.at(-1)).toMatchObject({ title: "Notes", kind: "back" });
      expect(links(book)).toEqual([1, 2, 3].flatMap((n) => [["tta.1", `1. First of chapter ${n}.`], ["ull.2", `2. Second of chapter ${n}.`]]));
    });

    it("should give each of a long list of notes its own line, though they have no full stop", async () => {
      const numbers = Array.from({ length: 104 }, (_, i) => i + 1);
      const text = Array.from({ length: 52 }, (_, i) => page(`p${i}`, [`at Calcutta.${i * 2 + 1} Then`, `at Hull.${i * 2 + 2} Then`]));
      text[0] = `${title("Chapter 1")}\n${text[0]}`;
      text[17] = `${title("Chapter 2")}\n${text[17]}`;
      text[34] = `${title("Chapter 3")}\n${text[34]}`;
      const notes = [0, 40, 80].map((from) => `${from ? "" : title("Notes")}\n${rows(numbers.slice(from, from + 40).map((n) => `${n} The Book of Mills, p. ${n}.`), 690)}`);
      const { book } = await parse("long-notes", text[0]!, native, [...text.slice(1), ...notes]);
      expect(links(book).map(([, note]) => note)).toEqual(numbers.map((n) => `${n} The Book of Mills, p. ${n}.`));
    });

    describe("notes of the whole book under the names of its chapters", () => {
      const NAMES = ["Chapter One", "Chapter Two", "Chapter Three"];
      const raise = (line: string, y: number, label: number) => `BT /F1 12 Tf 1 0 0 1 72 ${y} Tm (${line}) Tj /F1 7 Tf 5 Ts (${label}) Tj /F1 12 Tf 0 Ts ( had) Tj ET`;
      const chapter = (n: number, name: string) => [`${title(name)}\n${page(`c${n}`, [], 660)}\n${raise("and then it was so.", 360, 1)}\n${raise("and the letter went.", 340, 2)}`, page(`d${n}`), page(`e${n}`), page(`f${n}`)];
      const list = (n: number, y: number) => rows([`1. First of chapter ${n}.`, `2. Second of chapter ${n}.`, `3. Third of chapter ${n}.`], y);
      const under = (names: string[], size: number) => [`${draw("Notes", 72, 720, "F3", 22)}\n${names.map((name, i) => `${draw(name, 72, 680 - i * 110, "F3", size)}\n${list(i + 1, 652 - i * 110)}`).join("\n")}`];
      const own = (count: number) => Array.from({ length: count }, (_, i) => [`First of chapter ${i + 1}.`, `Second of chapter ${i + 1}.`]).flat().map((text, i) => `${(i % 2) + 1}. ${text}`);

      it.each([
        ["three on one page", NAMES, under(NAMES, 14)],
        ["as large as the chapters", NAMES, under(NAMES, 20)],
        ["two chapters", NAMES.slice(0, 2), under(NAMES.slice(0, 2), 14)],
        ["each on its own page", NAMES, NAMES.map((name, i) => `${i ? "" : draw("Notes", 72, 720, "F3", 22)}\n${draw(name, 72, i ? 720 : 680, "F3", 14)}\n${list(i + 1, 650)}`)],
      ])("should link each number to the note of its own chapter: %s", async (_, names, notes) => {
        const { book } = await parse("notes-by-chapter", chapter(1, names[0]!)[0]!, native, [...names.flatMap((name, i) => chapter(i + 1, name)).slice(1), ...notes]);
        expect(book.chapters.map((c) => c.title)).toEqual([...names, "Notes"]);
        expect(book.chapters.at(-1)!.blocks.filter((block) => block.type === "heading").map((block) => block.text)).toEqual(["Notes", ...names]);
        expect(links(book).map(([, note]) => note)).toEqual(own(names.length));
      });

      it("should keep the chapters that follow the notes", async () => {
        const later = ["Chapter Four", "Chapter Five"].flatMap((name, i) => chapter(i + 4, name).slice(0, 2));
        const { book } = await parse("notes-midway", chapter(1, NAMES[0]!)[0]!, native, [...NAMES.flatMap((name, i) => chapter(i + 1, name)).slice(1), ...under(NAMES, 14), ...later]);
        expect(book.chapters.map((c) => c.title)).toEqual([...NAMES, "Notes", "Chapter Four", "Chapter Five"]);
      });

      it("should not give the last chapter the notes of the first when its bookmarks leave the notes out, and keep what was raised", async () => {
        const drawn = NAMES.flatMap((name, i) => chapter(i + 1, name));
        drawn[4] += `\n${raise("and it was the end of it.", 320, 9)}`;
        const { book } = await parse("notes-in-last", drawn[0]!, native, [...drawn.slice(1), under(NAMES, 12)[0]!]);
        expect(links(book).map(([, note]) => note).filter(Boolean)).toEqual(own(3));
        const nine = book.chapters[1]!.blocks.flatMap((block) => (block.noteRefs ?? []).filter((ref) => !ref.target).map((ref) => block.text.slice(ref.start, ref.end)));
        expect(nine).toEqual(["9"]);
      });
    });

    it("should link no number when it is not clear which note it belongs to", async () => {
      const text = page("a", ["see No.1 Then", "in fig.2 Then"]);
      const { book: figures } = await parse("not-notes", `${text}\n${rows(["1. A town in the east.", "2. A port in the north."], 110, 8)}`, native, [page("b")]);
      expect(links(figures)).toEqual([]);
      const { book: list } = await parse("list-below", `${page("a", ["at Calcutta.1 Then"])}\n${rows(["1. Wash the wheel.", "2. Oil the wheel."], 110, 12)}`, native, [page("b")]);
      expect(links(list)).toEqual([]);
      const { blocks: point } = await parse("point-then-text", [page("a", ["at Calcutta.1 Then"]), draw("1. A first point.", 72, 340), page("b", [], 300)].join("\n"), native, [page("c")]);
      expect(point.map((block) => block.text.slice(0, 7))).toEqual(["al0 the", "al5 the", "al10 th", "1. A fi", "bl0 the", "bl5 the", "bl10 th", "cl5 the", "cl10 th"]);
      const steps = [title("Chapter 1"), page("c", ["at Calcutta.1 Then", "at Hull.1 Then"]), draw("Notes", 72, 330, "F3", 14), rows(["1. First.", "2. Second."], 300)].join("\n");
      const { book: twice } = await parse("twice", steps, native, [`${title("Chapter 2")}\n${page("d")}`, `${title("Chapter 3")}\n${page("e")}`]);
      expect(links(twice)).toEqual([]);
    });
  });

  it("matches a footnote when most of the page's text is in the note itself", async () => {
    const { blocks } = await parse("long-note", [
      marked("A short account", "2", " survives.", 700, 6),
      draw("2 This much longer note describes the original source of that account in some detail.", 60, 80, "F1", 8),
    ].join("\n"), native);
    expect(blocks[1]!.format).toBe("footnote");
    expect(blocks[0]!.noteRefs?.[0]?.target).toBe(blocks[1]!.id);
  });

  it("keeps the note with its reference when a new chapter starts lower on the same page", async () => {
    const prose = "The expedition kept a detailed journal from the beginning of the journey.";
    const { book } = await parse("chapter-boundary", [
      draw("Chapter 1 Opening", 60, 730, "F3", 20),
      marked("The first chapter quotes a journey", "4", " described in the old journal.", 665, 6),
      draw("Chapter 2 The expedition", 60, 490, "F3", 20),
      ...Array.from({ length: 7 }, (_, i) => draw(prose, 60, 448 - i * 16)),
      draw("4 Journal of the first journey.", 60, 80, "F1", 8),
    ].join("\n"), native, [[draw("Chapter 3 Homecoming", 60, 730, "F3", 20), draw(prose, 60, 660)].join("\n")]);
    const chapter = book.chapters.find((c) => c.blocks.some((b) => b.text.startsWith("The first chapter")))!;
    const source = chapter.blocks.find((b) => b.noteRefs)!;
    expect(chapter.blocks.find((b) => b.id === source?.noteRefs?.[0]?.target)?.text).toBe("4 Journal of the first journey.");
    expect(book.chapters.find((c) => c.title.startsWith("Chapter 2"))?.blocks.some((b) => b.format === "footnote")).toBe(false);
  });


  it("repairs a damaged native line while preserving healthy prose, code and style offsets", async () => {
    const { blocks } = await parse("broken-spacing", [
      draw("Clean native prose mentions andthe once and keeps its spelling.", 60, 740),
      draw("????????????? ofthe", 60, 700, "F3"),
      draw("The words thebook and hisLife have lost their spaces.", 60, 660),
      draw("const hisBook = andthe;", 60, 610, "F2"),
    ].join("\n"), { images: false, ocr: false, ocrLanguage: "eng" });
    const text = blocks.map((b) => b.text).join(" ");
    expect(text).toContain("Clean native prose mentions andthe once and keeps its spelling.");
    expect(text).toContain("The words the book and his Life have lost their spaces.");
    expect(blocks.find((b) => b.type === "code")?.text).toBe("const hisBook = andthe;");
    const bold = blocks.find((b) => b.text.includes("????"));
    const run = bold?.runs?.find((r) => r.bold);
    expect(bold?.text.slice(run?.start, run?.end)).toBe("????????????? of the");
  });

  it("respects the configured OCR language on damaged native text", async () => {
    vi.stubEnv("DEEPREAD_OCR_LANG", "deu");
    try {
      const { blocks } = await parse("german", [
        draw("The surrounding native text has enough letters to be accepted.", 60, 740),
        draw("????????????? ofthe", 60, 700),
      ].join("\n"), { images: false, ocr: false });
      expect(blocks.map((b) => b.text).join(" ")).toContain("????????????? ofthe");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("leaves untagged Latin-script books alone without evidence of English prose", async () => {
    const { blocks } = await parse("untagged-german", [
      draw("Das Buch beschreibt einen langen Spaziergang durch den Wald.", 60, 740),
      draw("????????????? ofthe", 60, 700),
    ].join("\n"), { images: false, ocr: false, ocrLanguage: "eng" });
    expect(blocks.map((b) => b.text).join(" ")).toContain("????????????? ofthe");
  });

  it.each([0, 90])("uses aligned hidden words and repairs glued words on an accepted OCR page rotated %i degrees", async (rotation) => {
    // At scale 2 these TSV word boxes share the baseline of the invisible PDF text.
    const words: [number, number, string][] = [
      [60, 26, "bo0k,"], [90, 24, "read"], [125, 27, "w0rd"],
      [164, 45, "thebook"], [218, 40, "stays"], [270, 55, "available"],
      [337, 34, "here"], [390, 36, "today."],
      [440, 34, "lunivar"], [490, 34, "lunivar"], [540, 34, "lun1var"],
    ];
    const tsv = ["header", ...words.map(([x, w, word]) =>
      [5, 1, 1, 1, 1, 1, 2 * x, 164, 2 * w, 20, 90, word].join("\t"))].join("\n");
    const runner = vi.spyOn(visuals, "ocrRunnerForOneParse").mockReturnValue(async () => tsv);
    try {
      const path = join(dir, "hidden-words.pdf");
      const content = [
        rotation ? "0 1 -1 0 792 0 cm" : "",
        "0.5 g 60 510 180 60 re f",
        "BT /F1 12 Tf 3 Tr 1 0 0 1 60 700 Tm (book road) Tj ET",
        "BT /F1 12 Tf 3 Tr 1 0 0 1 450 700 Tm (word) Tj ET",
        "BT /F1 12 Tf 3 Tr 1 0 0 1 540 700 Tm (lunivar) Tj ET",
        "BT /F1 12 Tf 3 Tr 1 0 0 1 60 300 Tm (????????????????????) Tj ET",
      ].join("\n");
      await writeFile(path, layoutPdf(content, false, [], `/Rotate ${rotation}`));
      const book = await parsePdf(path, { ocrLanguage: "eng", images: false });
      const blocks = book.chapters.flatMap((c) => c.blocks);
      expect(book.warnings.some((w) => w.includes("Recovered text with local OCR"))).toBe(true);
      expect(blocks.map((b) => b.text).join(" ")).toBe("book, read w0rd the book stays available here today. lunivar lunivar lunivar");
      expect(book.diagnostics.pages[0]).toMatchObject({ source: "ocr", coverage: 1, ocrMeanConfidence: 90 });
      const [box] = book.diagnostics.blocks[blocks[0]!.id]!.boxes;
      expect(box?.x0).toBeCloseTo(60 / (rotation ? 792 : 612));
      expect(box?.y0).toBeCloseTo(82 / (rotation ? 612 : 792));
    } finally {
      runner.mockRestore();
    }
  });

  it("keeps the repaired figure label consistent in reflow and image metadata", async () => {
    const tsv = "header\n5\t1\t1\t1\t1\t1\t10\t10\t60\t15\t95\thisLife";
    const runner = vi.spyOn(visuals, "ocrRunnerForOneParse").mockReturnValue(async () => tsv);
    try {
      const { blocks } = await parse("figure-spacing", [
        draw("An ordinary paragraph introduces the illustration below.", 60, 700),
        "0.2 0.4 0.7 rg 60 610 190 70 re f",
      ].join("\n"), { ocrLanguage: "eng" });
      expect(blocks.find((b) => b.format === "figure-text")?.text).toBe("his Life");
      expect(blocks.find((b) => b.image)?.image).toMatchObject({
        ocrText: "his Life", alt: "Figure on page 1: his Life",
      });
    } finally {
      runner.mockRestore();
    }
  });

  it.each([
    ["T", "he journey begins beside a large printed initial.", "The journey"],
    ["A", "few travelers paused beside the road to read the map.", "A few"],
    ["I", "have a long way to travel before the end of the day.", "I have"],
  ])("joins the drop cap %s to a word while preserving a whole-word initial", async (initial, rest, start) => {
    const { blocks } = await parse("initial", [
      draw(initial, 60, 682, "F2", 36),
      draw(rest, 86, 700), draw("and the following line has the same inset.", 86, 684),
    ].join("\n"));
    expect(blocks[0]?.text.startsWith(start)).toBe(true);
    expect(blocks[0]?.runs?.[0]).toMatchObject({ start: 0, end: 1, fontFamily: "monospace" });
  });

  it("uses words elsewhere in the book to join an ambiguous spaced initial", async () => {
    const { blocks } = await parse("ambiguous-initial", [
      draw("A", 60, 682, "F2", 36), draw("fter dawn the journey could begin.", 86, 700),
      draw("After a few hours we stopped to rest beside the road.", 60, 604),
    ].join("\n"));
    expect(blocks[0]?.text).toBe("After dawn the journey could begin.");
  });

  it("excludes rotated margin labels on both sides from prose and the coverage warning", async () => {
    const prose = "The only horizontal passage on this page stays in the book.";
    const { blocks, book } = await parse("side-labels", [
      draw(prose, 60, 600),
      "BT /F1 12 Tf 0 1 -1 0 25 400 Tm (The left edge has a printed label) Tj ET",
      "BT /F1 12 Tf 0 -1 1 0 586 690 Tm (Another label runs down the right side) Tj ET",
    ].join("\n"));
    expect(blocks.map((b) => b.text)).toEqual([prose]);
    expect(book.warnings.join(" ")).not.toContain("Text coverage check");
  });

  it("uses the displayed page orientation for side labels, body order, and figure layout", async () => {
    const path = join(dir, "sideways-page.pdf");
    const prose = "The horizontal passage begins beside the printed figure";
    await writeFile(path, layoutPdf([
      "0.2 0.4 0.7 rg 80 40 120 100 re f 0 0 0 rg",
      `BT /F1 12 Tf 0 1 -1 0 100 168 Tm (${prose}) Tj ET`,
      "BT /F1 12 Tf 0 1 -1 0 116 168 Tm (and continues on the next line.) Tj ET",
      draw("This vertical label is long enough to fool the text layer check.", 60, 24),
    ].join("\n"), false, [], "/Rotate 90"));
    const book = await parsePdf(path, { ocr: false });
    const blocks = book.chapters.flatMap((c) => c.blocks);
    expect(blocks.map((b) => b.text)).toEqual(["", prose + " and continues on the next line."]);
    expect(blocks[0]?.image?.layout).toBe("float-left");
    expect(book.diagnostics.blocks[blocks[0]!.id]!.boxes).toEqual([
      { page: 1, x0: 40 / 792, y0: 80 / 612, x1: 140 / 792, y1: 200 / 612 },
    ]);
  });

  it("rescues unclaimed lines once on their printed page, in order, and counts them", async () => {
    const prose = "This paragraph has enough words to be read as native text.";
    const { blocks, book } = await parse("orphan-lines", [
      [draw(prose, 60, 650), draw("Q", 60, 80, "F1", 36)].join("\n"),
      "",
      [draw(prose, 60, 650), draw("Z", 60, 80, "F1", 36)].join("\n"),
      draw("Zebras begin the next complete paragraph in their own right.", 60, 700),
    ], { images: false, ocr: false });
    expect(blocks.map((b) => [b.page, b.type, b.text])).toEqual([
      [1, "paragraph", prose], [1, "paragraph", "Q"],
      [3, "paragraph", prose], [3, "paragraph", "Z"],
      [4, "paragraph", "Zebras begin the next complete paragraph in their own right."],
    ]);
    expect(book.warnings.join(" ")).toMatch(/2 unclaimed (?:text )?lines/i);
    for (const orphan of [blocks[1]!, blocks[3]!]) {
      expect(book.diagnostics.blocks[orphan.id]).toMatchObject({ boxes: [{ page: orphan.page }], flags: ["orphan-text"] });
    }
  });

  it("claims an initial once when its opening word continues on the next page", async () => {
    const { blocks, book } = await parse("carried-initial", [
      [draw("The previous paragraph ends before the detached initial.", 60, 700), draw("T", 60, 80, "F3", 36)].join("\n"),
      draw("he next paragraph begins here with a printed capital.", 60, 700),
    ]);
    const next = blocks.find((b) => b.page === 2);
    expect(next?.text).toBe("The next paragraph begins here with a printed capital.");
    expect(next?.runs?.[0]).toMatchObject({ start: 0, end: 1, bold: true });
    expect(book.diagnostics.blocks[next!.id]!.boxes.map((b) => b.page)).toEqual([1, 2]);
    expect(book.diagnostics.pages.map((p) => p.coverage)).toEqual([1, 1]);
    expect(blocks).toHaveLength(2);
    expect(book.warnings.join(" ")).not.toContain("unclaimed");
  });

  it.each([
    { name: "left", x: 50, width: 120, textX: 200, y: 600, layout: "float-left" },
    { name: "right", x: 420, width: 120, textX: 50, y: 600, layout: "float-right" },
    { name: "above", x: 50, width: 120, textX: 200, y: 710, layout: "full" },
    { name: "wide", x: 30, width: 370, textX: 405, y: 600, layout: "full" },
  ])("sets the figure layout from adjacent body text ($name)", async ({ name, x, width, textX, y, layout }) => {
    const { blocks } = await parse(name, [
      `0.2 0.4 0.7 rg ${x} 540 ${width} 100 re f 0 0 0 rg`,
      draw("The body text begins here", textX, y), draw("and continues beside it.", textX, y - 16),
    ].join("\n"), { ocr: false });
    expect(blocks.find((b) => b.type === "image")?.image?.layout).toBe(layout);
    if (layout !== "full") {
      expect(blocks.map((b) => b.type)).toEqual(["image", "paragraph"]);
      expect(blocks[1]?.text).toBe("The body text begins here and continues beside it.");
    }
  });

  it("uses the side with more body lines and keeps balanced or caption-only figures full", async () => {
    const left = draw("Some prose on the left.", 60, 600);
    const right = draw("Some prose on the right.", 340, 624);
    const pages = [
      [left, right, draw("More prose on the right.", 340, 608)],
      [left, right],
      [draw("Figure 1. The caption beside the illustration.", 340, 624)],
    ].map((lines) => [draw("A complete paragraph above the illustration on this page.", 60, 740),
      "0.2 0.4 0.7 rg 210 520 100 120 re f 0 0 0 rg", ...lines].join("\n"));
    const { blocks } = await parse("side-evidence", pages, { ocr: false });
    expect(blocks.filter((b) => b.image).map((b) => b.image?.layout)).toEqual(["float-left", "full", "full"]);
  });

  it("keeps every unpunctuated list item separate and attaches hanging continuation lines", async () => {
    const { blocks } = await parse("lists", [
      draw("1. First item with enough words", 60, 700),
      draw("continued on this indented line", 75, 684),
      draw("2. Second item without punctuation", 60, 668),
      draw("3. Third item without punctuation", 60, 652),
    ].join("\n"));
    expect(blocks.map((b) => b.text)).toEqual([
      "1. First item with enough words continued on this indented line",
      "2. Second item without punctuation",
      "3. Third item without punctuation",
    ]);
    expect(blocks.every((b) => b.type === "paragraph" && b.format === "list-item")).toBe(true);
  });

  it("preserves monospace newlines, indentation, spaces, and literal markdown", async () => {
    const { blocks } = await parse("code", [
      draw("function greet(name) {", 60, 700, "F2"),
      draw('return "hello  " + name;', 74.4, 684, "F2"),
      draw("}", 60, 668, "F2"),
      draw("The text **stays literal** and <tags> remain readable.", 60, 628),
    ].join("\n"));
    expect(blocks[0]).toMatchObject({ type: "code", text: 'function greet(name) {\n  return "hello  " + name;\n}' });
    expect(blocks.at(-1)?.text).toBe("The text **stays literal** and <tags> remain readable.");
  });

  it("keeps a code listing separate after an unpunctuated list item", async () => {
    const { blocks } = await parse("list-before-code", [
      draw("1. First printed list item stays separate", 60, 720),
      draw("2. Second printed list item stays separate", 60, 704),
      draw("function sample() {", 60, 664, "F2"),
      draw("return 42;", 74.4, 648, "F2"),
      draw("}", 60, 632, "F2"),
    ].join("\n"));
    expect(blocks.map((b) => [b.type, b.text])).toEqual([
      ["paragraph", "1. First printed list item stays separate"],
      ["paragraph", "2. Second printed list item stays separate"],
      ["code", "function sample() {\n  return 42;\n}"],
    ]);
  });

  it("continues a sentence through a nearby monospace URL or identifier", async () => {
    for (const token of ["book.chapter", "https://example.com/page?mode=read"]) {
      const { blocks } = await parse("inline-mono", [
        draw("This sentence refers to the identifier", 60, 700),
        draw(token, 60, 684, "F2"),
        draw("which is explained here in more detail.", 60, 668),
      ].join("\n"));
      expect(blocks.map((b) => b.text)).toEqual([
        `This sentence refers to the identifier ${token} which is explained here in more detail.`,
      ]);
    }
  });

  it("takes the weight most of a book is set in as plain, and keeps its headings bold", async () => {
    const { blocks } = await parse("heavy-body", [
      draw("The Heavy Heading", 60, 740, "F3", 18),
      draw("Every line of this book is set in a bold face, so the bold", 60, 700, "F3"),
      draw("says nothing here, and it is the plain weight of the book.", 60, 684, "F3"),
      draw("A few words in a light face", 60, 640),
    ].join("\n"), native);
    expect(blocks.map((b) => [b.type, b.style?.bold ?? false, (b.runs ?? []).some((run) => run.bold)])).toEqual([
      ["heading", true, true], ["paragraph", false, false], ["paragraph", false, false],
    ]);
  });

  it("preserves inline bold/italic offsets, source font families, size ratios, and centered captions", async () => {
    const { blocks } = await parse("typography", [
      draw("This line has", 60, 730),
      draw("bold words", 140, 730, "F3"),
      draw("and", 220, 730),
      draw("italic words.", 255, 730, "F4"),
      draw("Serif prose keeps its original family.", 60, 690, "F5"),
      draw("Centered Heading", 230, 650, "F3", 18),
      "0.2 0.4 0.7 rg 220 530 172 70 re f 0 0 0 rg",
      draw("Figure 1.", 282, 514, "F4"),
      draw("Synthetic bold overprint.", 60, 470),
      draw("Synthetic bold overprint.", 60.2, 470),
    ].join("\n"), { ocr: false });
    const prose = blocks[0]!;
    expect(prose.text).toBe("This line has bold words and italic words.");
    const bold = prose.runs?.find((run) => run.bold)!;
    const italic = prose.runs?.find((run) => run.italic)!;
    expect(prose.text.slice(bold.start, bold.end)).toBe("bold words");
    expect(prose.text.slice(italic.start, italic.end)).toBe("italic words.");
    expect(prose.style).toMatchObject({ fontFamily: "sans-serif", fontSize: 1, align: "left" });
    expect(blocks.find((b) => b.text.startsWith("Serif prose"))?.style?.fontFamily).toBe("serif");
    expect(blocks.find((b) => b.text === "Centered Heading")?.style).toMatchObject({ bold: true, align: "center", fontSize: 1.5 });
    expect(blocks.find((b) => b.text === "Figure 1.")).toMatchObject({ format: "caption", style: { italic: true, align: "center" } });
    expect(blocks.find((b) => b.text === "Synthetic bold overprint.")?.style?.bold).toBe(true);
  });

  it("keeps a centered italic caption separate from closely following body text", async () => {
    const { blocks } = await parse("caption-boundary", [
      draw("The paragraph before the illustration is ordinary body text.", 60, 730),
      "0.15 0.4 0.7 rg 80 440 360 180 re f 0 0 0 rg",
      draw("Figure 1. A blue illustration", 230, 425, "F4"),
      draw("This paragraph appears after the illustration in the book.", 60, 410),
    ].join("\n"), { ocr: false });
    const caption = blocks.find((b) => b.format === "caption")!;
    expect(caption.text).toBe("Figure 1. A blue illustration");
    expect(caption.style?.italic).toBe(true);
    const body = blocks.find((b) => b.text.startsWith("This paragraph"))!;
    expect(body.type).toBe("paragraph");
    expect(body.format).toBeUndefined();
    expect(body.style?.italic).not.toBe(true);
    expect(body.style?.align).toBe("left");
  });

  it("keeps wrapped caption lines together until font and alignment change", async () => {
    const { blocks } = await parse("wrapped-caption", [
      draw("Ordinary body text before the illustrated figure remains readable.", 60, 730),
      "0.15 0.4 0.7 rg 80 440 360 180 re f 0 0 0 rg",
      draw("Figure 1. A centered caption", 225, 425, "F4"),
      draw("Continues on another line", 244, 410, "F4"),
      draw("The next paragraph uses the normal book typeface.", 60, 395),
    ].join("\n"), { ocr: false });
    const caption = blocks.find((b) => b.format === "caption")!;
    expect(caption.text).toBe("Figure 1. A centered caption Continues on another line");
    expect(caption.style?.italic).toBe(true);
    expect(blocks.find((b) => b.text.startsWith("The next paragraph"))?.format).toBeUndefined();
  });

  it("keeps inline style offsets correct after line-end dehyphenation", async () => {
    const { blocks } = await parse("styled-dehyphenation", [
      draw("A source word is extraordi-", 60, 700),
      draw("nary and important for the reader.", 60, 684, "F3"),
      draw("The rest of the book is set in the plain weight.", 60, 640),
    ].join("\n"));
    const block = blocks[0]!;
    expect(block.text).toBe("A source word is extraordinary and important for the reader.");
    const bold = block.runs?.find((run) => run.bold)!;
    expect(block.text.slice(bold.start, bold.end)).toBe("nary and important for the reader.");
    expect(block.runs?.every((run) => run.start >= 0 && run.end <= block.text.length && run.start < run.end)).toBe(true);
  });

  it("reads repeated prose columns down the left before the right, preserving all text", async () => {
    const left = [
      "Left first line tells the story",
      "and continues on its own side",
      "while keeping every printed word",
      "until the final left sentence.",
    ];
    const right = [
      "Right first line starts afterwards",
      "and stays in this second column",
      "with the rest of this passage",
      "until the final right sentence.",
    ];
    const { blocks, book } = await parse("columns", left.flatMap((text, i) => [draw(text, 50, 700 - i * 16), draw(right[i]!, 330, 700 - i * 16)]).join("\n"));
    expect(blocks.map((b) => b.text).join(" ")).toBe([...left, ...right].join(" "));
    expect(book.warnings.some((warning) => warning.includes("Text coverage check"))).toBe(false);
  });

  it("retains a figure between its surrounding paragraphs and keeps native labels selectable", async () => {
    const { blocks } = await parse("figure-placement", [
      draw("This sentence continues before the printed illustration", 60, 700),
      "0.2 0.4 0.7 rg 60 663 190 27 re f 0 0 0 rg",
      draw("and continues after the illustration without being joined.", 60, 650),
    ].join("\n"), { ocr: false });
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "image", "paragraph"]);
    expect(blocks[0]?.text).toBe("This sentence continues before the printed illustration");
    expect(blocks[1]).toMatchObject({ text: "", image: { src: expect.stringMatching(/^data:image\/png;base64,/), width: 285, height: expect.any(Number) } });
    expect(blocks[2]?.text).toBe("and continues after the illustration without being joined.");
    const without = await parse("figure-opt-out", [
      draw("An ordinary paragraph remains readable with figures disabled.", 60, 700),
      "0.2 0.4 0.7 rg 60 610 190 70 re f",
    ].join("\n"), { images: false, ocr: false });
    expect(without.blocks.every((b) => b.type !== "image")).toBe(true);
  });

  it("reads a scan with its own text as prose: whole paragraphs over the page picture, and words cut by soft hyphens", async () => {
    // The page picture lies under the text, as OCR programs save it, and a line-end hyphen is the soft hyphen U+00AD.
    const over = (lines: string[]) => ["q 612 0 0 792 0 0 cm /Scan Do Q", ...lines.map((text, i) => draw(text, 60, 740 - i * 16, "F1", 13))].join("\n");
    const line = "The river and the hills were quiet and the delight of the self was in the long walk home,";
    const path = join(dir, "scan-with-text.pdf");
    await writeFile(path, scanWithTextPdf([
      over([...Array.from({ length: 38 }, () => line), "and nothing in the valley seemed as power\u00AD", "ful to the walkers as this self\u00AD", "delight in the evening, more-or\u00AD", "less as it had hap\u00AD", "pened before."]),
      over(["A page with little on it keeps its picture, but its sen\u00AD", "tence is still one paragraph, and that is impor", "tant to the ear and to the voice which reads it."]),
    ]));
    const blocks = (await parsePdf(path, { ocr: false })).chapters.flatMap((chapter) => chapter.blocks);
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "paragraph", "image"]);
    expect(blocks[0]?.text).toMatch(/ and nothing in the valley seemed as powerful to the walkers as this self-delight in the evening, more-or-less as it had happened before\.$/);
    expect(blocks[1]?.text).toBe("A page with little on it keeps its picture, but its sentence is still one paragraph, and that is important to the ear and to the voice which reads it.");
  });

  it("retains accurate numeric native text without forcing OCR", async () => {
    const row = "1234567890 2345678901 3456789012 4567890123";
    const { book, blocks } = await parse("numeric-native", [draw(row, 60, 700), draw(row, 60, 684)].join("\n"));
    expect(blocks.map((b) => b.text).join(" ")).toBe(`${row} ${row}`);
    expect(book.warnings.some((warning) => warning.includes("Recovered text with local OCR"))).toBe(false);
    expect(blocks.some((b) => b.type === "image")).toBe(false);
  });

  it("does not mistake short table cells for prose columns", async () => {
    const { blocks } = await parse("short-cells", [
      ["Name", "Scores"], ["Alpha", "Ten"], ["Beta", "Twenty"], ["Gamma", "Thirty"], ["Delta", "Forty"],
    ].flatMap(([left, right], i) => [draw(left!, 60, 700 - i * 16), draw(right!, 330, 700 - i * 16)]).join("\n"));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ type: "table", rows: [["Name", "Scores"], ["Alpha", "Ten"], ["Beta", "Twenty"], ["Gamma", "Thirty"], ["Delta", "Forty"]] });
    expect(blocks[0]?.text).toBe("Name\tScores\nAlpha\tTen\nBeta\tTwenty\nGamma\tThirty\nDelta\tForty");
  });
});


/** Pages of text over a page-size picture, in a font whose byte AD is the soft hyphen, as in a scan saved with its text. */
function scanWithTextPdf(contents: string[]): Buffer {
  const cmap = "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Text def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 2 beginbfrange <20> <7E> <0020> <AD> <AD> <00AD> endbfrange endcmap end end";
  const pages = contents.map((_, i) => `${6 + i * 2} 0 R`).join(" ");
  return pdfObjects([
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages}] /Count ${contents.length} /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> /XObject << /Scan 5 0 R >> >> >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding /ToUnicode 4 0 R >>",
    `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`,
    "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 7 >>\nstream\nF4EFE0>\nendstream",
    ...contents.flatMap((content, i) => [
      `<< /Type /Page /Parent 2 0 R /Contents ${7 + i * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ]),
  ]);
}

/** An actual raster-only PDF: OCR cannot accidentally pass by using a hidden text layer. */
function scannedPdf(illustrated = false, mixedNativeLabel = false): Buffer {
  const canvas = createCanvas(1000, 500);
  const context = canvas.getContext("2d");
  context.fillStyle = "white";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "black";
  context.font = "30px sans-serif";
  [
    "The scanned page has readable words inside an image.",
    "Local recognition restores this sentence for the reader.",
    "The original page remains available to check the text.",
    "Every paragraph should remain searchable and selectable.",
  ].forEach((text, i) => context.fillText(text, 45, 90 + i * 75));
  if (!illustrated) {
    context.save();
    context.translate(28, 420);
    context.rotate(-Math.PI / 2);
    context.fillText("MARGIN EDITION", 0, 0);
    context.restore();
  }
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const rgb = Buffer.alloc(canvas.width * canvas.height * 3);
  for (let p = 0, i = 0; p < pixels.length; p += 4) {
    rgb[i++] = pixels[p]!;
    rgb[i++] = pixels[p + 1]!;
    rgb[i++] = pixels[p + 2]!;
  }
  const compressed = deflateSync(rgb);
  const content = [illustrated ? draw("This native paragraph comes before an embedded figure.", 60, 750) : "", "q 550 0 0 275 30 430 cm /Scan Do Q", mixedNativeLabel ? draw("Readable chart title", 60, 695) : "", illustrated ? draw("The native paragraph after the picture remains readable.", 60, 390) : ""].join("\n");
  const objects: Array<string | Buffer> = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /XObject << /Scan 5 0 R >> ${illustrated ? "/Font << /F1 6 0 R >>" : ""} >> >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`), compressed, Buffer.from("\nendstream")]),
  ];
  if (illustrated) objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const chunks = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let length = chunks[0]!.length;
  objects.forEach((object, at) => {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${at + 1} 0 obj\n`), typeof object === "string" ? Buffer.from(object) : object, Buffer.from("\nendobj\n")]);
    chunks.push(chunk);
    length += chunk.length;
  });
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

const hasTesseract = spawnSync("tesseract", ["--version"], { timeout: 2000, stdio: "ignore" }).status === 0;

it("rejects a book without a text layer before drawing any of its pages", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deepread-scanned-book-"));
  const image = deflateSync(Buffer.alloc(16 * 16 * 3, 40));
  const pages = 10;
  const content = "q 612 0 0 792 0 0 cm /Scan Do Q";
  const objects: Array<string | Buffer> = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, at) => `${at + 5} 0 R`).join(" ")}] /Count ${pages} >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.length} >>\nstream\n`), image, Buffer.from("\nendstream")]),
    ...Array.from({ length: pages }, () => "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 3 0 R /Resources << /XObject << /Scan 4 0 R >> >> >>"),
  ];
  const chunks = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let length = chunks[0]!.length;
  for (const [at, object] of objects.entries()) {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${at + 1} 0 obj\n`), Buffer.from(object), Buffer.from("\nendobj\n")]);
    chunks.push(chunk);
    length += chunk.length;
  }
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  const path = join(dir, "scanned-book.pdf");
  await writeFile(path, Buffer.concat(chunks));
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(Buffer.concat(chunks)), verbosity: 0 });
  const render = vi.spyOn(Object.getPrototypeOf(await (await task.promise).getPage(1)), "render");
  try {
    await task.destroy();
    await expect(parsePdf(path, { ocr: false })).rejects.toMatchObject({
      code: "scanned",
      message: expect.stringMatching(/^This PDF has no usable text layer: only 0 of 10 pages contain text \(0\.0 characters per page on average\)\./),
    });
    expect(render).not.toHaveBeenCalled();
  } finally {
    render.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

it.skipIf(!hasTesseract)("recovers actual scanned image text with local OCR and retains its original page", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deepread-scan-"));
  try {
    const path = join(dir, "scan.pdf");
    await writeFile(path, scannedPdf());
    const book = await parsePdf(path, { pageTimeoutMs: 20_000 });
    const blocks = book.chapters.flatMap((c) => c.blocks);
    const text = blocks.filter((b) => b.type !== "image").map((b) => b.text).join(" ");
    expect(text).toContain("The scanned page has readable words inside an image.");
    expect(text).toContain("Every paragraph should remain searchable and selectable.");
    expect(text).not.toMatch(/MARGIN|EDITION/i);
    expect(blocks.at(-1)).toMatchObject({ type: "image", text: "", image: { alt: "Original scanned page 1" } });
    expect(book.warnings.some((w) => w.includes("Recovered text with local OCR"))).toBe(true);
    expect(book.warnings.some((w) => w.includes("content is missing"))).toBe(false);
    await expect(parsePdf(path, { ocr: false })).rejects.toMatchObject({ code: "scanned", message: expect.stringContaining("Install Tesseract") });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);


it.skipIf(!hasTesseract)("recovers visible text when the PDF font character map is garbled", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deepread-garbled-"));
  try {
    const path = join(dir, "garbled.pdf");
    const content = [
      draw("This visible paragraph uses a broken character map.", 60, 700, "F1", 18),
      draw("Local recognition recovers the words from the page.", 60, 674, "F1", 18),
      draw("The original picture stays available for comparison.", 60, 648, "F1", 18),
    ].join("\n");
    await writeFile(path, layoutPdf(content, true));
    const book = await parsePdf(path, { pageTimeoutMs: 20_000 });
    const text = book.chapters.flatMap((c) => c.blocks).map((b) => b.text).join(" ");
    expect(book.diagnostics.pages[0]).toMatchObject({ source: "ocr", flags: expect.arrayContaining(["garbled-native"]) });
    expect(text).toContain("This visible paragraph uses a broken character map.");
    expect(text).toContain("Local recognition recovers the words from the page.");
    expect(book.warnings.some((w) => w.includes("Recovered text with local OCR"))).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);


it.skipIf(!hasTesseract)("makes embedded image text selectable beside its figure in an illustrated PDF", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deepread-illustrated-"));
  try {
    const path = join(dir, "illustrated.pdf");
    await writeFile(path, scannedPdf(true));
    const book = await parsePdf(path, { pageTimeoutMs: 20_000 });
    const blocks = book.chapters.flatMap((c) => c.blocks);
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "image", "paragraph", "paragraph"]);
    expect(blocks[1]?.image?.ocrText).toContain("The scanned page has readable words inside an image.");
    expect(blocks[2]).toMatchObject({ format: "figure-text", text: expect.stringContaining("Every paragraph should remain searchable and selectable.") });
    expect(blocks[3]?.text).toBe("The native paragraph after the picture remains readable.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);


it.skipIf(!hasTesseract)("retains raster figure labels when its chart title also has native PDF text", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deepread-mixed-figure-"));
  try {
    const path = join(dir, "mixed-figure.pdf");
    await writeFile(path, scannedPdf(true, true));
    const book = await parsePdf(path, { pageTimeoutMs: 20_000 });
    const blocks = book.chapters.flatMap((c) => c.blocks);
    expect(blocks.find((b) => b.format === "figure-text")?.text).toContain("Every paragraph should remain searchable and selectable.");
    expect(blocks.some((b) => b.type === "paragraph" && b.text === "Readable chart title")).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
