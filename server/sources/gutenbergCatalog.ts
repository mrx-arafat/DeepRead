// Project Gutenberg's whole catalogue, as the site itself publishes it: pg_catalog.csv, one row per work, refreshed
// daily by the site. Keeping the index here, beside DeepRead, turns "search the whole catalogue" from a round trip per
// query into instant answers with true totals, and turns the 60-odd thousand English works into category shelves the
// Collections window can show before anyone has typed a letter.
//
// The csv is 21 MB and kept in the data folder. A kept copy is used at once however old it is; one over a week old is
// replaced behind the readers' backs, and only by a new one that reads as a whole catalogue. While there is no copy at
// all the source asks the site's live feed instead, so search never stops working.
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { findClassic } from "../../shared/catalog.ts";
import type { SourceEntry, SourcePage, SourceShelf } from "../../shared/collections.ts";
import { arrange, NEWEST, tagsOf, WELL_KNOWN } from "./gutenbergShelves.ts";
import { fold, plainAuthor, plainTitle, plainTranslator } from "./plain.ts";

export const CATALOG_CSV = "https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv";
const UA = "DeepRead/0.1 (self-hosted reading app; one request per week)";
const REFRESH_MS = 7 * 24 * 60 * 60_000;
const LOOK_AGAIN_MS = 60 * 60_000;
const DOWNLOAD_MS = 5 * 60_000;
/** A catalogue with fewer English works than this is not the catalogue: a page saying sorry, or a file cut short. */
const WHOLE = 1000;
/** Books read before others get a turn: the server answers readers while the list is being read. */
const AT_A_TIME = 500;
const PAGE = 24;
/** How far back "just added" goes: about two months of new books. */
const NEWEST_KEPT = 500;

const QUOTE = 0x22;
const COMMA = 0x2c;
const LF = 0x0a;
const CR = 0x0d;

/**
 * A csv's rows, one at a time: quoted cells may hold commas, quotes (doubled) and newlines. Read from the bytes, so that
 * no copy of the whole text is made and each cell is a small string of its own.
 */
export function* csvRows(bytes: Buffer): Generator<string[]> {
  let row: string[] = [];
  let at = 0;
  while (at < bytes.length) {
    let cell: string;
    if (bytes[at] === QUOTE) {
      const from = ++at;
      let doubled = false;
      for (;;) {
        at = bytes.indexOf(QUOTE, at);
        if (at === -1) at = bytes.length;
        if (bytes[at + 1] !== QUOTE) break;
        doubled = true;
        at += 2;
      }
      cell = bytes.toString("utf8", from, at);
      if (doubled) cell = cell.replaceAll('""', '"');
      at++;
    } else {
      const from = at;
      while (at < bytes.length && bytes[at] !== COMMA && bytes[at] !== LF && bytes[at] !== CR) at++;
      cell = bytes.toString("utf8", from, at);
    }
    row.push(cell);
    if (bytes[at] === COMMA) {
      at++;
      if (at < bytes.length) continue;
      row.push("");
    }
    if (bytes[at] === CR) at++;
    if (bytes[at] === LF) at++;
    if (row.length > 1 || row[0] !== "") yield row;
    row = [];
  }
}

// How well known a book is. The catalogue has no number for it, but its volunteers' lists say much the same: a book on
// the best-books lists, taught as a classic, filmed or banned is one people come looking for. The earliest numbers are
// the books typed in first, because everyone knew them.
const KNOWN_BY: Record<string, number> = {
  "Best Books Ever Listings": 5,
  "Classics of Literature": 4,
  "Harvard Classics": 3,
  "Movie Books": 2,
  "Banned Books from Anne Haight's list": 2,
  "Banned Books List from the American Library Association": 2,
  "Bestsellers, American, 1895-1923": 1,
  "Gothic Fiction": 1,
  "Precursors of Science Fiction": 1,
  "Detective Fiction": 1,
};
const WELL_KNOWN_FROM = 7;
const A_PART = /\b(?:vol(?:ume)?|part|book)\b\.?\s*[\divxlc]+\b|\bworks of\b|\bcomplete works\b/i;

function fame(id: number, title: string, shelves: string[]): number {
  let known = id < 3000 ? 3 : id < 10_000 ? 1.5 : id < 30_000 ? 0.5 : 0;
  for (const shelf of shelves) known += KNOWN_BY[shelf] ?? 0;
  if (A_PART.test(title) || /\bhtml edition\b/i.test(title)) known -= 2;
  if (/^index of the project gutenberg/i.test(title)) known -= 20;
  return known;
}

type Book = {
  id: string;
  title: string;
  /** As the catalogue writes it: every name, date and role. */
  people: string;
  shelves: string[];
  fame: number;
  /** Folded title, people, and the rest (subjects and shelves), a line each and every word after a space. */
  words: string;
};

const pageOf = (books: Book[], cursor: string | null, limit: number): SourcePage & { total: number } => {
  const from = cursor && /^\d{1,7}$/.test(cursor) ? Number(cursor) : 0;
  return {
    entries: books.slice(from, from + limit).map(card),
    cursor: from + limit < books.length ? String(from + limit) : null,
    total: books.length,
  };
};

