// Project Gutenberg's whole catalogue, as the site itself publishes it: pg_catalog.csv, one row per work, refreshed
// daily by the site. Keeping the index here, beside DeepRead, turns "search the whole catalogue" from a round trip per
// query into instant answers with true totals, and turns the 50-odd thousand English works into category shelves the
// Collections window can show before anyone has typed a letter.
//
// The csv is 21 MB, cached in the data folder, and re-read once a week; if it cannot be had, the source falls back to
// the live OPDS feed so search never stops working.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { SourceEntry, SourceShelf } from "../../shared/collections.ts";

export const CATALOG_CSV = "https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv";
const REFRESH_MS = 7 * 24 * 60 * 60_000;
const UA = "DeepRead/0.1 (self-hosted reading app; one request per week)";

/** A csv text into rows of cells: quoted cells may hold commas, quotes (doubled) and newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

type Book = {
  id: string;
  title: string;
  author: string | null;
  year: number | null;
  shelves: string[];
  haystack: string;
};

/** The catalogue in memory: the 53 thousand English works, searchable and shelved. */
export class GutenbergCatalog {
  private readonly books: Book[] = [];
  private readonly byId = new Map<string, Book>();
  private readonly shelfNames = new Map<string, number>();

  constructor(csvText: string) {
    const rows = parseCsv(csvText);
    const header = rows[0] ?? [];
    const col = (name: string) => header.indexOf(name);
    const iType = col("Type");
    const iId = col("Text#");
    const iIssued = col("Issued");
    const iTitle = col("Title");
    const iLang = col("Language");
    const iAuthor = col("Authors");
    const iSubjects = col("Subjects");
    const iShelves = col("Bookshelves");
    for (let r = 1; r < rows.length; r++) {
      const cells = rows[r]!;
      if (cells[iType] !== "Text") continue;
      const lang = (cells[iLang] ?? "").trim();
      // The window reads and hears English: the English works are the catalogue it offers.
      if (lang !== "en" && lang !== "en-US") continue;
      const id = (cells[iId] ?? "").trim();
      const title = (cells[iTitle] ?? "").trim();
      if (!/^\d{1,6}$/.test(id) || !title) continue;
      const author = (cells[iAuthor] ?? "").trim() || null;
      const year = /^\d{4}/.exec(cells[iIssued] ?? "")?.[0];
      const shelves = (cells[iShelves] ?? "")
        .split(";")
        .map((shelf) => (shelf.trim().startsWith("Category:") ? shelf.trim().slice("Category:".length).trim() : shelf.trim()))
        .filter(Boolean);
      const book: Book = {
        id,
        title,
        author,
        year: year ? Number(year) : null,
        shelves,
        haystack: [title, author ?? "", cells[iSubjects] ?? "", shelves.join(" ")].join("\n").toLowerCase(),
      };
      this.books.push(book);
      this.byId.set(id, book);
      for (const shelf of shelves) this.shelfNames.set(shelf, (this.shelfNames.get(shelf) ?? 0) + 1);
    }
  }

  get size(): number {
    return this.books.length;
  }

  /** The card for a book already in the index, without asking the site anything. */
  card(id: string): SourceEntry | null {
    const book = this.byId.get(id);
    if (!book) return null;
    return {
      id: book.id,
      title: book.title,
      author: book.author,
      year: book.year,
      summary: null,
      words: 0,
      format: "epub",
      sourceUrl: `https://www.gutenberg.org/ebooks/${book.id}`,
    };
  }

  /** The shelves, largest first; "Newest arrivals" is not a shelf but the index order, and comes first when asked for. */
  shelves(): SourceShelf[] {
    return [...this.shelfNames.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  /**
   * Works whose title, author, subjects or shelves hold every word of `query`, best match first: a title that begins
   * with the words, then a title that holds them, then an author, then anything else that names them.
   */
  search(query: string, cursor: string | null, limit = 24): { entries: SourceEntry[]; cursor: string | null; total: number } {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
    const scored: Array<{ book: Book; score: number }> = [];
    for (const book of this.books) {
      if (!tokens.every((token) => book.haystack.includes(token))) continue;
      const lowerTitle = book.title.toLowerCase();
      let score = 0;
      for (const token of tokens) {
        if (lowerTitle.startsWith(token)) score += 4;
        else if (lowerTitle.includes(` ${token}`)) score += 3;
        else if (lowerTitle.includes(token)) score += 2;
        else if ((book.author ?? "").toLowerCase().includes(token)) score += 2;
        else score += 1;
      }
      scored.push({ book, score });
    }
    scored.sort((a, b) => b.score - a.score || Number(b.book.id) - Number(a.book.id));
    const from = cursor ? Number(cursor) : 0;
    const page = Number.isFinite(from) && from >= 0 ? scored.slice(from, from + limit) : [];
    const next = from + limit < scored.length ? String(from + limit) : null;
    return { entries: page.map(({ book }) => this.card(book.id)!), cursor: next, total: scored.length };
  }

  /** One page of one shelf; "new" is the works added to Gutenberg most recently. */
  browse(category: string | null, cursor: string | null, limit = 24): { entries: SourceEntry[]; cursor: string | null; total: number } {
    const from = cursor && /^\d{1,7}$/.test(cursor) ? Number(cursor) : 0;
    if (category === "new" || !category) {
      // Text# grows as works are added: the highest numbers are the newest arrivals.
      const ordered = [...this.books].sort((a, b) => Number(b.id) - Number(a.id));
      const page = ordered.slice(from, from + limit);
      return { entries: page.map((book) => this.card(book.id)!), cursor: from + limit < ordered.length ? String(from + limit) : null, total: ordered.length };
    }
    const matching = this.books.filter((book) => book.shelves.includes(category));
    const page = matching.slice(from, from + limit);
    return { entries: page.map((book) => this.card(book.id)!), cursor: from + limit < matching.length ? String(from + limit) : null, total: matching.length };
  }
}

let loading: Promise<GutenbergCatalog | null> | null = null;

/** The catalogue, fetched and cached once a week; null when neither a fresh copy nor the cache exists. */
export function gutenbergCatalog(): Promise<GutenbergCatalog | null> {
  loading ??= load().catch((error: unknown) => {
    console.warn("the Gutenberg catalogue could not be read:", error);
    loading = null;
    return null;
  });
  return loading;
}

async function load(): Promise<GutenbergCatalog | null> {
  const dir = resolve(process.env.DEEPREAD_DATA_DIR ?? "./data", "catalog");
  const file = join(dir, "gutenberg-csv");
  const fresh = (): string | null => {
    try {
      if (existsSync(file) && Date.now() - statSync(file).mtimeMs < REFRESH_MS) return readFileSync(file, "utf8");
    } catch {
      // A cache that cannot be read is fetched again below.
    }
    return null;
  };
  let csv = fresh();
  if (!csv) {
    const response = await fetch(CATALOG_CSV, { signal: AbortSignal.timeout(120_000), headers: { "user-agent": UA } });
    if (!response.ok) throw new Error(`pg_catalog.csv answered ${response.status}`);
    csv = await response.text();
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, csv);
  }
  const catalog = new GutenbergCatalog(csv);
  return catalog.size > 1000 ? catalog : null;
}
