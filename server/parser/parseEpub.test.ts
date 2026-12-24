import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { Hono } from "hono";
import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../app-env.ts";
import { createLibrary } from "../library.ts";
import { booksRoutes } from "../routes-books.ts";
import type { Block, BookDetail, Chapter, ParsedBook } from "../../shared/types.ts";
import { parseEpub, parseEpubIsolated } from "./parseEpub.mjs";
import type { EpubParsedBook, ParseOptions } from "./parseEpub.mjs";

type FixtureEntry = {
  name: string;
  data?: string | Uint8Array;
  declaredSize?: number;
  encrypted?: boolean;
  symlink?: boolean;
  stored?: boolean;
};

function archive(entries: FixtureEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = Buffer.from(entry.data ?? "");
    const compressed = entry.stored ? raw : deflateRawSync(raw, { level: 9 });
    const size = entry.declaredSize ?? raw.length;
    const flags = (entry.encrypted ? 1 : 0) | 0x800;
    const method = entry.stored ? 0 : 8;
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(entry.symlink ? (0o120777 << 16) >>> 0 : 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const central = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, central, end]);
}

const container = `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;

type Item = { id: string; href: string; type?: string; properties?: string };

function packageXml({ items, spine, metadata = "", toc = "ncx", version = "3.0" }: {
  items: Item[];
  spine: Array<string | { id: string; linear?: boolean }>;
  metadata?: string;
  toc?: string;
  version?: string;
}): string {
  const manifest = items.map((item) => `<item id="${item.id}" href="${item.href}" media-type="${item.type ?? "application/xhtml+xml"}"${item.properties ? ` properties="${item.properties}"` : ""}/>`).join("");
  const itemrefs = spine.map((item) => {
    const value = typeof item === "string" ? { id: item } : item;
    return `<itemref idref="${value.id}"${value.linear === false ? ` linear="no"` : ""}/>`;
  }).join("");
  return `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="${version}" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">fixture</dc:identifier><dc:title>Fixture Book</dc:title><dc:creator>Ada Writer</dc:creator><dc:language>en-GB</dc:language>${metadata}</metadata><manifest>${manifest}</manifest><spine toc="${toc}">${itemrefs}</spine></package>`;
}

function xhtml(body: string, title = "Document"): string {
  return `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${title}</title></head><body>${body}</body></html>`;
}

function nav(body: string): string {
  return xhtml(`<nav epub:type="toc"><ol>${body}</ol></nav>`, "Contents");
}

function ncx(body: string): string {
  return `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head/><docTitle><text>Fixture Book</text></docTitle><navMap>${body}</navMap></ncx>`;
}

function epub(entries: FixtureEntry[]): Buffer {
  return archive([
    { name: "mimetype", data: "application/epub+zip", stored: true },
    { name: "META-INF/container.xml", data: container },
    ...entries,
  ]);
}

