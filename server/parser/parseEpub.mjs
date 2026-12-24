import { basename, posix } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import sax from "sax";
import yauzl from "yauzl";

const OPF = "http://www.idpf.org/2007/opf";
const DC = "http://purl.org/dc/elements/1.1/";
const XHTML = "http://www.w3.org/1999/xhtml";
const CONTAINER = "urn:oasis:names:tc:opendocument:xmlns:container";
const MAX_ENTRIES = 10_000;
const MAX_INFLATED_BYTES = 256 * 1024 * 1024;
const MAX_XML_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 25_000_000;
const MAX_FIGURE_BYTES = 8 * 1024 * 1024;
const MAX_BOOK_FIGURE_BYTES = 64 * 1024 * 1024;
const MAX_XML_DEPTH = 256;
const MAX_EDITION_ENTRIES = 10;
const MAX_EDITION_CHARS = 500;
const TINY_CHAPTER_CHARS = 160;
const DEFAULTS = { totalTimeoutMs: 240_000, hardTimeoutMs: 300_000, maxHeapMb: 512 };
const FONT_OBFUSCATION = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);
const FONT_MEDIA_TYPE = /^(?:font\/|application\/(?:font-|x-font-|vnd\.ms-(?:opentype|fontobject)$))/i;
const FONT_FILE = /\.(?:otf|ttf|woff2?)$/i;
const IGNORED = new Set(["script", "style", "form", "iframe", "svg", "math", "object", "embed", "noscript", "template"]);
const BLOCK_CONTAINERS = new Set(["address", "article", "aside", "blockquote", "body", "dd", "details", "dialog", "div", "dl", "dt", "fieldset", "figure", "footer", "header", "main", "nav", "section", "summary"]);
const TEXT_BLOCKS = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "figcaption"]);
const FRONT_MATTER = new Set(["frontmatter", "cover", "titlepage", "title-page", "copyright-page", "toc", "dedication", "epigraph", "foreword", "preface", "prologue"]);
const BACK_MATTER = new Set(["backmatter", "afterword", "appendix", "bibliography", "colophon", "endnotes", "epilogue", "glossary", "index", "notes"]);

// Project Gutenberg's EPUBs carry its header and its licence as pages of their own, which nothing in the file marks.
const GUTENBERG_HEADER = /^this ebook is for the use of anyone anywhere/i;
const GUTENBERG_START = /^\*{3}\s*start of (?:the|this) project gutenberg/i;
const GUTENBERG_END = /^\*{3}\s*end of (?:the|this) project gutenberg/i;
const GUTENBERG_NOTE_CHARS = 1000;
const GUTENBERG_LICENCE = /\bproject gutenberg\W{0,3} licen[cs]e$/i;

/** "front" for a page that holds only Gutenberg's header, "back" for its licence; undefined where the book's own text begins. */
function gutenbergMatter(group) {
  const { blocks } = group;
  if (GUTENBERG_LICENCE.test((group.title ?? "").trim()) || GUTENBERG_END.test(blocks[0]?.text ?? "")) return "back";
  if (!blocks.slice(0, 4).some((block) => GUTENBERG_HEADER.test(block.text))) return undefined;
  const start = blocks.findIndex((block) => GUTENBERG_START.test(block.text));
  // A caption, a note or the contents may follow the header on its page; the book's own text is longer.
  const after = start === -1 ? 0 : blocks.slice(start + 1).reduce((sum, block) => sum + block.text.length, 0);
  return after < GUTENBERG_NOTE_CHARS ? "front" : undefined;
}

export class EpubParseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "EpubParseError";
    this.code = code;
  }

  toJSON() {
    return { error: this.code, message: this.message };
  }
}

const invalid = (message) => new EpubParseError("invalid_epub", message);
const tooLarge = (message) => new EpubParseError("too_large", message);
const fixedLayout = () => new EpubParseError("fixed_layout", "This EPUB has fixed pages. Choose a reflowable EPUB or a PDF.");
const encrypted = () => new EpubParseError("encrypted", "This EPUB is protected by DRM or encryption. DeepRead can import only DRM-free EPUB books.");

function epubError(error) {
  if (error instanceof EpubParseError) return error;
  if (error && typeof error === "object" && error.code === "ENOENT") {
    return new EpubParseError("not_found", "DeepRead could not open the EPUB file it received.");
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/encrypt/i.test(message)) return encrypted();
  return invalid(`This EPUB could not be read: ${message}`);
}

function checkDeadline(deadline) {
  if (Date.now() > deadline) throw new EpubParseError("timeout", "Parsing the EPUB took too long.");
}

function validEntryName(name) {
  if (!name || name.length > 4096 || name.includes("\0") || name.includes("\\") || name.startsWith("/") || /^[a-z]:/i.test(name)) {
    throw invalid("The EPUB contains an unsafe file path.");
  }
  const parts = name.split("/");
  if (name.endsWith("/")) parts.pop();
  if (parts.some((part) => !part || part === "." || part === "..") || posix.normalize(name) !== name || posix.isAbsolute(name)) {
    throw invalid("The EPUB contains a file path that leaves the book.");
  }
  return name.normalize("NFC");
}

async function centralDirectory(zip) {
  if (zip.entryCount > MAX_ENTRIES) throw tooLarge("This EPUB has too many files.");
  const entries = new Map();
  let declaredTotal = 0;
  for await (const entry of zip.eachEntry()) {
    const name = validEntryName(entry.fileName);
    if (entries.has(name)) throw invalid(`The EPUB contains the same file path twice: ${name}`);
    const local = await zip.readLocalFileHeaderPromise(entry);
    if ((entry.generalPurposeBitFlag | local.generalPurposeBitFlag) & 0x41) throw encrypted();
    if (!local.fileName.equals(entry.fileNameRaw)) throw invalid("The EPUB contains conflicting file names.");
    const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
    if (unixType === 0o120000) throw invalid("The EPUB contains a symbolic link.");
    declaredTotal += entry.uncompressedSize;
    if (declaredTotal > MAX_INFLATED_BYTES) throw tooLarge("This EPUB expands beyond DeepRead's 256 MiB limit.");
    entries.set(name, entry);
  }
  return entries;
}

