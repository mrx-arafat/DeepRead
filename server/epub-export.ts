import { promisify } from "node:util";
import { crc32, deflateRaw } from "node:zlib";
import type { Block, Chapter, ParsedBook } from "../shared/types.ts";
import { pageName } from "../shared/unread-pages.ts";
import type { CoverImage } from "./cover.ts";
import type { Library } from "./library.ts";

// The optional import fields can arrive independently of export. Older stored blocks fit the same view.
type EpubBlock = Omit<Block, "format" | "image"> & {
  format?: Block["format"] | "footnote";
  image?: NonNullable<Block["image"]> & { layout?: "full" | "float-left" | "float-right" };
  noteRefs?: { start: number; end: number; target: string }[];
};
type EpubChapter = Omit<Chapter, "blocks"> & { blocks: EpubBlock[] };
export type EpubBook = Omit<ParsedBook, "chapters"> & { chapters: EpubChapter[]; pageLabels?: Record<string, string> };
type Assets = Pick<Library, "cover" | "figure">;

const XML = '<?xml version="1.0" encoding="UTF-8"?>';
const CONTAINER = `${XML}<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
const CSS = `body { line-height: 1.45; }
img { max-width: 100%; height: auto; }
figure { margin: 1em 0; }
.float-left { float: left; max-width: 45%; margin: 0 1em 0.5em 0; }
.float-right { float: right; max-width: 45%; margin: 0 0 0.5em 1em; }
@media (max-width: 30em) { .float-left, .float-right { float: none; max-width: 100%; margin: 1em 0; } }
figcaption, .caption, .figure-text { font-size: 0.9em; }
ol.printed, ul.printed { list-style: none; padding-left: 1.5em; }
.printed li { text-indent: -1.5em; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
table { border-collapse: collapse; }
td { padding: 0.2em 0.45em; border: 1px solid; }
`;
const figurePath = /^figures\/([a-f0-9]{64}\.png)$/;
const chapterFile = (index: number) => `chapter-${index + 1}.xhtml`;
const fragment = (id: string) => "b-" + Buffer.from(id).toString("base64url");
const families = new Set(["serif", "sans-serif", "monospace"]);
const alignments = new Set(["left", "right", "center", "justify"]);

function xml(value: string): string {
  return value.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "\uFFFD")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("\r", "&#13;");
}

function xhtml(title: string, body: string): string {
  return `${XML}<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="und" lang="und"><head><title>${xml(title)}</title><link rel="stylesheet" href="book.css" type="text/css"/></head><body>${body}</body></html>`;
}

function attributes(block: EpubBlock): string {
  const css: string[] = [];
  const s = block.style;
  if (s?.align && alignments.has(s.align)) css.push(`text-align: ${s.align}`);
  if (s?.fontFamily && families.has(s.fontFamily)) css.push(`font-family: ${s.fontFamily}`);
  if (s?.fontSize !== undefined && Number.isFinite(s.fontSize)) css.push(`font-size: ${Math.min(2, Math.max(0.65, s.fontSize))}em`);
  if (s?.bold) css.push("font-weight: bold");
  if (s?.italic) css.push("font-style: italic");
  return ` id="${fragment(block.id)}"${css.length ? ` style="${css.join("; ")}"` : ""}`;
}

type Run = NonNullable<Block["runs"]>[number];

/** Split the original text at UTF-16 boundaries. A cell asks for its own slice, excluding the row and cell separators. */
function inlineText(block: EpubBlock, notes: Map<string, string>) {
  const { text } = block;
  const ranges: Run[] = [...(block.runs ?? [])];
  const links = new Map<Run, string>();
  for (const ref of block.noteRefs ?? []) {
    const href = notes.get(ref.target);
    if (href) {
      ranges.push(ref);
      links.set(ref, href);
    }
  }
  if (!ranges.length) return (start = 0, end = text.length) => xml(text.slice(start, end));
  const changes = new Map<number, Run[]>();
  const familyOrder = new Map<Run, number>();
  const boundary = (at: number) => Number.isInteger(at) && at >= 0 && at <= text.length && (text.codePointAt(at - 1) ?? 0) <= 0xffff;
  for (const run of ranges) {
    if (run.end <= run.start || !boundary(run.start) || !boundary(run.end)) continue;
    if (run.fontFamily && families.has(run.fontFamily)) familyOrder.set(run, familyOrder.size);
    for (const at of [run.start, run.end]) {
      const changed = changes.get(at);
      if (changed) changed.push(run);
      else changes.set(at, [run]);
    }
  }
  // Both cells and boundaries advance in reading order, so a long styled table is scanned once.
  const points = [...changes.keys()].sort((a, b) => a - b);
  let point = 0;
  const active = new Set<Run>();
  return (start = 0, end = text.length): string => {
    const parts: string[] = [];
    let link: string | undefined;
    for (let at = start; at < end;) {
      while (point < points.length && points[point]! <= at) {
        const offset = points[point++]!;
        for (const run of changes.get(offset)!) {
          if (run.end === offset) active.delete(run);
          else active.add(run);
        }
      }
      const next = Math.min(end, points[point] ?? end);
      let words = xml(text.slice(at, next));
      let bold = false, italic = false, underline = false;
      let familyAt = -1;
      let family: Run["fontFamily"];
      let href: string | undefined;
      for (const run of active) {
        bold ||= !!run.bold;
        italic ||= !!run.italic;
        underline ||= !!run.underline;
        const order = familyOrder.get(run);
        if (order !== undefined && order > familyAt) {
          familyAt = order;
          family = run.fontFamily;
        }
        href ??= links.get(run);
      }
      if (bold) words = `<b>${words}</b>`;
      if (italic) words = `<i>${words}</i>`;
      if (underline) words = `<u>${words}</u>`;
      if (family) words = `<span style="font-family: ${family}">${words}</span>`;
      if (href !== link) {
        if (link) parts.push("</a>");
        if (href) parts.push(`<a epub:type="noteref" role="doc-noteref" href="${href}">`);
        link = href;
      }
      parts.push(words);
      at = next;
    }
    if (link) parts.push("</a>");
    return parts.join("");
  };
}

function textBlock(block: EpubBlock, notes: Map<string, string>, pageBreak: string, tag?: string, atEnd = false): string {
  const attr = attributes(block);
  const render = inlineText(block, notes);
  if (tag) return `<${tag}${attr}>${pageBreak}${render()}</${tag}>`;
  if (block.type === "table") {
    const rows = block.rows;
    if (!rows?.length || rows.some((r) => !r.length) || rows.map((r) => r.join("\t")).join("\n") !== block.text) {
      return `${pageBreak}<pre${attr}>${render()}</pre>`;
    }
    let offset = 0;
    const body = rows.map((row) => "<tr>" + row.map((cell) => {
      const text = render(offset, offset + cell.length);
      offset += cell.length + 1;
      return `<td>${text}</td>`;
    }).join("") + "</tr>").join("");
    return `${pageBreak}<table${attr}><tbody>${body}</tbody></table>`;
  }
  if (block.type === "code") return `${pageBreak}<pre${attr}><code>${render()}</code></pre>`;
  // Apple Books takes a footnote in an <aside> off the page and shows it only where its number is pressed: a chapter of
  // notes would look empty.
  if (block.format === "footnote" && atEnd) return `${pageBreak}<p${attr} epub:type="footnote" role="doc-footnote">${render()}</p>`;
  if (block.format === "footnote") return `${pageBreak}<aside${attr} epub:type="footnote" role="doc-footnote"><p>${render()}</p></aside>`;
  const cls = block.format === "caption" || block.format === "figure-text" ? ` class="${block.format}"` : "";
  return `${pageBreak}<p${attr}${cls}>${render()}</p>`;
}

type Page = { label: string; href: string };
type Index = { notes: Map<string, string>; pages: Map<number, Page>; figures: Set<string> };

function chapterDocument(book: EpubBook, number: number, index: Index): string {
  const chapter = book.chapters[number]!;
  const { blocks } = chapter;
  const first = blocks[0];
  const titleKey = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  const repeated = first?.type === "heading" && titleKey(first.text) === titleKey(chapter.title);
  const matter = { front: "frontmatter", body: "bodymatter", back: "backmatter" }[chapter.kind ?? "body"];
  const parts = [`<section epub:type="${matter}">`];
  if (!repeated) parts.push(`<h1>${xml(chapter.title)}</h1>`);
  let list: "ol" | "ul" | undefined;
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    const { page } = block;
    let marker = "";
    if (Number.isSafeInteger(page) && page > 0 && !index.pages.has(page)) {
      const label = book.pageLabels?.[page] || `PDF page ${page}`;
      index.pages.set(page, { label, href: `${chapterFile(number)}#page-${page}` });
      marker = `<span id="page-${page}" epub:type="pagebreak" role="doc-pagebreak" aria-label="${xml(label)}" title="${xml(label)}"></span>`;
    }
    const item = block.type === "paragraph" && block.format === "list-item";
    const nextList = item ? (/^\s*\(?(?:\d+|[a-z]|[ivxlcdm]+)[.)\s]/i.test(block.text) ? "ol" : "ul") : undefined;
    if (nextList !== list) {
      if (list) parts.push(`</${list}>`);
      if (nextList) parts.push(`<${nextList} class="printed">`);
      list = nextList;
    }
    if (i === 0 && repeated && block.text !== chapter.title) {
      parts.push(`<h1${attributes(block)}>${marker}${xml(chapter.title)}</h1>`);
    } else if (block.unread) {
      parts.push(`${marker}<p${attributes(block)} class="figure-text">Page ${xml(pageName(page, book.pageLabels))} could not be read.</p>`);
    } else if (block.type === "image" && block.image) {
      const img = block.image;
      const name = figurePath.exec(img.src)?.[1];
      if (!name) {
        parts.push(`${marker}<p${attributes(block)}>${xml(img.alt)}</p>`);
        continue;
      }
      index.figures.add(name);
      const cls = img.layout === "float-left" || img.layout === "float-right" ? ` class="${img.layout}"` : "";
      const size = Number.isSafeInteger(img.width) && img.width > 0 && Number.isSafeInteger(img.height) && img.height > 0
        ? ` width="${img.width}" height="${img.height}"` : "";
      parts.push(`${marker}<figure${attributes(block)}${cls}><img src="figures/${name}" alt="${xml(img.alt)}"${size}/>`);
      const label = blocks[i + 1];
      if (label?.format === "figure-text" && label.page === page) {
        parts.push(textBlock(label, index.notes, ""));
        i++;
      } else if (img.ocrText && img.ocrText !== img.alt) {
        parts.push(`<p class="figure-text">${xml(img.ocrText)}</p>`);
      }
      const caption = blocks[i + 1];
      if (caption?.format === "caption" && caption.page === page) {
        parts.push(textBlock(caption, index.notes, "", "figcaption"));
        i++;
      }
      parts.push("</figure>");
    } else {
      const tag = list ? "li" : block.type === "heading" ? `h${repeated && i === 0 ? 1 : (block.level ?? 1) + 1}` : undefined;
      parts.push(textBlock(block, index.notes, marker, tag, matter === "backmatter"));
    }
  }
  if (list) parts.push(`</${list}>`);
  parts.push("</section>");
  return xhtml(chapter.title, parts.join("\n"));
}

