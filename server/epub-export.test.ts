import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv } from "./app-env.ts";
import type { CoverImage } from "./cover.ts";
import { zipEpubEntries } from "./epub-export.ts";
import type { EpubBook } from "./epub-export.ts";
import type { Library } from "./library.ts";
import { booksRoutes } from "./routes-books.ts";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
const name = createHash("sha256").update(png).digest("hex") + ".png";
const image = { src: `figures/${name}`, alt: 'A "map" & river', width: 1, height: 1, ocrText: "River" };
const cover: CoverImage = { type: "image/webp", data: Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA", "base64") };
const text = "😀<&abc[1]";
const fixture: EpubBook = {
  title: 'বাংলা / A "book" & more', author: "An <author>", warnings: [], pageCount: 5, pageLabels: { "1": "xii", "3": "47" },
  chapters: [
    { id: "intro", title: "Opening", kind: "front", startPage: 1, endPage: 1, blocks: [
      { id: "title", type: "heading", text: "OPENING", page: 1 },
    ] },
    { id: "main", title: "Body", startPage: 1, endPage: 4, blocks: [
      { id: "h1", type: "heading", level: 1, text: "Section", page: 1 },
      { id: "h2", type: "heading", level: 2, text: "Subsection", page: 1 },
      { id: "h3", type: "heading", level: 3, text: "Detail", page: 1 },
      { id: "rich", type: "paragraph", text, page: 3, style: { align: "right", fontFamily: "serif", fontSize: 1.2 }, runs: [
        { start: 2, end: 5, bold: true }, { start: 3, end: 6, italic: true },
        { start: 4, end: 8, underline: true, fontFamily: "monospace" },
      ], noteRefs: [{ start: 7, end: 10, target: "note 1/#" }] },
      { id: "item1", type: "paragraph", format: "list-item", text: "1. One", page: 3 },
      { id: "item2", type: "paragraph", format: "list-item", text: "2. Two", page: 4 },
      { id: "item3", type: "paragraph", format: "list-item", text: "• Three", page: 4 },
      { id: "code", type: "code", text: "  <tag>\n\t&more", page: 4 },
      { id: "table", type: "table", rows: [["A", "B&"], ["C", "D"]], text: "A\tB&\nC\tD", runs: [{ start: 2, end: 6, bold: true }], page: 4 },
      { id: "broken", type: "table", rows: [["A", "B"]], text: "A B", page: 4 },
      { id: "fig", type: "image", text: "", page: 4, image: { ...image, layout: "float-left" } },
      { id: "labels", type: "paragraph", format: "figure-text", text: "River", page: 4 },
      { id: "caption", type: "paragraph", format: "caption", text: "Figure 1. A map.", page: 4 },
    ] },
    { id: "end", title: "Notes", kind: "back", startPage: 5, endPage: 5, blocks: [
      { id: "note 1/#", type: "paragraph", format: "footnote", text: "A note.", page: 5 },
      { id: "again", type: "image", text: "", page: 5, image: { ...image, layout: "float-right" } },
    ] },
  ],
};

function server(book = fixture, currentCover: CoverImage | null = cover) {
  const read = vi.fn(async (): Promise<Uint8Array<ArrayBuffer> | null> => png);
  const library = {
    book: vi.fn(async () => book),
    cover: vi.fn(async () => currentCover),
    figure: vi.fn(async (id: string, file: string) => file === name && id === "test-book" ? { read } : null),
  };
  const app = new Hono<AppEnv>();
  app.use("*", (c, next) => { c.set("library", library as unknown as Library); return next(); });
  app.route("/api/books", booksRoutes({ parsePdf: vi.fn(), renderCover: vi.fn() }));
  return { get: (init?: RequestInit) => app.request("/api/books/test-book/export.epub", init), library, read };
}

type Element = { tag: string; attr: Record<string, string>; text: string; children: Element[] };
type Archive = { docs: Record<string, Element>; assets: Record<string, string> };

// Python's standard library reads the ZIP directory, checks CRCs and parses XML namespaces independently of the writer.
function reopen(bytes: Buffer): Archive {
  const result = execFileSync("python3", ["-c", `
import base64, io, json, sys, zipfile
from xml.etree import ElementTree as ET
def node(e):
    return dict(tag=e.tag, attr=e.attrib, text="".join(e.itertext()), children=[node(child) for child in e])
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as z:
    assert len(z.namelist()) == len(set(z.namelist()))
    docs, assets = {}, {}
    for name in z.namelist():
        raw = z.read(name)
        if name.endswith((".xml", ".opf", ".xhtml")):
            docs[name] = node(ET.fromstring(raw))
        else:
            assets[name] = base64.b64encode(raw).decode("ascii")
    print(json.dumps(dict(docs=docs, assets=assets)))
`], { input: bytes, encoding: "utf8" });
  return JSON.parse(result) as Archive;
}

function elements(root: Element, tag?: string): Element[] {
  const descendants = root.children.flatMap((e) => elements(e, tag));
  return !tag || root.tag.endsWith("}" + tag) ? [root, ...descendants] : descendants;
}

const epubType = "{http://www.idpf.org/2007/ops}type";

describe("owner EPUB export", () => {
  it("packages the spine, navigation, styles, cover and figures with working offline links", async () => {
    const { get, read, library } = server();
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/epub+zip");
    expect(response.headers.get("Content-Disposition")).toMatch(/^attachment; filename="[^"/\\]+\.epub"/);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(bytes.readUInt16LE(8)).toBe(0);
    expect(bytes.readUInt16LE(26)).toBe(8);
    expect(bytes.readUInt16LE(28)).toBe(0);
    expect(bytes.subarray(30, 58).toString()).toBe("mimetypeapplication/epub+zip");

    const { docs, assets } = reopen(bytes);
    const opfPath = elements(docs["META-INF/container.xml"]!, "rootfile")[0]!.attr["full-path"]!;
    const opf = docs[opfPath]!;
    expect(opf.tag).toBe("{http://www.idpf.org/2007/opf}package");
    expect(opf.attr.version).toBe("3.0");
    expect(elements(opf, "identifier")[0]!.attr.id).toBe(opf.attr["unique-identifier"]);
    expect(elements(opf, "identifier")[0]!.text).toContain("test-book");
    expect(elements(opf, "title")[0]!.text).toBe(fixture.title);
    expect(elements(opf, "creator")[0]!.text).toBe(fixture.author);
    expect(elements(opf, "language")[0]!.text).toBe("und");
    expect(elements(opf, "meta").find((e) => e.attr.property === "dcterms:modified")?.text).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

    const pathOf = (href: string) => posix.join(posix.dirname(opfPath), href);
    const items = elements(opf, "item");
    const hrefs = Object.fromEntries(items.map((i) => [i.attr.id, pathOf(i.attr.href!)]));
    const files = Object.keys({ ...docs, ...assets });
    expect(Object.values(hrefs).sort()).toEqual(files.filter((p) => !["mimetype", "META-INF/container.xml", opfPath].includes(p)).sort());
    const spine = elements(opf, "itemref").map((i) => docs[hrefs[i.attr.idref!]!]!);
    expect(spine.map((d) => elements(d, "h1")[0]!.text)).toEqual(["Opening", "Body", "Notes"]);
    expect(spine.map((d) => elements(d).find((e) => e.attr[epubType]?.endsWith("matter"))?.attr[epubType])).toEqual(["frontmatter", "bodymatter", "backmatter"]);
    expect(elements(spine[0]!, "h2")).toHaveLength(0);
    const nav = docs[pathOf(items.find((i) => i.attr.properties === "nav")!.attr.href!)]!;
    const navLinks = (kind: string) => elements(elements(nav, "nav").find((n) => n.attr[epubType] === kind)!, "a");
    expect(navLinks("toc").map((e) => e.text)).toEqual(["Opening", "Body", "Notes"]);
    expect(navLinks("page-list").map((e) => e.text)).toEqual(["xii", "47", "PDF page 4", "PDF page 5"]);
    for (const [path, doc] of Object.entries(docs).filter(([p]) => p.endsWith(".xhtml"))) {
      expect(doc.tag).toBe("{http://www.w3.org/1999/xhtml}html");
      const ids = elements(doc).map((e) => e.attr.id).filter(Boolean);
      expect(new Set(ids).size).toBe(ids.length);
      for (const el of elements(doc)) {
        const link = el.attr.href ?? el.attr.src;
        if (!link) continue;
        const [file, fragment] = link.split("#");
        const target = file ? posix.join(posix.dirname(path), file) : path;
        expect(Object.values(hrefs)).toContain(target);
        if (fragment) expect(elements(docs[target]!).some((e) => e.attr.id === decodeURIComponent(fragment))).toBe(true);
      }
    }
    const pngs = items.filter((i) => i.attr["media-type"] === "image/png");
    expect(pngs).toHaveLength(1);
    expect(assets[pathOf(pngs[0]!.attr.href!)]).toBe(png.toString("base64"));
    expect(assets[pathOf(items.find((i) => i.attr.properties === "cover-image")!.attr.href!)]).toBe(Buffer.from(cover.data).toString("base64"));
    expect(library.figure).toHaveBeenCalledExactlyOnceWith("test-book", name);
    expect(read).toHaveBeenCalledTimes(1);
    const css = Buffer.from(assets[pathOf(items.find((i) => i.attr["media-type"] === "text/css")!.attr.href!)]!, "base64").toString();
    expect(css).toMatch(/list-style(?:-type)?:\s*none/);
    expect(css).toMatch(/float:\s*left/);
    expect(css).toMatch(/float:\s*right/);
  });

  it("preserves the exact styled text, lists, tables, figures and footnote markers", async () => {
    const response = await server().get();
    expect(response.status).toBe(200);
    const { docs } = reopen(Buffer.from(await response.arrayBuffer()));
    const chapter = (title: string) => Object.values(docs).find((d) => elements(d, "h1")[0]?.text === title)!;
    const body = chapter("Body");
    const back = chapter("Notes");
    expect(["h2", "h3", "h4"].map((t) => elements(body, t)[0]!.text)).toEqual(["Section", "Subsection", "Detail"]);
    const para = elements(body, "p").find((e) => e.text === text)!;
    expect(para.attr.style).toMatch(/text-align:\s*right/);
    expect(para.attr.style).toMatch(/font-size:\s*1.2em/);
    expect(para.attr.style).toMatch(/font-family:\s*serif/);
    expect(elements(para, "b").map((e) => e.text).join("")).toBe("<&a");
    expect(elements(para, "i").map((e) => e.text).join("")).toBe("&ab");
    expect(elements(para, "u").map((e) => e.text).join("")).toBe("abc[");
    expect(elements(para, "span").filter((e) => e.attr.style?.includes("monospace")).map((e) => e.text).join("")).toBe("abc[");
    const refs = elements(para, "a");
    expect(refs.map((e) => e.text)).toEqual(["[1]"]);
    expect(refs[0]!.attr[epubType]).toBe("noteref");
    const note = elements(back).find((e) => e.attr[epubType] === "footnote")!;
    expect(note.text).toBe("A note.");
    expect(elements(back, "aside")).toEqual([]); // readers that hide footnotes would show an empty chapter
    expect(decodeURIComponent(refs[0]!.attr.href!.split("#")[1]!)).toBe(note.attr.id);
    expect(elements(elements(body, "ol")[0]!, "li").map((e) => e.text)).toEqual(["1. One", "2. Two"]);
    expect(elements(elements(body, "ul")[0]!, "li")[0]!.text).toBe("• Three");
    expect(elements(body, "code")[0]!.text).toBe("  <tag>\n\t&more");
    expect(elements(body, "tr").map((r) => elements(r, "td").map((e) => e.text))).toEqual([["A", "B&"], ["C", "D"]]);
    expect(elements(elements(body, "table")[0]!, "b").map((e) => e.text).join("")).toBe("B&C");
    expect(elements(body, "pre").some((e) => e.text === "A B")).toBe(true);
    const figure = elements(body, "figure")[0]!;
    expect(figure.attr.class).toContain("float-left");
    expect(elements(back, "figure")[0]!.attr.class).toContain("float-right");
    expect(elements(figure, "img")[0]!.attr.alt).toBe(image.alt);
    expect(elements(figure, "figcaption")[0]!.text).toContain("Figure 1. A map.");
    expect(body.text.match(/River/g)).toHaveLength(1);
  });

  it("says which page is missing where its words would stand", async () => {
    const holed: EpubBook = { title: "Holed", author: null, warnings: [], pageCount: 9, pageLabels: { 2: "xii" }, chapters: [
      { id: "c1", title: "One", startPage: 1, endPage: 3, blocks: [
        { id: "a", type: "paragraph", text: "Before it.", page: 1 },
        { id: "b", type: "image", text: "", page: 2, unread: true },
        { id: "c", type: "paragraph", text: "After it.", page: 3 },
      ] },
    ] };
    const { docs } = reopen(Buffer.from(await (await server(holed, null).get()).arrayBuffer()));
    const paragraphs = Object.values(docs).flatMap((doc) => elements(doc, "p")).map((e) => e.text);
    expect(paragraphs).toEqual(["Before it.", "Page xii could not be read.", "After it."]);
  });

  it("exports older books with plain paragraphs, missing author and no cover", async () => {
    const old: EpubBook = { title: "Old", author: null, warnings: [], pageCount: 9, chapters: [
      { id: "c1", title: "序章", startPage: 9, endPage: 9, blocks: [
        { id: "h", type: "heading", text: "春", page: 9 },
        { id: "p", type: "paragraph", text: "plain\u0001words", page: 9 },
      ] },
    ] };
    const response = await server(old, null).get();
    expect(response.status).toBe(200);
    const { docs } = reopen(Buffer.from(await response.arrayBuffer()));
    const all = Object.values(docs).flatMap((d) => elements(d));
    expect(all.some((e) => e.attr.properties === "cover-image")).toBe(false);
    expect(all.some((e) => e.tag.endsWith("}h2") && e.text === "春")).toBe(true);
    expect(all.some((e) => e.tag.endsWith("}p") && /plain.*words/.test(e.text))).toBe(true);
    expect(all.some((e) => e.tag.endsWith("}a") && e.text === "PDF page 9")).toBe(true);
  });

  it("keeps the original Unicode filename and removes filename separators and controls", async () => {
    const book = { ...fixture, title: 'বাংলা / My "Title"\r\n\uD800' };
    const response = await server(book, null).get({ method: "HEAD" });
    expect(response.status).toBe(200);
    const disposition = response.headers.get("Content-Disposition")!;
    const encoded = disposition.split("filename*=UTF-8''")[1]!;
    expect(decodeURIComponent(encoded)).toBe("বাংলা My Title.epub");
  });

  it("keeps unlinked text intact and ignores unrecognized fields in saved style runs", async () => {
    const run = { start: 0, end: 6, href: "unrecognized", bold: true, fontFamily: "serif" as const };
    const book: EpubBook = { ...fixture, chapters: [{
      id: "c", title: "Words", startPage: 1, endPage: 1, blocks: [
        { id: "b", type: "paragraph", text: "Sample", runs: [{ start: 1, end: 5, fontFamily: "monospace" }, run], page: 1,
          noteRefs: [{ start: 0, end: 1, target: "missing" }] },
      ],
    }] };
    const { docs } = reopen(Buffer.from(await (await server(book, null).get()).arrayBuffer()));
    const chapter = Object.values(docs).find((d) => elements(d, "h1")[0]?.text === "Words")!;
    expect(elements(chapter, "b").map((e) => e.text).join("")).toBe("Sample");
    expect(elements(chapter, "span").filter((e) => e.attr.style?.includes("serif")).map((e) => e.text).join("")).toBe("Sample");
    expect(elements(chapter, "a")).toHaveLength(0);
  });

  // The old ZIP directory ends at 65,535 members, so it takes that many, written here and read again by Python. That is
  // half a second of work on a free machine: a busy one gets longer for it than for the other tests.
  it("keeps the complete directory for books with more than 65534 ZIP members", { timeout: 30_000 }, async () => {
    async function* members() {
      for (let i = 0; i < 65536; i++) yield { name: String(i), data: "", store: true };
    }
    const chunks: Uint8Array[] = [];
    for await (const chunk of zipEpubEntries(members())) chunks.push(chunk);
    const result = execFileSync("python3", ["-c",
      "import io, sys, zipfile; z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); print(len(z.namelist()), z.read('65535'))",
    ], { input: Buffer.concat(chunks), encoding: "utf8" });
    expect(result.trim()).toBe("65536 b''");
  });

  it("stops before reading a figure if the client leaves during the storage lookup", async () => {
    const { get, library, read } = server();
    let start!: () => void;
    let finish!: () => void;
    const started = new Promise<void>((resolve) => { start = resolve; });
    const lookup = new Promise<void>((resolve) => { finish = resolve; });
    library.figure.mockImplementationOnce(async () => {
      start();
      await lookup;
      return { read };
    });
    const abort = new AbortController();
    const download = (await get({ signal: abort.signal })).arrayBuffer();
    await started;
    abort.abort();
    finish();
    await expect(download).rejects.toThrow();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(read).not.toHaveBeenCalled();
    expect(library.cover).not.toHaveBeenCalled();
  });

  it("holds two slots through streaming and frees them on cancellation, disconnect and storage failure", async () => {
    const { get, read } = server();
    const abort = new AbortController();
    const first = await get();
    const second = await get({ signal: abort.signal });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(read).not.toHaveBeenCalled();
    expect((await get()).status).toBe(503);
    await first.body!.cancel();
    expect((await get({ method: "HEAD" })).status).toBe(200);
    abort.abort();
    await expect(second.arrayBuffer()).rejects.toThrow();
    read.mockResolvedValueOnce(null);
    await expect((await get()).arrayBuffer()).rejects.toThrow();
    const next = await get();
    const other = await get();
    expect([next.status, other.status]).toEqual([200, 200]);
    await Promise.all([next.arrayBuffer(), other.arrayBuffer()]);
  });
});