function card(book: Book): SourceEntry {
  return {
    id: book.id,
    title: book.title,
    author: plainAuthor(book.people),
    // The catalogue knows when a book was typed in, never when it was written.
    year: null,
    edition: plainTranslator(book.people),
    summary: null,
    words: 0,
    format: "epub",
    sourceUrl: `https://www.gutenberg.org/ebooks/${book.id}`,
    tags: tagsOf(book.shelves),
  };
}

/** The catalogue in memory: every English work, searchable and shelved, the best known first. */
export class GutenbergCatalog {
  private books: Book[] = [];
  private readonly byId = new Map<string, Book>();
  private readonly byShelf = new Map<string, Book[]>();
  private newest: Book[] = [];

  private constructor() {}

  /** Reads the csv a few hundred books at a time, giving everyone else on the server a turn in between. */
  static async read(csv: Buffer): Promise<GutenbergCatalog> {
    const catalog = new GutenbergCatalog();
    const rows = csvRows(csv);
    const header = rows.next().value ?? [];
    const [iType, iId, iTitle, iLang, iPeople, iSubjects, iShelves] = ["Type", "Text#", "Title", "Language", "Authors", "Subjects", "Bookshelves"].map((name) => header.indexOf(name)) as [number, number, number, number, number, number, number];
    // Thousands of books share the same few shelves: one list for each different set of them.
    const sets = new Map<string, string[]>();
    const shelvesOf = (cell: string): string[] => {
      let shelves = sets.get(cell);
      if (!shelves) {
        // Some stand on a list and in a category of the same name: one shelf.
        shelves = [...new Set(cell.split(";").map((shelf) => shelf.trim().replace(/^Category:\s*/, "")))].filter(Boolean);
        sets.set(cell, shelves);
      }
      return shelves;
    };
    let read = 0;
    for (const cells of rows) {
      if (++read % AT_A_TIME === 0) await new Promise((next) => setImmediate(next));
      if (cells[iType] !== "Text") continue;
      const language = (cells[iLang] ?? "").trim();
      // The window reads and hears English: the English works are the catalogue it offers.
      if (language !== "en" && language !== "en-US") continue;
      const id = (cells[iId] ?? "").trim();
      const title = plainTitle(cells[iTitle] ?? "");
      if (!/^\d{1,6}$/.test(id) || !title) continue;
      const people = (cells[iPeople] ?? "").trim();
      const shelves = shelvesOf(cells[iShelves] ?? "");
      const book: Book = {
        id,
        title,
        people,
        shelves,
        fame: fame(Number(id), title, shelves),
        // A featured book is found by the stories kept inside it as well.
        words: ` ${fold(title)}\n ${fold(people)}\n ${fold(`${cells[iSubjects] ?? ""} ${shelves.join(" ")} ${findClassic(id)?.includes ?? ""}`)}`,
      };
      catalog.books.push(book);
      catalog.byId.set(id, book);
    }
    await catalog.shelve();
    return catalog;
  }