function navigation(book: EpubBook, pages: Map<number, Page>): string {
  const link = (href: string, label: string) => `<li><a href="${href}">${xml(label)}</a></li>`;
  const toc = book.chapters.map((ch, i) => link(chapterFile(i), ch.title)).join("");
  const pageLinks = [...pages.values()].map((p) => link(p.href, p.label)).join("");
  return xhtml("Contents", `<nav epub:type="toc"><h1>Contents</h1><ol>${toc}</ol></nav>` +
    (pageLinks ? `<nav epub:type="page-list"><h2>Pages</h2><ol>${pageLinks}</ol></nav>` : ""));
}

function packageDocument(id: string, book: EpubBook, figures: Set<string>, cover: CoverImage | null, coverPath: string): string {
  const item = (id: string, href: string, media: string, property?: string) =>
    `<item id="${id}" href="${href}" media-type="${media}"${property ? ` properties="${property}"` : ""}/>`;
  const manifest = [
    item("nav", "nav.xhtml", "application/xhtml+xml", "nav"), item("css", "book.css", "text/css"),
    ...book.chapters.map((_, i) => item(`ch-${i}`, chapterFile(i), "application/xhtml+xml")),
    ...[...figures].map((name, i) => item(`fig-${i}`, `figures/${name}`, "image/png")),
  ];
  if (cover) manifest.push(item("cover", coverPath, cover.type, "cover-image"));
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  return `${XML}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">deepread:${xml(id)}</dc:identifier>
<dc:title>${xml(book.title)}</dc:title>${book.author ? `<dc:creator>${xml(book.author)}</dc:creator>` : ""}<dc:language>und</dc:language><meta property="dcterms:modified">${modified}</meta></metadata>
<manifest>${manifest.join("\n")}</manifest><spine>${book.chapters.map((_, i) => `<itemref idref="ch-${i}"/>`).join("")}</spine></package>`;
}