async function readEntry(archive, name, limit) {
  if (archive.obfuscatedFonts.has(name)) throw encrypted();
  const entry = archive.entries.get(name);
  if (!entry) throw invalid(`The EPUB refers to a missing file: ${name}`);
  if (entry.uncompressedSize > limit) throw tooLarge(`The EPUB file ${name} is larger than DeepRead allows.`);
  const stream = await archive.zip.openReadStreamPromise(entry);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    archive.inflatedBytes += chunk.length;
    if (bytes > limit || archive.inflatedBytes > MAX_INFLATED_BYTES) {
      stream.destroy();
      throw tooLarge("This EPUB expands beyond DeepRead's file-size limits.");
    }
    chunks.push(chunk);
  }
  checkDeadline(archive.deadline);
  return Buffer.concat(chunks, bytes);
}

async function readXml(archive, name) {
  const data = await readEntry(archive, name, MAX_XML_BYTES);
  const bom = data.length >= 2 ? data.readUInt16BE(0) : 0;
  const encoding = bom === 0xfeff ? "utf-16be" : bom === 0xfffe ? "utf-16le" : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(data);
  } catch {
    throw invalid(`The EPUB XML file ${name} contains invalid text.`);
  }
}

function parseXml(xml, handlers) {
  const parser = sax.parser(true, { xmlns: true, strictEntities: false, position: false });
  let depth = 0;
  parser.ondoctype = (declaration) => {
    if (declaration.includes("[")) throw invalid("The EPUB XML declares an internal DTD subset.");
  };
  parser.onsgmldeclaration = () => { throw invalid("The EPUB XML contains an unsupported declaration."); };
  parser.onopentag = (node) => {
    depth += 1;
    if (depth > MAX_XML_DEPTH) throw invalid("The EPUB XML is nested too deeply.");
    handlers.open?.(node, depth);
  };
  parser.onclosetag = (name) => {
    handlers.close?.(name, depth);
    depth -= 1;
  };
  parser.ontext = (text) => handlers.text?.(text);
  parser.oncdata = (text) => handlers.text?.(text);
  parser.onerror = (error) => {
    throw error;
  };
  try {
    parser.write(xml).close();
  } catch (error) {
    if (error instanceof EpubParseError) throw error;
    throw invalid(`The EPUB contains malformed XML: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const localName = (node) => String(node.local ?? node.name).split(":").at(-1);
const attribute = (node, name) => node.attributes[name]?.value;

function epubType(node) {
  for (const value of Object.values(node.attributes)) {
    if (value.local === "type" && value.uri === "http://www.idpf.org/2007/ops") return value.value;
  }
  return "";
}

function typeTokens(node) {
  return epubType(node).trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function reference(base, href) {
  if (typeof href !== "string" || href.trim() === "") return null;
  const value = href.trim();
  if (value.startsWith("//") || /^[a-z][a-z\d+.-]*:/i.test(value)) {
    if (/^[a-z]:[\\/]/i.test(value)) throw invalid("The EPUB contains an absolute file path.");
    return { external: true };
  }
  const hash = value.indexOf("#");
  const rawPath = (hash < 0 ? value : value.slice(0, hash)).split("?")[0];
  const rawFragment = hash < 0 ? "" : value.slice(hash + 1);
  let path;
  let fragment;
  try {
    path = decodeURIComponent(rawPath);
    fragment = decodeURIComponent(rawFragment);
  } catch {
    throw invalid("The EPUB contains a badly encoded file reference.");
  }
  if (!path) return { path: base, fragment, external: false };
  if (path.startsWith("/") || path.includes("\0") || path.includes("\\")) throw invalid("The EPUB contains an unsafe file reference.");
  const resolved = posix.join(posix.dirname(base), path);
  return { path: validEntryName(resolved), fragment, external: false };
}

function parseContainer(xml) {
  let rootfile = null;
  parseXml(xml, {
    open(node, depth) {
      if (depth === 1 && (node.local !== "container" || node.uri !== CONTAINER)) throw invalid("The EPUB container is invalid.");
      if (node.uri === CONTAINER && node.local === "rootfile" && !rootfile && attribute(node, "media-type") === "application/oebps-package+xml") {
        rootfile = attribute(node, "full-path");
      }
    },
  });
  if (!rootfile) throw invalid("The EPUB container does not name its package document.");
  const resolved = reference("", rootfile);
  if (!resolved || resolved.external) throw invalid("The EPUB package document must be inside the archive.");
  return resolved.path;
}

function parsePackage(xml) {
  const metadata = { title: "", creators: [], language: "", coverId: null, fixed: false };
  const items = new Map();
  const spine = [];
  // Who is who is said on the element (EPUB 2, and ids like "translator-1") or by a later <meta refines> (EPUB 3).
  const people = [];
  const translatorIds = new Set();
  const sources = [];
  let rights = "";
  const guide = [];
  const frames = [];
  let tocId = null;
  parseXml(xml, {
    open(node, depth) {
      const local = node.local;
      if (depth === 1 && (local !== "package" || node.uri !== OPF || !/^[23]\.\d+$/.test(attribute(node, "version") ?? ""))) {
        throw invalid("The file does not contain an EPUB 2 or 3 package.");
      }
      const parent = frames.at(-1)?.local;
      const role = attribute(node, "opf:role");
      frames.push({ local, uri: node.uri, property: attribute(node, "property"), id: attribute(node, "id"), role, refines: attribute(node, "refines"), text: "" });
      if (node.uri !== OPF) return;
      if (local === "item" && parent === "manifest") {
        const id = attribute(node, "id");
        const href = attribute(node, "href");
        if (!id || !href || items.has(id)) throw invalid("The EPUB manifest has a missing or duplicate item.");
        items.set(id, {
          id,
          href,
          mediaType: attribute(node, "media-type") ?? "",
          properties: (attribute(node, "properties") ?? "").split(/\s+/).filter(Boolean),
        });
      } else if (local === "itemref" && parent === "spine") {
        const id = attribute(node, "idref");
        if ((attribute(node, "properties") ?? "").split(/\s+/).includes("rendition:layout-pre-paginated")) metadata.fixed = true;
        if (id) spine.push({ id, linear: attribute(node, "linear")?.toLowerCase() !== "no" });
      } else if (local === "reference" && parent === "guide") {
        guide.push({ type: (attribute(node, "type") ?? "").toLowerCase(), href: attribute(node, "href") ?? "" });
      } else if (local === "spine") {
        tocId = attribute(node, "toc") ?? null;
      }
      const name = attribute(node, "name")?.toLowerCase();
      const property = attribute(node, "property")?.toLowerCase();
      if (local === "meta" && name === "cover") metadata.coverId = attribute(node, "content") ?? null;
      if (local === "meta" && ((property === "rendition:layout" && attribute(node, "content")?.toLowerCase() === "pre-paginated") || (name === "fixed-layout" && attribute(node, "content")?.toLowerCase() === "true"))) {
        metadata.fixed = true;
      }
    },
    text(text) {
      const frame = frames.at(-1);
      if (frame) frame.text += text;
    },
    close() {
      const frame = frames.pop();
      if (!frame) return;
      const text = frame.text.replace(/\s+/g, " ").trim();
      if (frame.uri === DC && (frame.local === "creator" || frame.local === "contributor") && text) {
        people.push({ id: frame.id, role: frame.role, name: text.slice(0, MAX_EDITION_CHARS) });
      }
      if (frame.uri === DC && frame.local === "title" && !metadata.title && text) metadata.title = text;
      else if (frame.uri === DC && frame.local === "creator" && text) metadata.creators.push(text);
      else if (frame.uri === DC && frame.local === "source" && text && sources.length < MAX_EDITION_ENTRIES) sources.push(text.slice(0, MAX_EDITION_CHARS));
      else if (frame.uri === DC && frame.local === "rights" && text && !rights) rights = text.slice(0, MAX_EDITION_CHARS);
      else if (frame.uri === OPF && frame.local === "meta" && frame.property === "role" && text === "trl") translatorIds.add(frame.refines?.replace(/^#/, ""));
      else if (frame.uri === DC && frame.local === "language" && !metadata.language && text) metadata.language = text;
      else if (frame.uri === OPF && frame.local === "meta" && frame.property === "rendition:layout" && text.toLowerCase() === "pre-paginated") {
        metadata.fixed = true;
      }
    },
  });
  if ([...items.values()].some((item) => item.properties.includes("rendition:layout-pre-paginated"))) metadata.fixed = true;
  if (metadata.fixed) throw fixedLayout();
  if (spine.length === 0) throw new EpubParseError("empty", "This EPUB has no reading order or readable text.");
  const translators = people
    .filter(({ id, role }) => role === "trl" || (id && (translatorIds.has(id) || /^translator(-\d+)?$/.test(id))))
    .map(({ name }) => name)
    .slice(0, MAX_EDITION_ENTRIES);
  if (translators.length || sources.length || rights) metadata.edition = { translators, sources, rights: rights || null };
  return { metadata, items, spine, guide, tocId };
}

// Some EPUB 2 publishers record layout in a reader-specific file outside the package.
function checkDisplayOptions(xml) {
  let option = null;
  parseXml(xml, {
    open(node) {
      if (node.local === "option" && attribute(node, "name") === "fixed-layout") option = "";
    },
    text(text) {
      if (option !== null) option += text;
    },
    close(name) {
      if (name.split(":").at(-1) !== "option") return;
      if (option?.trim().toLowerCase() === "true") throw fixedLayout();
      option = null;
    },
  });
}

function checkEncryption(xml) {
  const paths = new Set();
  let current = null;
  try {
    parseXml(xml, {
      open(node) {
        const local = localName(node);
        if (local === "EncryptedData") {
          if (current) throw encrypted();
          current = {};
        } else if (local === "EncryptionMethod") {
          if (!current || current.algorithm) throw encrypted();
          current.algorithm = attribute(node, "Algorithm");
          if (!FONT_OBFUSCATION.has(current.algorithm)) throw encrypted();
        } else if (local === "CipherReference") {
          if (!current || current.path) throw encrypted();
          const target = reference("", attribute(node, "URI"));
          if (!target || target.external || target.fragment) throw encrypted();
          current.path = target.path;
        } else if (local !== "encryption" && local !== "CipherData") throw encrypted();
      },
      close(name) {
        if (localName({ name }) !== "EncryptedData") return;
        if (!current?.path || !current.algorithm) throw encrypted();
        paths.add(current.path);
        current = null;
      },
    });
  } catch {
    throw encrypted();
  }
  if (!paths.size) throw encrypted();
  return paths;
}

function parseNav(xml) {
  const entries = [];
  const navs = [];
  const anchors = [];
  let ignored = 0;
  parseXml(xml, {
    open(node, depth) {
      const local = node.local.toLowerCase();
      if (ignored) return;
      if (IGNORED.has(local) || (node.uri && node.uri !== XHTML)) {
        ignored = depth;
        return;
      }
      if (local === "nav") navs.push(typeTokens(node));
      if (local === "a") {
        anchors.push({ href: attribute(node, "href") ?? "", text: "", nav: navs.at(-1) ?? [], types: typeTokens(node) });
      }
    },
    text(text) {
      const anchor = anchors.at(-1);
      if (!ignored && anchor) anchor.text += text;
    },
    close(name, depth) {
      if (ignored) {
        if (depth === ignored) ignored = 0;
        return;
      }
      const local = String(name).split(":").at(-1).toLowerCase();
      if (local === "a") {
        const anchor = anchors.pop();
        if (anchor) entries.push(anchor);
      } else if (local === "nav") navs.pop();
    },
  });
  return entries;
}

function parseNcx(xml) {
  const entries = [];
  const points = [];
  let label = false;
  parseXml(xml, {
    open(node) {
      const local = localName(node);
      if (local === "navPoint") {
        const point = { href: "", text: "", nav: ["toc"], types: [] };
        points.push(point);
        entries.push(point);
      } else if (local === "navLabel") label = true;
      else if (local === "content" && points.length) points.at(-1).href = attribute(node, "src") ?? "";
    },
    text(text) {
      if (label && points.length) points.at(-1).text += text;
    },
    close(name) {
      const local = String(name).split(":").at(-1);
      if (local === "navLabel") label = false;
      else if (local === "navPoint") points.pop();
    },
  });
  return entries;
}

function resolvedToc(entries, sourceFile) {
  const result = [];
  for (const entry of entries) {
    const title = entry.text.replace(/\s+/g, " ").trim();
    if (!title || !entry.href) continue;
    const target = reference(sourceFile, entry.href);
    if (!target || target.external) continue;
    result.push({ title, path: target.path, fragment: target.fragment, nav: entry.nav, types: entry.types });
  }
  return result;
}

class TextBuilder {
  constructor(type, frame, options = {}) {
    this.type = type;
    this.frame = frame;
    this.format = options.format;
    this.level = options.level;
    this.text = options.marker ?? "";
    this.runs = [];
    this.noteLinks = [];
  }

  add(raw, style) {
    const preserve = this.type === "code";
    let text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/\r\n?/g, "\n");
    if (!preserve) {
      text = text.replace(/\s+/g, " ");
      if (!this.text || this.text.endsWith(" ")) text = text.replace(/^ +/, "");
    }
    if (!text) return;
    const start = this.text.length;
    this.text += text;
    const end = this.text.length;
    const run = {};
    if (style.bold) run.bold = true;
    if (style.italic) run.italic = true;
    if (style.underline) run.underline = true;
    if (style.fontFamily) run.fontFamily = style.fontFamily;
    if (Object.keys(run).length === 0) return;
    const previous = this.runs.at(-1);
    if (previous && previous.end === start && previous.bold === run.bold && previous.italic === run.italic && previous.underline === run.underline && previous.fontFamily === run.fontFamily) {
      previous.end = end;
    } else {
      this.runs.push({ start, end, ...run });
    }
  }

  finish(sourceFile) {
    let left = 0;
    if (this.type !== "code") {
      left = this.text.length - this.text.trimStart().length;
      this.text = this.text.trim();
    } else if (this.text.startsWith("\n")) {
      left = 1;
      this.text = this.text.slice(1);
    }
    if (left) {
      for (const run of this.runs) {
        run.start -= left;
        run.end -= left;
      }
      for (const link of this.noteLinks) {
        link.start -= left;
        link.end -= left;
      }
    }
    const right = this.text.length;
    const clipped = this.runs.map((run) => ({ ...run, start: Math.max(0, run.start), end: Math.min(right, run.end) })).filter((run) => run.end > run.start);
    const expanded = [];
    for (const run of clipped) {
      for (const key of ["bold", "italic", "underline", "fontFamily"]) {
        if (run[key] === undefined) continue;
        const previous = expanded.findLast((candidate) => candidate[key] === run[key]);
        if (previous && previous.end === run.start && Object.keys(previous).length === 3) previous.end = run.end;
        else expanded.push({ start: run.start, end: run.end, [key]: run[key] });
      }
    }
    this.runs = expanded.sort((a, b) => a.start - b.start || a.end - b.end);
    this.noteLinks = this.noteLinks.map((link) => ({ ...link, start: Math.max(0, link.start), end: Math.min(right, link.end) })).filter((link) => link.end > link.start);
    if (!this.text.trim()) return null;
    return {
      type: this.type,
      text: this.text,
      ...(this.format ? { format: this.format } : {}),
      ...(this.level ? { level: this.level } : {}),
      ...(this.runs.length ? { runs: this.runs } : {}),
      ...(this.noteLinks.length ? { noteLinks: this.noteLinks } : {}),
      sourceFile,
      fragmentId: this.frame.fragmentId,
      noteId: this.frame.footnote?.id,
      kind: this.frame.matter,
    };
  }
}

function frameStyle(parent, tag) {
  const style = { ...parent.style };
  if (tag === "b" || tag === "strong") style.bold = true;
  if (tag === "i" || tag === "em" || tag === "cite") style.italic = true;
  if (tag === "u" || tag === "ins") style.underline = true;
  if (tag === "code" || tag === "kbd" || tag === "samp" || tag === "tt") style.fontFamily = "monospace";
  return style;
}

function floatLayout(node, inherited) {
  const style = attribute(node, "style") ?? "";
  if (/float\s*:\s*left/i.test(style)) return "float-left";
  if (/float\s*:\s*right/i.test(style)) return "float-right";
  return inherited;
}

function markerFor(list, node) {
  if (!list?.ordered) return "• ";
  const explicit = Number.parseInt(attribute(node, "value") ?? "", 10);
  const value = Number.isInteger(explicit) ? explicit : list.next;
  list.next = value + 1;
  return `${value}. `;
}

async function parseXhtml(sourceFile, xml, imageLoader, warnings) {
  const blocks = [];
  let current = null;
  let documentTitle = "";
  const root = {
    tag: "#root",
    ignored: false,
    inHead: false,
    style: {},
    fragmentId: "",
    footnote: null,
    matter: "body",
    listItem: null,
    list: null,
    table: null,
    textTarget: null,
    layout: undefined,
  };
  const frames = [root];

  let pendingFragments = [];
  function addBlock(block) {
    block.fragments = pendingFragments;
    pendingFragments = [];
    blocks.push(block);
  }

  function startBlock(frame, type, options = {}) {
    finishCurrent();
    let format = options.format;
    let marker = "";
    if (!format && frame.listItem && !frame.listItem.used) {
      frame.listItem.used = true;
      format = frame.footnote ? "footnote" : "list-item";
      marker = frame.listItem.marker;
    }
    if (!format && frame.footnote) format = "footnote";
    current = new TextBuilder(type, frame, { format, marker, level: options.level });
    return current;
  }

  function finishCurrent() {
    if (!current) return;
    const finished = current.finish(sourceFile);
    if (finished) addBlock(finished);
    current = null;
  }

  parseXml(xml, {
    open(node) {
      const parent = frames.at(-1);
      const tag = localName(node).toLowerCase();
      const tokens = typeTokens(node);
      let matter = parent.matter;
      if (tokens.some((token) => FRONT_MATTER.has(token))) matter = "front";
      if (tokens.some((token) => BACK_MATTER.has(token))) matter = "back";
      const footnote = tokens.includes("footnote") ? { id: attribute(node, "id") || parent.footnote?.id || "" } : parent.footnote;
      let list = null;
      if (tag === "ol" || tag === "ul") {
        const start = Number.parseInt(attribute(node, "start") ?? "1", 10);
        list = { ordered: tag === "ol", next: Number.isInteger(start) ? start : 1 };
      }
      const listItem = tag === "li" ? { marker: markerFor(parent.list, node), used: false } : parent.listItem;
      const frame = {
        tag,
        ignored: parent.ignored || IGNORED.has(tag) || Boolean(node.uri && node.uri !== XHTML),
        inHead: parent.inHead || tag === "head",
        style: frameStyle(parent, tag),
        fragmentId: attribute(node, "id") || parent.fragmentId,
        footnote,
        matter,
        list,
        listItem,
        table: tag === "table" ? { rows: [], row: null, caption: null } : parent.table,
        textTarget: parent.textTarget,
        layout: floatLayout(node, parent.layout),
        noteref: null,
      };
      frames.push(frame);
      if (frame.ignored) return;

      if (TEXT_BLOCKS.has(tag) || BLOCK_CONTAINERS.has(tag) || tag === "li" || tag === "table" || tag === "img") finishCurrent();
      if (frame.inHead) return;
      if (attribute(node, "id")) pendingFragments.push(attribute(node, "id"));

      if (frame.textTarget && (TEXT_BLOCKS.has(tag) || BLOCK_CONTAINERS.has(tag))) {
        frame.textTarget.add(" ", frame.style);
      } else if (TEXT_BLOCKS.has(tag)) {
        const type = tag === "pre" ? "code" : /^h[1-6]$/.test(tag) ? "heading" : "paragraph";
        const level = type === "heading" ? Math.min(3, Number(tag.slice(1))) : undefined;
        startBlock(frame, type, { level, format: tag === "figcaption" ? "caption" : undefined });
      } else if (tag === "tr" && frame.table) {
        frame.table.row = [];
      } else if (tag === "td" || tag === "th") {
        const cell = new TextBuilder("paragraph", frame);
        frame.textTarget = cell;
      } else if (tag === "caption" && frame.table) {
        const caption = new TextBuilder("paragraph", frame, { format: "caption" });
        frame.textTarget = caption;
      } else if (tag === "br") {
        (frame.textTarget ?? current)?.add("\n", frame.style);
      } else if (tag === "img") {
        const href = attribute(node, "src");
        const target = href ? reference(sourceFile, href) : null;
        if (!target || target.external) {
          if (target?.external) warnings.add("A remote image was left out.");
          return;
        }
        addBlock({
          type: "image",
          text: "",
          imagePath: target.path,
          alt: (attribute(node, "alt") ?? "").replace(/\s+/g, " ").trim(),
          layout: frame.layout,
          sourceFile,
          fragmentId: frame.fragmentId,
          kind: frame.matter,
        });
      } else if (tag === "a" && tokens.includes("noteref")) {
        const builder = frame.textTarget ?? current ?? startBlock(frame, "paragraph");
        frame.noteref = { start: builder.text.length, href: attribute(node, "href") ?? "", builder };
      }
    },
    text(text) {
      const frame = frames.at(-1);
      if (frame.ignored) return;
      if (frame.inHead) {
        if (frame.tag === "title") documentTitle += text;
        return;
      }
      const existing = frame.textTarget ?? current;
      if (existing) {
        existing.add(text, frame.style);
        return;
      }
      if (frame.table || !text.trim()) return;
      startBlock(frame, "paragraph").add(text, frame.style);
    },
    close() {
      const frame = frames.pop();
      if (!frame || frame.ignored) return;
      if (frame.noteref) {
        const { builder, href } = frame.noteref;
        const target = reference(sourceFile, href);
        if (target && !target.external) {
          const marker = builder.text.slice(frame.noteref.start);
          const start = frame.noteref.start + marker.length - marker.trimStart().length;
          const end = frame.noteref.start + marker.trimEnd().length;
          if (end > start) builder.noteLinks.push({ start, end, target });
        }
      }
      if (frame.tag === "td" || frame.tag === "th") {
        const table = frame.table;
        const cell = frame.textTarget.finish(sourceFile);
        if (table && table.row) table.row.push(cell ?? { text: "", runs: [] });
      } else if (frame.tag === "tr") {
        if (frame.table?.row?.length) frame.table.rows.push(frame.table.row);
        if (frame.table) frame.table.row = null;
      } else if (frame.tag === "caption" && frame.table) {
        frame.table.caption = frame.textTarget.finish(sourceFile);
      } else if (frame.tag === "table") {
        finishCurrent();
        if (frame.table.caption) addBlock(frame.table.caption);
        const rows = frame.table.rows.map((row) => row.map((cell) => cell.text));
        if (rows.length) {
          let text = "";
          const runs = [];
          const noteLinks = [];
          const cookedRows = frame.table.rows;
          for (let r = 0; r < cookedRows.length; r += 1) {
            const row = cookedRows[r];
            for (let c = 0; c < row.length; c += 1) {
              const cell = row[c];
              const start = text.length;
              text += cell.text;
              for (const run of cell.runs ?? []) runs.push({ ...run, start: run.start + start, end: run.end + start });
              for (const link of cell.noteLinks ?? []) noteLinks.push({ ...link, start: link.start + start, end: link.end + start });
              if (c < row.length - 1) text += "\t";
            }
            if (r < cookedRows.length - 1) text += "\n";
          }
          addBlock({ type: "table", text, rows, runs, noteLinks, sourceFile, fragmentId: frame.fragmentId, kind: frame.matter });
        }
      } else if (TEXT_BLOCKS.has(frame.tag) || frame.tag === "li" || BLOCK_CONTAINERS.has(frame.tag)) {
        finishCurrent();
      }
    },
  });
  finishCurrent();

  const cooked = [];
  for (const block of blocks) {
    if (block.type !== "image") {
      cooked.push(block);
      continue;
    }
    const image = await imageLoader(block.imagePath);
    if (!image) continue;
    cooked.push({
      type: "image",
      text: "",
      image: { src: image.src, width: image.width, height: image.height, alt: block.alt, ...(block.layout ? { layout: block.layout } : {}) },
      sourceFile,
      fragmentId: block.fragmentId,
      fragments: block.fragments,
      kind: block.kind,
    });
  }
  return { sourceFile, blocks: cooked, title: documentTitle.replace(/\s+/g, " ").trim() };
}

function splitChapters(item, toc) {
  const own = toc.filter((entry) => entry.nav.includes("toc"));
  const base = own.find((entry) => !entry.fragment);
  const targets = new Map();
  for (const entry of own) {
    if (entry.fragment && !targets.has(entry.fragment)) targets.set(entry.fragment, entry);
  }
  const firstHeading = item.blocks.find((block) => block.type === "heading")?.text;
  const fallback = base?.title || firstHeading || item.title;
  const groups = [{ title: fallback, blocks: [], explicitTitle: Boolean(base || firstHeading), kind: item.blocks[0]?.kind ?? "body" }];
  for (const block of item.blocks) {
    const fragment = block.fragments.find((id) => targets.has(id));
    const target = targets.get(fragment);
    if (target) {
      targets.delete(fragment);
      const previous = groups.at(-1);
      if (previous.blocks.length > 0) {
        groups.push({ title: target.title, blocks: [], explicitTitle: true, kind: block.kind ?? previous.kind });
      } else {
        previous.title = target.title;
        previous.explicitTitle = true;
      }
    }
    groups.at(-1).blocks.push(block);
  }
  return groups.filter((group) => group.blocks.length > 0);
}

function mergeTinyChapters(groups) {
  const tiny = (group) => !group.explicitTitle && group.blocks.every((block) => block.type === "paragraph")
    && group.blocks.reduce((sum, block) => sum + block.text.length, 0) < TINY_CHAPTER_CHARS;
  const merged = [];
  for (const group of groups) {
    const previous = merged.at(-1);
    if (previous && previous.kind === group.kind && tiny(group)) previous.blocks.push(...group.blocks);
    else merged.push(group);
  }
  if (merged.length > 1 && merged[0].kind === merged[1].kind && tiny(merged[0])) {
    const first = merged.shift();
    merged[0].blocks.unshift(...first.blocks);
  }
  return merged;
}

// Give the native decoder local raster bytes only. Read dimensions before asking it to allocate pixels.
async function imageCanvas(archive, path, warnings, cover = false) {
  if (!archive.entries.has(path) || archive.obfuscatedFonts.has(path)) {
    warnings.add(`The image ${path} is unavailable and was left out.`);
    return null;
  }
  const data = await readEntry(archive, path, MAX_IMAGE_BYTES);
  const { headerSize } = await import("../avatar.ts");
  const gif = data.length >= 10 && ["GIF87a", "GIF89a"].includes(data.toString("latin1", 0, 6));
  const size = gif ? { width: data.readUInt16LE(6), height: data.readUInt16LE(8) } : headerSize(data);
  if (!size || !size.width || !size.height) {
    warnings.add(`The image ${path} is not a supported raster image and was left out.`);
    return null;
  }
  if (size.width * size.height > MAX_IMAGE_PIXELS) {
    warnings.add(`The image ${path} has more than 25 million pixels and was left out.`);
    return null;
  }
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  let image;
  try {
    image = await loadImage(data);
  } catch {
    warnings.add(`The image ${path} could not be decoded and was left out.`);
    return null;
  }
  if (!image.width || !image.height || image.width * image.height > MAX_IMAGE_PIXELS) {
    warnings.add(`The image ${path} has invalid dimensions and was left out.`);
    return null;
  }
  const scale = cover ? Math.min(1, 600 / image.width, 900 / image.height) : 1;
  const canvas = createCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Repeated figures decode once. Count every returned copy, including repeats, before posting the book to the server.
function figureLoader(archive, warnings) {
  const cache = new Map();
  let bytes = 0;
  return async (path) => {
    if (!cache.has(path)) {
      const canvas = await imageCanvas(archive, path, warnings);
      let image = null;
      if (canvas) {
        const png = await canvas.encode("png");
        if (png.length > MAX_FIGURE_BYTES) {
          warnings.add(`The image ${path} is larger than 8 MiB as PNG and was left out.`);
        } else if (bytes + png.length > MAX_BOOK_FIGURE_BYTES) {
          warnings.add("Some figures were left out because their PNG copies exceed 64 MiB.");
        } else {
          image = { src: `data:image/png;base64,${png.toString("base64")}`, width: canvas.width, height: canvas.height, bytes: png.length };
        }
      }
      cache.set(path, image);
    }
    const image = cache.get(path);
    if (!image) return null;
    if (bytes + image.bytes > MAX_BOOK_FIGURE_BYTES) {
      warnings.add("Some figures were left out because their PNG copies exceed 64 MiB.");
      return null;
    }
    bytes += image.bytes;
    return image;
  };
}

async function parseBook(filePath, options) {
  const deadline = Date.now() + options.totalTimeoutMs;
  const zip = await yauzl.openPromise(filePath, { autoClose: false, lazyEntries: true, strictFileNames: true, validateEntrySizes: true });
  const archive = { zip, entries: new Map(), obfuscatedFonts: new Set(), inflatedBytes: 0, deadline };
  try {
    archive.entries = await centralDirectory(zip);
    if (archive.entries.has("META-INF/encryption.xml")) {
      archive.obfuscatedFonts = checkEncryption(await readXml(archive, "META-INF/encryption.xml"));
    }
    for (const path of ["META-INF/com.apple.ibooks.display-options.xml", "META-INF/com.kobobooks.display-options.xml"]) {
      if (archive.entries.has(path)) checkDisplayOptions(await readXml(archive, path));
    }
    if (archive.entries.has("mimetype")) {
      const mime = (await readEntry(archive, "mimetype", 128)).toString("ascii");
      if (mime !== "application/epub+zip") throw invalid("The EPUB has an invalid mimetype entry.");
    }
    const opfPath = parseContainer(await readXml(archive, "META-INF/container.xml"));
    const opf = parsePackage(await readXml(archive, opfPath));
    const manifest = new Map();
    for (const [id, item] of opf.items) {
      const target = reference(opfPath, item.href);
      if (!target || target.external) {
        if (target?.external) continue;
        throw invalid("The EPUB manifest has an unusable file reference.");
      }
      manifest.set(id, { ...item, path: target.path });
    }
    const fonts = new Set();
    for (const item of manifest.values()) {
      if (!archive.obfuscatedFonts.has(item.path)) continue;
      if (!FONT_MEDIA_TYPE.test(item.mediaType) && !(item.mediaType === "application/octet-stream" && FONT_FILE.test(item.path))) throw encrypted();
      if (!archive.entries.has(item.path)) throw encrypted();
      fonts.add(item.path);
    }
    if (fonts.size !== archive.obfuscatedFonts.size) throw encrypted();
    let toc = [];
    const navItem = [...manifest.values()].find((item) => item.properties.includes("nav"));
    const ncxItem = manifest.get(opf.tocId) ?? [...manifest.values()].find((item) => item.mediaType === "application/x-dtbncx+xml");
    if (navItem) toc = resolvedToc(parseNav(await readXml(archive, navItem.path)), navItem.path);
    if (ncxItem && !toc.some((entry) => entry.nav.includes("toc"))) {
      toc = toc.concat(resolvedToc(parseNcx(await readXml(archive, ncxItem.path)), ncxItem.path));
    }
    for (const item of opf.guide) {
      const target = reference(opfPath, item.href);
      if (target && !target.external) toc.push({ ...target, nav: ["landmarks"], types: [item.type] });
    }
    const tocByPath = Map.groupBy(toc, (entry) => entry.path);

    const warnings = new Set();
    const loadImageBlock = figureLoader(archive, warnings);
    const spineItems = opf.spine.filter((item) => item.linear);
    if (spineItems.length === 0) throw new EpubParseError("empty", "This EPUB has no linear reading order or readable text.");
    const groups = [];
    for (const ref of spineItems) {
      checkDeadline(deadline);
      const item = manifest.get(ref.id);
      if (!item || item.mediaType !== "application/xhtml+xml") {
        warnings.add(`A spine item ${ref.id} was skipped because it is not XHTML.`);
        continue;
      }
      const parsed = await parseXhtml(item.path, await readXml(archive, item.path), loadImageBlock, warnings);
      const navigation = tocByPath.get(item.path) ?? [];
      const split = splitChapters(parsed, navigation);
      for (const group of split) {
        const landmark = navigation.find((entry) => entry.nav.includes("landmarks") && entry.types.some((type) => FRONT_MATTER.has(type) || BACK_MATTER.has(type))
          && (!entry.fragment || group.blocks.some((block) => block.fragments.includes(entry.fragment))))
          ?.types.find((type) => FRONT_MATTER.has(type) || BACK_MATTER.has(type));
        if (landmark) group.kind = FRONT_MATTER.has(landmark) ? "front" : "back";
        else group.kind = gutenbergMatter(group) ?? group.kind;
        groups.push(group);
      }
    }
    const merged = mergeTinyChapters(groups);
    if (!merged.some((group) => group.blocks.some((block) => /\S/.test(block.text)))) {
      throw new EpubParseError("empty", "This EPUB has no readable text. Choose a reflowable EPUB with text you can select.");
    }

    // Non-linear endnotes often live in one file. Read it once and attach each requested note to its first chapter.
    const noteFiles = new Map();
    const extraDocuments = new Set([...manifest.values()].filter((item) => item.mediaType === "application/xhtml+xml").map((item) => item.path));
    for (const ref of spineItems) extraDocuments.delete(manifest.get(ref.id)?.path);
    for (const group of merged) {
      for (const block of group.blocks) {
        for (const { target } of block.noteLinks ?? []) {
          if (!target.fragment || !extraDocuments.has(target.path)) continue;
          if (!noteFiles.has(target.path)) noteFiles.set(target.path, new Map());
          const destinations = noteFiles.get(target.path);
          if (!destinations.has(target.fragment)) destinations.set(target.fragment, group);
        }
      }
    }
    for (const [path, destinations] of noteFiles) {
      if (!archive.entries.has(path)) continue;
      const notes = await parseXhtml(path, await readXml(archive, path), () => null, warnings);
      for (const block of notes.blocks) {
        if (block.format !== "footnote") continue;
        const group = destinations.get(block.noteId) ?? destinations.get(block.fragmentId);
        if (group) group.blocks.push(block);
      }
    }

    const chapters = [];
    const noteTargets = new Map();
    const rawBlocks = [];
    for (const [chapterIndex, group] of merged.entries()) {
      const chapterId = `c${chapterIndex + 1}`;
      const page = chapterIndex + 1;
      const blocks = [];
      for (const [blockIndex, raw] of group.blocks.entries()) {
        const id = `${chapterId}-b${blockIndex + 1}`;
        const block = {
          id,
          type: raw.type,
          text: raw.text,
          page,
          ...(raw.format ? { format: raw.format } : {}),
          ...(raw.level ? { level: raw.level } : {}),
          ...(raw.rows ? { rows: raw.rows } : {}),
          ...(raw.image ? { image: raw.image } : {}),
          ...(raw.runs?.length ? { runs: raw.runs } : {}),
        };
        blocks.push(block);
        rawBlocks.push({ raw, block });
        if (raw.format === "footnote") {
          for (const fragment of [raw.noteId, raw.fragmentId]) {
            const key = `${raw.sourceFile}#${fragment}`;
            if (fragment && !noteTargets.has(key)) noteTargets.set(key, id);
          }
        }
      }
      chapters.push({
        id: chapterId,
        title: (group.title || `Chapter ${page}`).replace(/\s+/g, " ").trim().slice(0, 200) || `Chapter ${page}`,
        kind: group.kind ?? "body",
        startPage: page,
        endPage: page,
        blocks,
      });
    }
    for (const { raw, block } of rawBlocks) {
      if (!raw.noteLinks?.length) continue;
      const refs = raw.noteLinks.map((link) => ({ start: link.start, end: link.end, target: noteTargets.get(`${link.target.path}#${link.target.fragment}`) })).filter((link) => link.target);
      if (refs.length) block.noteRefs = refs;
    }

    let cover = null;
    const coverItem = manifest.get(opf.metadata.coverId) ?? [...manifest.values()].find((item) => item.properties.includes("cover-image"));
    if (coverItem) {
      const canvas = await imageCanvas(archive, coverItem.path, warnings, true);
      if (canvas) {
        const { encodePicture } = await import("../cover.ts");
        cover = await encodePicture(canvas);
      } else warnings.add("The EPUB cover could not be used, so DeepRead will draw a cloth cover.");
    }

    return {
      title: (opf.metadata.title || basename(filePath).replace(/\.epub$/i, "") || "Untitled book").slice(0, 200),
      author: opf.metadata.creators.length ? opf.metadata.creators.join(", ") : null,
      ...(opf.metadata.language ? { language: opf.metadata.language } : {}),
      ...(opf.metadata.edition ? { edition: opf.metadata.edition } : {}),
      pageCount: chapters.length,
      chapters,
      warnings: [...warnings],
      epubCover: cover,
    };
  } finally {
    zip.close();
  }
}