  /** Puts the best known first, one edition of each, and stands every book on its shelves in that order. */
  private async shelve(): Promise<void> {
    const ordered = this.books.sort((a, b) => b.fame - a.fame || Number(a.id) - Number(b.id));
    this.books = [];
    const seen = new Set<string>();
    for (const [at, book] of ordered.entries()) {
      if (at % AT_A_TIME === 0) await new Promise((next) => setImmediate(next));
      // The same words by the same people: a second typing of the book. It keeps its id, but the lists show the first.
      const [title = ""] = book.words.split("\n", 1);
      const key = `${title}|${plainAuthor(book.people) ?? ""}|${plainTranslator(book.people) ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      this.books.push(book);
      for (const shelf of book.shelves) {
        const on = this.byShelf.get(shelf);
        if (on) on.push(book);
        else this.byShelf.set(shelf, [book]);
      }
    }
    this.byShelf.set(WELL_KNOWN, this.books.filter((book) => book.fame >= WELL_KNOWN_FROM));
    this.newest = [...this.books].sort((a, b) => Number(b.id) - Number(a.id)).slice(0, NEWEST_KEPT);
  }

  get size(): number {
    return this.books.length;
  }

  /** The card for a book already in the index, without asking the site anything. */
  card(id: string): SourceEntry | null {
    const book = this.byId.get(id);
    return book ? card(book) : null;
  }

  shelves(): SourceShelf[] {
    const known = this.byShelf.get(WELL_KNOWN)!;
    const counts = new Map([...this.byShelf].filter(([name]) => name !== WELL_KNOWN).map(([name, books]) => [name, books.length]));
    return [
      ...(known.length > 0 ? [{ name: WELL_KNOWN, label: "Well known", count: known.length, front: true }] : []),
      ...arrange(counts),
      { name: NEWEST, label: "Just added", count: this.newest.length, front: true },
    ];
  }

  /**
   * Works whose title, people, subjects or shelves hold every word of `query`, best match first. A name counts as much
   * as a title, since people look for both; among equals the best known leads.
   */
  search(query: string, cursor: string | null, limit = PAGE): SourcePage & { total: number } {
    const asked = fold(query);
    const tokens = asked.split(" ").filter(Boolean).slice(0, 8).map((word) => ` ${word}`);
    if (tokens.length === 0) return { entries: [], cursor: null, total: 0 };
    const bare = (text: string): string => text.trim().replace(/^(?:the|an?) (?=.)/, "");
    const phrase = bare(asked);
    const found: Array<{ book: Book; score: number }> = [];
    for (const book of this.books) {
      if (!tokens.every((token) => book.words.includes(token))) continue;
      const [title = "", people = ""] = book.words.split("\n", 2);
      const named = bare(title);
      const inTitle = tokens.filter((token) => title.includes(token)).length;
      const inPeople = tokens.filter((token) => people.includes(token)).length;
      const inEither = tokens.filter((token) => title.includes(token) || people.includes(token)).length;
      const how =
        named === phrase ? 35
        : named.startsWith(phrase) || inPeople === tokens.length ? 30
        : inTitle === tokens.length || inEither === tokens.length ? 20
        : 0;
      found.push({ book, score: how + (8 * inEither) / tokens.length + book.fame });
    }
    // The books are already in order of fame, and the sort keeps equals as they came.
    found.sort((a, b) => b.score - a.score);
    return pageOf(found.map(({ book }) => book), cursor, limit);
  }

  /** One page of one shelf, the best known first; the newest arrivals are the highest numbers. */
  browse(shelf: string | null, cursor: string | null, limit = PAGE): SourcePage & { total: number } {
    return pageOf(!shelf || shelf === NEWEST ? this.newest : (this.byShelf.get(shelf) ?? []), cursor, limit);
  }
}

/** Keeps the catalogue: read from the data folder, fetched when it is missing or old, swapped when a new one is whole. */
export class CatalogKeeper {
  private readonly file: string;
  private readonly fetcher: typeof fetch;
  private readonly atLeast: number;
  private catalog: GutenbergCatalog | null = null;
  private reading: Promise<void> | null = null;
  private fetching: Promise<void> | null = null;

  constructor(dir: string, { fetcher = fetch, atLeast = WHOLE }: { fetcher?: typeof fetch; atLeast?: number } = {}) {
    this.file = join(dir, "gutenberg-csv");
    this.fetcher = fetcher;
    this.atLeast = atLeast;
  }

  /** The catalogue once the kept copy has been read, or null while there is none; never waits for the internet. */
  async get(): Promise<GutenbergCatalog | null> {
    this.reading ??= this.readKept();
    await this.reading;
    return this.catalog;
  }

  /** From now on, fetches a new copy whenever the kept one is missing or old; only a running server asks for this. */
  async keepFresh(): Promise<void> {
    await this.get();
    setInterval(() => void this.refresh(), LOOK_AGAIN_MS).unref();
    await this.refresh();
  }

  private async readKept(): Promise<void> {
    try {
      const catalog = await GutenbergCatalog.read(await readFile(this.file));
      if (catalog.size >= this.atLeast) this.catalog = catalog;
      else console.warn("the kept Gutenberg catalogue is not whole; it is fetched again.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.warn("the kept Gutenberg catalogue could not be read:", error);
    }
  }

  /** Fetches a new copy when the kept one is missing or old. One that fails changes nothing. */
  refresh(): Promise<void> {
    this.fetching ??= this.fetchNew()
      .catch((error: unknown) => console.warn("a new Gutenberg catalogue could not be had:", error))
      .finally(() => (this.fetching = null));
    return this.fetching;
  }

  private async fetchNew(): Promise<void> {
    if (this.catalog) {
      const age = Date.now() - (await stat(this.file)).mtimeMs;
      if (age < REFRESH_MS) return;
    }
    const part = `${this.file}.part`;
    try {
      const response = await this.fetcher(CATALOG_CSV, { signal: AbortSignal.timeout(DOWNLOAD_MS), headers: { "user-agent": UA } });
      if (!response.ok || !response.body) throw new Error(`pg_catalog.csv answered ${response.status}`);
      await mkdir(join(this.file, ".."), { recursive: true });
      await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), createWriteStream(part));
      const fresh = await GutenbergCatalog.read(await readFile(part));
      // The project only ever adds books: a much shorter list is a download cut off, and the old one is better.
      if (fresh.size < Math.max(this.atLeast, (this.catalog?.size ?? 0) * 0.9)) throw new Error(`only ${fresh.size} books in it`);
      await rename(part, this.file);
      this.catalog = fresh;
    } finally {
      await rm(part, { force: true });
    }
  }
}

let keeper: CatalogKeeper | null = null;
const kept = (): CatalogKeeper => (keeper ??= new CatalogKeeper(resolve(process.env.DEEPREAD_DATA_DIR ?? "./data", "catalog")));

/** This server's catalogue; null while there is none to read yet. */
export const gutenbergCatalog = (): Promise<GutenbergCatalog | null> => kept().get();
export const keepCatalogFresh = (): Promise<void> => kept().keepFresh();