type Entry = { name: string; data: string | Uint8Array; store?: boolean };

async function* entries(library: Assets, id: string, book: EpubBook, signal: AbortSignal): AsyncGenerator<Entry> {
  yield { name: "mimetype", data: "application/epub+zip", store: true };
  yield { name: "META-INF/container.xml", data: CONTAINER };
  yield { name: "EPUB/book.css", data: CSS };
  const index: Index = { notes: new Map(), pages: new Map(), figures: new Set() };
  for (const [i, chapter] of book.chapters.entries()) {
    for (const block of chapter.blocks) {
      if (block.format === "footnote") index.notes.set(block.id, `${chapterFile(i)}#${fragment(block.id)}`);
    }
  }
  for (let i = 0; i < book.chapters.length; i++) {
    yield { name: "EPUB/" + chapterFile(i), data: chapterDocument(book, i, index) };
  }
  for (const name of index.figures) {
    const figure = await library.figure(id, name);
    signal.throwIfAborted();
    const data = await figure?.read();
    if (!data) throw new Error("A stored figure could not be read for this EPUB.");
    yield { name: "EPUB/figures/" + name, data, store: true };
  }
  const cover = await library.cover(id);
  const coverPath = cover?.type === "image/webp" ? "cover.webp" : "cover.jpg";
  if (cover) yield { name: "EPUB/" + coverPath, data: cover.data, store: true };
  yield { name: "EPUB/nav.xhtml", data: navigation(book, index.pages) };
  yield { name: "EPUB/content.opf", data: packageDocument(id, book, index.figures, cover, coverPath) };
}