export async function parseEpub(filePath, options = {}) {
  const merged = { ...DEFAULTS, ...options };
  try {
    return await parseBook(filePath, merged);
  } catch (error) {
    throw epubError(error);
  }
}

export function parseEpubIsolated(filePath, options = {}) {
  const merged = { ...DEFAULTS, ...options };
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL(import.meta.url), {
        workerData: { deepreadParseEpub: true, filePath, options: merged },
        resourceLimits: { maxOldGenerationSizeMb: merged.maxHeapMb },
      });
    } catch (error) {
      reject(epubError(error));
      return;
    }
    let settled = false;
    const done = (error, book) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().catch(() => {});
      if (error) reject(error);
      else resolve(book);
    };
    const timer = setTimeout(() => done(new EpubParseError("timeout", `Parsing did not finish within ${merged.hardTimeoutMs} ms.`)), Math.max(0, merged.hardTimeoutMs));
    worker.once("message", (message) => {
      if (message?.ok) done(null, message.book);
      else {
        const error = message?.error;
        done(new EpubParseError(error?.error ?? "invalid_epub", error?.message ?? "The EPUB parser failed."));
      }
    });
    worker.once("error", (error) => {
      if (error && typeof error === "object" && error.code === "ERR_WORKER_OUT_OF_MEMORY") {
        done(new EpubParseError("out_of_memory", `Parsing needed more than ${merged.maxHeapMb} MB of memory.`));
      } else done(new EpubParseError("invalid_epub", `Parser crashed: ${error.message}`));
    });
    worker.once("exit", (code) => done(new EpubParseError("invalid_epub", `Parser exited unexpectedly (code ${code}).`)));
  });
}

if (!isMainThread && workerData?.deepreadParseEpub) {
  parseEpub(workerData.filePath, workerData.options).then(
    (book) => parentPort?.postMessage({ ok: true, book }),
    (error) => {
      const mapped = epubError(error);
      parentPort?.postMessage({ ok: false, error: { error: mapped.code, message: mapped.message } });
    },
  );
}