async function read(entries: FixtureEntry[], options: ParseOptions = {}, isolated = false): Promise<EpubParsedBook> {
  const dir = await mkdtemp(join(tmpdir(), "deepread-epub-fixture-"));
  try {
    const path = join(dir, "fixture.epub");
    await writeFile(path, epub(entries));
    return await (isolated ? parseEpubIsolated(path, options) : parseEpub(path, options));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function expectCode(entries: FixtureEntry[], code: string): Promise<void> {
  await expect(read(entries)).rejects.toMatchObject({ name: "EpubParseError", code });
}

function blockOf(book: ParsedBook, predicate: (block: Block) => boolean): Block {
  const block = book.chapters.flatMap((chapter) => chapter.blocks).find(predicate);
  expect(block).toBeDefined();
  return block!;
}

const chapterItems = [
  { id: "nav", href: "nav.xhtml", properties: "nav" },
  { id: "c1", href: "c1.xhtml" },
  { id: "c2", href: "c2.xhtml" },
];

describe("parseEpub", () => {
  it("reads metadata, spine order, inline styles, lists and code with exact offsets", async () => {
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: chapterItems, spine: ["c1", "c2"] }) },
      { name: "OEBPS/nav.xhtml", data: nav('<li><a href="c1.xhtml">Opening</a></li><li><a href="c2.xhtml">Next</a></li>') },
      { name: "OEBPS/c1.xhtml", data: xhtml('<h1>Opening</h1><p>Alpha <strong>bold &amp; <em>both</em></strong> <u>under</u> <code>x &lt; y</code>.</p>') },
      { name: "OEBPS/c2.xhtml", data: xhtml('<h1>Next</h1><ol start="2"><li>Two</li><li value="4">Four</li></ol><pre><code>if (a &lt; b) {\n  go();\n}</code></pre>') },
    ]);

    expect(book).toMatchObject({ title: "Fixture Book", author: "Ada Writer", language: "en-GB", pageCount: 2 });
    expect(book.chapters.map((chapter) => [chapter.title, chapter.startPage, chapter.endPage])).toEqual([["Opening", 1, 1], ["Next", 2, 2]]);
    const paragraph = blockOf(book, (block) => block.text.startsWith("Alpha"));
    expect(paragraph.text).toBe("Alpha bold & both under x < y.");
    const styleAt = (text: string) => paragraph.runs?.filter((run) => run.start <= paragraph.text.indexOf(text) && run.end >= paragraph.text.indexOf(text) + text.length);
    expect(styleAt("bold & both")?.some((run) => run.bold)).toBe(true);
    expect(styleAt("both")?.some((run) => run.italic)).toBe(true);
    expect(styleAt("under")?.some((run) => run.underline)).toBe(true);
    expect(styleAt("x < y")?.some((run) => run.fontFamily === "monospace")).toBe(true);
    expect(book.chapters[1]?.blocks.filter((block) => block.format === "list-item").map((block) => block.text)).toEqual(["2. Two", "4. Four"]);
    expect(blockOf(book, (block) => block.type === "code").text).toBe("if (a < b) {\n  go();\n}");
    for (const [index, chapter] of book.chapters.entries()) {
      expect(chapter.id).toBe(`c${index + 1}`);
      expect(chapter.blocks.every((block) => block.page === index + 1)).toBe(true);
    }
  });

  it("returns the same book through the isolated worker", async () => {
    const entries: FixtureEntry[] = [
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml("<h1>Only</h1><p>Worker text.</p>") },
    ];
    const direct = await read(entries);
    const isolated = await read(entries, { hardTimeoutMs: 10_000 }, true);
    expect({ ...isolated, epubCover: undefined }).toEqual({ ...direct, epubCover: undefined });
  });

  it("splits a spine file at nested navigation targets", async () => {
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "nav", href: "nav.xhtml", properties: "nav" }, { id: "all", href: "all.xhtml" }], spine: ["all"] }) },
      { name: "OEBPS/nav.xhtml", data: nav('<li><a href="all.xhtml#one">Part One</a><ol><li><a href="all.xhtml#two">Nested Two</a></li></ol></li>') },
      { name: "OEBPS/all.xhtml", data: xhtml('<section id="one"><h1>Part One</h1><p>First text.</p></section><section id="two"><h2>Nested Two</h2><p>Second text.</p></section>') },
    ]);
    expect(book.chapters.map((chapter) => chapter.title)).toEqual(["Part One", "Nested Two"]);
    expect(book.chapters[1]?.blocks[0]).toMatchObject({ type: "heading", level: 2, page: 2 });
  });

  it("uses TOC titles, ignores the page list and classifies chapters from separate landmarks", async () => {
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: chapterItems, spine: ["c1", "c2"] }) },
      { name: "OEBPS/nav.xhtml", data: xhtml('<nav epub:type="landmarks"><a epub:type="preface" href="c1.xhtml">Introduction</a></nav><nav epub:type="toc"><a href="c1.xhtml">Opening remarks</a><a href="c2.xhtml">Body</a></nav><nav epub:type="page-list"><a href="c1.xhtml#p2">ii</a></nav>') },
      { name: "OEBPS/c1.xhtml", data: xhtml('<p>Foreword.</p><p id="p2">Second page.</p>') },
      { name: "OEBPS/c2.xhtml", data: xhtml("<p>Chapter text.</p>") },
    ]);
    expect(book.chapters.map(({ title, kind }) => [title, kind])).toEqual([["Opening remarks", "front"], ["Body", "body"]]);
  });

  it("sets Project Gutenberg's header and licence pages apart, so a book opens on its own text", async () => {
    const header = "<h2>The Project Gutenberg eBook of Emma</h2><p>This ebook is for the use of anyone anywhere in the United States.</p><p>*** START OF THE PROJECT GUTENBERG EBOOK EMMA ***</p>";
    const text = `<p>${"Emma Woodhouse, handsome, clever, and rich. ".repeat(30)}</p>`;
    const kinds = async (first: string) => {
      const book = await read([
        { name: "OEBPS/content.opf", data: packageXml({ items: [...chapterItems, { id: "c3", href: "c3.xhtml" }], spine: ["c1", "c2", "c3"] }) },
        { name: "OEBPS/nav.xhtml", data: nav('<li><a href="c1.xhtml">Emma</a></li><li><a href="c2.xhtml">Volume I</a></li><li><a href="c3.xhtml">THE FULL PROJECT GUTENBERG™ LICENSE</a></li>') },
        { name: "OEBPS/c1.xhtml", data: xhtml(first) },
        { name: "OEBPS/c2.xhtml", data: xhtml(text) },
        { name: "OEBPS/c3.xhtml", data: xhtml("<p>Please read this before you distribute or use this work.</p>") },
      ]);
      return book.chapters.map((chapter) => chapter.kind);
    };
    expect(await kinds(`${header}<p>There is an illustrated edition of this title.</p>`)).toEqual(["front", "body", "back"]);
    expect(await kinds(`${header}${text}`)).toEqual(["body", "body", "back"]);
  });

  it("preserves a list item starting with inline markup and links a cross-file note with its own paragraph id", async () => {
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: chapterItems, spine: ["c1", "c2"] }) },
      { name: "OEBPS/nav.xhtml", data: nav('<li><a href="c1.xhtml">Body</a></li><li><a href="c2.xhtml">Notes</a></li>') },
      { name: "OEBPS/c1.xhtml", data: xhtml('<ol><li><b>🪶</b> claim <a epub:type="noteref" href="c2.xhtml#n">[1]</a>.</li></ol>') },
      { name: "OEBPS/c2.xhtml", data: xhtml('<ol><li id="n" epub:type="footnote"><p id="inside">A note.</p></li></ol>') },
    ]);
    const [item] = book.chapters[0]!.blocks;
    const [note] = book.chapters[1]!.blocks;
    expect(item!.text).toBe("1. 🪶 claim [1].");
    expect(note!.format).toBe("footnote");
    const start = item!.text.indexOf("[1]");
    expect(item!.noteRefs).toEqual([{ start, end: start + 3, target: note!.id }]);
  });

  it("recognizes fixed-layout spine overrides", async () => {
    const opf = packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] });
    await expectCode([
      { name: "OEBPS/content.opf", data: opf.replace('<itemref idref="c1"', '<itemref properties="rendition:layout-pre-paginated" idref="c1"') },
      { name: "OEBPS/c1.xhtml", data: xhtml("<p>Fixed.</p>") },
    ], "fixed_layout");
  });

  it("reads EPUB 2 NCX titles and merges tiny untitled spine fragments", async () => {
    const items = [{ id: "ncx", href: "toc.ncx", type: "application/x-dtbncx+xml" }, { id: "one", href: "one.xhtml" }, { id: "tiny", href: "tiny.xhtml" }, { id: "two", href: "two.xhtml" }];
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ version: "2.0", items, spine: ["one", "tiny", "two"] }) },
      { name: "OEBPS/toc.ncx", data: ncx('<navPoint id="p1"><navLabel><text>One</text></navLabel><content src="one.xhtml"/><navPoint id="p2"><navLabel><text>Two</text></navLabel><content src="two.xhtml"/></navPoint></navPoint>') },
      { name: "OEBPS/one.xhtml", data: xhtml("<h1>One</h1><p>First chapter.</p>") },
      { name: "OEBPS/tiny.xhtml", data: xhtml("<p>A tiny continuation.</p>") },
      { name: "OEBPS/two.xhtml", data: xhtml("<h1>Two</h1><p>Second chapter.</p>") },
    ]);
    expect(book.chapters.map((chapter) => chapter.title)).toEqual(["One", "Two"]);
    expect(book.chapters[0]?.blocks.some((block) => block.text === "A tiny continuation.")).toBe(true);
  });

  it("keeps short spine documents with their own headings as chapters", async () => {
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: chapterItems.slice(1), spine: ["c1", "c2"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml("<h1>First poem</h1><p>A line.</p>") },
      { name: "OEBPS/c2.xhtml", data: xhtml("<h1>Second poem</h1><p>Another line.</p>") },
    ]);
    expect(book.chapters.map(({ title }) => title)).toEqual(["First poem", "Second poem"]);
  });

  it("requires an EPUB package and reads publication metadata from Dublin Core elements", async () => {
    const items = [{ id: "c1", href: "c1.xhtml" }];
    const opf = packageXml({ items, spine: ["c1"], metadata: '<other:creator xmlns:other="urn:vendor">Index provider</other:creator>' });
    const chapter = { name: "OEBPS/c1.xhtml", data: xhtml("<p>Text.</p>") };
    const book = await read([{ name: "OEBPS/content.opf", data: opf }, chapter]);
    expect(book.author).toBe("Ada Writer");
    await expectCode([{ name: "OEBPS/content.opf", data: opf.replace("http://www.idpf.org/2007/opf", "urn:another-format") }, chapter], "invalid_epub");
  });

  it("builds semantic tables and keeps cell emphasis and note offsets", async () => {
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml('<h1>Table</h1><table><caption>Values</caption><tr><th>A</th><th><strong>B</strong></th></tr><tr><td>C</td><td>D<a epub:type="noteref" href="#n">1</a></td></tr></table><aside epub:type="footnote" id="n">Note.</aside>') },
    ]);
    const table = blockOf(book, (block) => block.type === "table");
    expect(table.rows).toEqual([["A", "B"], ["C", "D1"]]);
    expect(table.text).toBe("A\tB\nC\tD1");
    const note = blockOf(book, (block) => block.format === "footnote");
    expect(table.noteRefs).toEqual([{ start: 7, end: 8, target: note.id }]);
    expect(table.runs).toContainEqual({ start: 2, end: 3, bold: true });
    expect(blockOf(book, (block) => block.format === "caption").text).toBe("Values");
  });

  it("normalizes figures to PNG and returns an EPUB cover", async () => {
    const canvas = createCanvas(2, 3);
    canvas.getContext("2d").fillStyle = "#c00";
    canvas.getContext("2d").fillRect(0, 0, 2, 3);
    const png = new Uint8Array(await canvas.encode("png"));
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "text/c1.xhtml" }, { id: "pic", href: "images/pic.png", type: "image/png", properties: "cover-image" }], spine: ["c1"] }) },
      { name: "OEBPS/text/c1.xhtml", data: xhtml('<h1>Picture</h1><figure><img src="../images/pic.png" alt="Red cover" style="float: right"/><figcaption>A red plate.</figcaption></figure><p>After.</p>') },
      { name: "OEBPS/images/pic.png", data: png },
    ]);
    const image = blockOf(book, (block) => block.type === "image");
    expect(image.image).toMatchObject({ width: 2, height: 3, alt: "Red cover", layout: "float-right" });
    expect(image.image?.src.startsWith("data:image/png;base64,iVBOR")).toBe(true);
    expect(blockOf(book, (block) => block.format === "caption").text).toBe("A red plate.");
    expect(book.epubCover?.type).toMatch(/^image\/(?:webp|jpeg)$/);
    expect(book.epubCover?.data.byteLength).toBeGreaterThan(20);
  });

  it("links note markers to footnote blocks without removing marker text", async () => {
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml('<h1>Notes</h1><p>Claim<a epub:type="noteref" href="#n1"><sup>1</sup></a>.</p><aside epub:type="footnote" id="n1"><p>Note text.</p></aside>') },
    ]);
    const note = blockOf(book, (block) => block.format === "footnote");
    const paragraph = blockOf(book, (block) => block.text === "Claim1.");
    expect(paragraph.noteRefs).toEqual([{ start: 5, end: 6, target: note.id }]);
    expect(note.text).toBe("Note text.");
  });

  it("includes a referenced non-linear footnote once without importing unrelated notes", async () => {
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: chapterItems, spine: ["c1", { id: "c2", linear: false }] }) },
      { name: "OEBPS/nav.xhtml", data: nav('<li><a href="c1.xhtml">Body</a></li>') },
      { name: "OEBPS/c1.xhtml", data: xhtml('<p>One<a epub:type="noteref" href="c2.xhtml#n">1</a> and two<a epub:type="noteref" href="c2.xhtml#n">1</a>.</p>') },
      { name: "OEBPS/c2.xhtml", data: xhtml('<aside epub:type="footnote" id="n"><p>A note.</p></aside><aside epub:type="footnote" id="other">An unrelated note.</aside>') },
    ]);
    expect(book.chapters).toHaveLength(1);
    const blocks = book.chapters[0]!.blocks;
    expect(blocks.map((block) => block.text)).toEqual(["One1 and two1.", "A note."]);
    expect(blocks[0]?.noteRefs?.map((ref) => ref.target)).toEqual([blocks[1]!.id, blocks[1]!.id]);
  });

  it("reads a GIF poster and keeps a cover when its spine has no figures", async () => {
    const gif = await createCanvas(2, 3).encode("gif");
    const items = [{ id: "body", href: "c.xhtml" }, { id: "cover", href: "c.gif", type: "image/gif", properties: "cover-image" }];
    const entries = [
      { name: "OEBPS/content.opf", data: packageXml({ items, spine: ["body"] }) },
      { name: "OEBPS/c.gif", data: gif },
    ];
    const picture = await read([...entries, { name: "OEBPS/c.xhtml", data: xhtml('<p>Words.</p><img src="c.gif"/>') }]);
    expect(picture.chapters[0]?.blocks[1]?.image?.src).toMatch(/^data:image\/png;base64,/);
    const coverOnly = await read([...entries, { name: "OEBPS/c.xhtml", data: xhtml("<p>Words.</p>") }]);
    expect(coverOnly.epubCover?.data.length).toBeGreaterThan(20);
  });

  it("applies the XML, image and pixel limits before decoding", async () => {
    const opf = { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) };
    const chapter = { name: "OEBPS/c1.xhtml", data: xhtml('<p>Still readable.</p><img src="pic.png"/>') };
    await expectCode([opf, { ...chapter, declaredSize: 8 * 1024 * 1024 + 1 }], "too_large");
    await expectCode([opf, chapter, { name: "OEBPS/pic.png", declaredSize: 32 * 1024 * 1024 + 1 }], "too_large");
    const header = Buffer.from(await createCanvas(1, 1).encode("png"));
    header.writeUInt32BE(5001, 16);
    header.writeUInt32BE(5000, 20);
    const book = await read([opf, chapter, { name: "OEBPS/pic.png", data: header }]);
    expect(book.warnings.join(" ")).toContain("25 million pixels");
    expect(book.chapters[0]?.blocks).toHaveLength(1);
  });

  it("reads UTF-16 XHTML and keeps separate paragraphs within a table cell legible", async () => {
    const content = xhtml("<table><tr><td><p>First</p><p>Second</p></td></tr></table>");
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: Buffer.from("\ufeff" + content, "utf16le") },
    ]);
    expect(book.chapters[0]?.blocks.map(({ type, text }) => [type, text])).toEqual([["table", "First Second"]]);
  });

  it("splits at empty anchors and headings inside a named section", async () => {
    const book = await read([
      { name: "OEBPS/content.opf", data: packageXml({ items: chapterItems, spine: ["c1"] }) },
      { name: "OEBPS/nav.xhtml", data: nav('<li><a href="c1.xhtml#first">Opening</a></li><li><a href="c1.xhtml#second">Middle</a></li><li><a href="c1.xhtml#third">End</a></li>') },
      { name: "OEBPS/c1.xhtml", data: xhtml('<section id="first"><h1 id="a">Alpha</h1></section><a id="second"/><h2>Beta</h2><section id="third"><h2 id="c">Gamma</h2></section>') },
    ]);
    expect(book.chapters.map(({ title, blocks }) => [title, blocks.map((block) => block.text)])).toEqual([
      ["Opening", ["Alpha"]], ["Middle", ["Beta"]], ["End", ["Gamma"]],
    ]);
  });

  it("serves an illustrated EPUB through upload, worker, storage and chapter routes", async () => {
    const bytes = await createCanvas(3, 4).encode("jpeg");
    const contents = epub([
      { name: "OEBPS/content.opf", data: packageXml({ version: "2.0", metadata: '<meta name="cover" content="pic"/>',
        items: [{ id: "c1", href: "c1.xhtml" }, { id: "pic", href: "pic.jpg", type: "image/jpeg" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml('<p>Words from the archive.</p><img src="pic.jpg" alt="Plate"/>') },
      { name: "OEBPS/pic.jpg", data: bytes },
    ]);
    const dir = await mkdtemp(join(tmpdir(), "deepread-epub-upload-"));
    try {
      const library = createLibrary(dir);
      const app = new Hono<AppEnv>();
      app.use("*", async (c, next) => { c.set("library", library); await next(); });
      const pdfOnly = async (): Promise<never> => { throw new Error("Unexpected PDF parser or renderer"); };
      app.route("/api/books", booksRoutes({ parsePdf: pdfOnly, renderCover: pdfOnly }));
      const form = new FormData();
      form.set("file", new File([new Uint8Array(contents)], "real.epub"));
      const upload = await app.request("/api/books", { method: "POST", body: form });
      expect(upload.status).toBe(201);
      const book = await upload.json() as BookDetail;
      expect(book).toMatchObject({ sourceFormat: "epub", language: "en-GB", hasCover: true });
      const base = `/api/books/${book.id}`;
      const chapter = await (await app.request(`${base}/chapters/c1`)).json() as Chapter;
      expect(chapter.blocks[0]?.text).toBe("Words from the archive.");
      const src = chapter.blocks[1]?.image?.src;
      expect(src).toMatch(/^figures\/[0-9a-f]{64}\.png$/);
      expect((await app.request(`${base}/${src}`)).headers.get("Content-Type")).toBe("image/png");
      expect((await app.request(`${base}/cover`)).status).toBe(200);
      for (const suffix of ["/pdf", "/pages/1", "/pages/1/text"]) {
        expect((await app.request(base + suffix)).status).toBe(404);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("refuses DRM but permits font-only obfuscation declarations", async () => {
    const items = [{ id: "c1", href: "c1.xhtml" }, { id: "font", href: "font.otf", type: "font/otf" }];
    const drm = '<?xml version="1.0"?><encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><EncryptedData><EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes256-cbc"/><CipherData><CipherReference URI="OEBPS/c1.xhtml"/></CipherData></EncryptedData></encryption>';
    await expectCode([
      { name: "META-INF/encryption.xml", data: drm },
      { name: "OEBPS/content.opf", data: packageXml({ items, spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml("<p>Secret.</p>") },
    ], "encrypted");

    const fonts = drm.replace("http://www.w3.org/2001/04/xmlenc#aes256-cbc", "http://www.idpf.org/2008/embedding").replace("OEBPS/c1.xhtml", "OEBPS/font.otf");
    await expectCode([
      { name: "META-INF/encryption.xml", data: fonts },
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "chapter", href: "font.otf" }], spine: ["chapter"] }) },
      { name: "OEBPS/font.otf", data: xhtml("<p>Chapter content.</p>") },
    ], "encrypted");
    const allowed = await read([
      { name: "META-INF/encryption.xml", data: fonts },
      { name: "OEBPS/content.opf", data: packageXml({ items, spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml("<p>Readable.</p>") },
      { name: "OEBPS/font.otf", data: "obfuscated" },
    ]);
    expect(allowed.chapters[0]?.blocks[0]?.text).toBe("Readable.");
    await expectCode([
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }), encrypted: true },
      { name: "OEBPS/c1.xhtml", data: xhtml("<p>Secret.</p>") },
    ], "encrypted");
  });

  it("rejects escaping, absolute and duplicate archive paths", async () => {
    const opf = { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) };
    const chapter = { name: "OEBPS/c1.xhtml", data: xhtml("<p>Text.</p>") };
    await expectCode([opf, chapter, { name: "../escape", data: "bad" }], "invalid_epub");
    await expectCode([opf, chapter, { name: "/absolute", data: "bad" }], "invalid_epub");
    await expectCode([opf, chapter, chapter], "invalid_epub");
    await expectCode([opf, chapter, { name: "empty/" }, { name: "empty/" }], "invalid_epub");
    await expectCode([opf, chapter, { name: "OEBPS/link", data: "target", symlink: true }], "invalid_epub");
  });

  it("rejects declared and streamed archive expansion beyond its budget", async () => {
    await expectCode([
      { name: "OEBPS/bomb.bin", data: "small", declaredSize: 257 * 1024 * 1024 },
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml("<p>Text.</p>") },
    ], "too_large");
  });

  it("rejects a size mismatch while reading a deflated chapter", async () => {
    await expectCode([
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml("<p>Ordinary chapter text.</p>"), declaredSize: 4 },
    ], "invalid_epub");
  });

  it("rejects entity declarations instead of expanding them", async () => {
    await expectCode([
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: '<!DOCTYPE html [<!ENTITY expanded "many words">]><html xmlns="http://www.w3.org/1999/xhtml"><body><p>&expanded;</p></body></html>' },
    ], "invalid_epub");
  });

  it("rejects excessive entry counts and XML depth", async () => {
    const opf = { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) };
    const chapter = { name: "OEBPS/c1.xhtml", data: xhtml("<p>Text.</p>") };
    const many = Array.from({ length: 10_001 }, (_, index) => ({ name: `unused/${index}`, stored: true }));
    await expectCode([opf, chapter, ...many], "too_large");
    await expectCode([opf, { name: "OEBPS/c1.xhtml", data: xhtml(`${"<div>".repeat(257)}<p>Deep.</p>${"</div>".repeat(257)}`) }], "invalid_epub");
  });

  it("recognizes the fixed-layout display option in EPUB 2", async () => {
    await expectCode([
      { name: "META-INF/com.apple.ibooks.display-options.xml", data: '<display_options><platform name="*"><option name="fixed-layout">true</option></platform></display_options>' },
      { name: "OEBPS/content.opf", data: packageXml({ version: "2.0", items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml("<p>Fixed text.</p>") },
    ], "fixed_layout");
  });

  it("gives specific fixed-layout and empty-book errors", async () => {
    const item = [{ id: "c1", href: "c1.xhtml" }];
    await expectCode([
      { name: "OEBPS/content.opf", data: packageXml({ items: item, spine: ["c1"], metadata: '<meta property="rendition:layout">pre-paginated</meta>' }) },
      { name: "OEBPS/c1.xhtml", data: xhtml("<p>Text.</p>") },
    ], "fixed_layout");
    await expectCode([
      { name: "OEBPS/content.opf", data: packageXml({ items: item, spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml("<p>   </p>") },
    ], "empty");
  });

  it("ignores active and remote content and enforces the worker deadline", async () => {
    const entries: FixtureEntry[] = [
      { name: "OEBPS/content.opf", data: packageXml({ items: [{ id: "c1", href: "c1.xhtml" }], spine: ["c1"] }) },
      { name: "OEBPS/c1.xhtml", data: xhtml('<script>bad()</script><form><p>Hidden</p></form><svg><text>Hidden</text></svg><p>Visible.</p><img src="https://example.com/remote.png" alt="Remote"/>') },
    ];
    const book = await read(entries);
    expect(book.chapters[0]?.blocks.map((block) => block.text)).toEqual(["Visible."]);
    expect(book.warnings.join(" ")).toContain("remote");
    await expect(read(entries, { hardTimeoutMs: 0 }, true)).rejects.toMatchObject({ code: "timeout" });
  });
});