const deflate = promisify(deflateRaw);
const ZIP_MAX32 = 0xffffffff;

/** Entries have known sizes. Only the current member and central directory stay in memory. */
export async function* zipEpubEntries(files: AsyncIterable<Entry>): AsyncGenerator<Uint8Array> {
  const directory: Buffer[] = [];
  let offset = 0;
  for await (const file of files) {
    const name = Buffer.from(file.name);
    const raw = typeof file.data === "string" ? Buffer.from(file.data) : file.data;
    const data = file.store ? raw : await deflate(raw, { level: 1 });
    const local = Buffer.alloc(30 + name.length);
    // Each chapter string and each stored image fits in one 32-bit member. The whole book can be larger.
    if (Math.max(data.length, raw.length) >= ZIP_MAX32) throw new Error("An EPUB member exceeds four gigabytes.");
    const wideOffset = offset >= ZIP_MAX32;
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(wideOffset ? 45 : file.store ? 10 : 20, 4);
    local.writeUInt16LE(file.store ? 0 : 8, 8);
    local.writeUInt16LE(33, 12); // January 1, 1980, the first valid ZIP date.
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    name.copy(local, 30);
    const extra = 46 + name.length;
    const record = Buffer.alloc(extra + (wideOffset ? 12 : 0));
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(wideOffset ? 45 : 20, 4);
    local.copy(record, 6, 4, 30);
    record.writeUInt32LE(Math.min(offset, ZIP_MAX32), 42);
    name.copy(record, 46);
    if (wideOffset) {
      record.writeUInt16LE(12, 30);
      record.writeUInt16LE(1, extra); // ZIP64 extra field, containing just the offset.
      record.writeUInt16LE(8, extra + 2);
      record.writeBigUInt64LE(BigInt(offset), extra + 4);
    }
    directory.push(record);
    offset += local.length + data.length;
    yield local;
    yield data;
  }
  const size = directory.reduce((sum, record) => sum + record.length, 0);
  yield* directory;
  if (directory.length >= 0xffff || size >= ZIP_MAX32 || offset >= ZIP_MAX32) {
    const end64 = Buffer.alloc(56);
    end64.writeUInt32LE(0x06064b50, 0);
    end64.writeBigUInt64LE(44n, 4);
    end64.writeUInt16LE(45, 12);
    end64.writeUInt16LE(45, 14);
    end64.writeBigUInt64LE(BigInt(directory.length), 24);
    end64.writeBigUInt64LE(BigInt(directory.length), 32);
    end64.writeBigUInt64LE(BigInt(size), 40);
    end64.writeBigUInt64LE(BigInt(offset), 48);
    yield end64;
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(offset + size), 8);
    locator.writeUInt32LE(1, 16);
    yield locator;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Math.min(directory.length, 0xffff), 8);
  end.writeUInt16LE(Math.min(directory.length, 0xffff), 10);
  end.writeUInt32LE(Math.min(size, ZIP_MAX32), 12);
  end.writeUInt32LE(Math.min(offset, ZIP_MAX32), 16);
  yield end;
}

/** Pull one ZIP chunk per read. A disconnect also closes a stream the client never started reading. */
export function epubStream(library: Assets, id: string, book: EpubBook, signal: AbortSignal, release: () => void): ReadableStream<Uint8Array> {
  const stop = new AbortController();
  const chunks = zipEpubEntries(entries(library, id, book, stop.signal));
  let onAbort: () => void;
  async function close() {
    if (stop.signal.aborted) return;
    stop.abort();
    signal.removeEventListener("abort", onAbort);
    try { await chunks.return(undefined); } finally { release(); }
  }
  return new ReadableStream({
    start(controller) {
      onAbort = () => {
        controller.error(signal.reason);
        void close();
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener("abort", onAbort, { once: true });
    },
    async pull(controller) {
      try {
        const next = await chunks.next();
        if (stop.signal.aborted) return;
        if (next.done) {
          controller.close();
          await close();
        } else controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
        await close();
      }
    },
    cancel: close,
  }, { highWaterMark: 0 });
}
