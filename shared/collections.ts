/**
 * Types shared by Collections sources (server adapters and the browser).
 * The browser never learns a file address: it sends a source name and an id, and the server does the rest.
 */

/** One book a source offers, ready for a card in the Collections window. */
export interface SourceEntry {
  /** The id inside the source, opaque to the browser: a Gutenberg number, say. Always sent back unchanged. */
  id: string;
  title: string;
  /** Who wrote it, named as a cover would. */
  author: string | null;
  /** The year of the edition, when the source knows it. */
  year: number | null;
  /** What tells this edition from another of the same book: "Translated by Constance Garnett". */
  edition?: string | null;
  /** A few plain sentences on what it is about, when the source offers them. */
  summary: string | null;
  /** Who says so, when that is worth knowing: "Automatic summary by Project Gutenberg". */
  summaryBy?: string;
  /** Words, when known; zero when unknown, and the card then hides the reading time. */
  words: number;
  /** The format the server would fetch, when it is known before fetching: "epub" or "pdf". */
  format: string | null;
  /** The book's own page, linked from the card for the curious. */
  sourceUrl: string | null;
  /** What kind of book it is, in two or three plain words each. */
  tags?: string[];
}

/** One page of a source's answers: the entries, and how to ask for the page after. */
export interface SourcePage {
  entries: SourceEntry[];
  /** Cursor for the next page, or null at the end. Meaningless to the browser; sent back as it came. */
  cursor: string | null;
  /** How many answers the source says it has in all, when it says. */
  total?: number | null;
}

/** One category of a source's shelves, with how many books sit on it. */
export interface SourceShelf {
  /** The source's own name for it, sent back to browse it. */
  name: string;
  count: number;
  /** What the window calls it. */
  label: string;
  /** The heading it stands under among all the shelves. */
  group?: string;
  /** One of the few offered before all the shelves are opened. */
  front?: boolean;
}

/** A source the Collections window may search, as the server describes itself. */
export interface CollectionsSource {
  /** Stable name used in addresses: "gutenberg", say. */
  name: string;
  displayName: string;
  provider: string;
  licence: string;
  /** Something short and honest under the name: how many books it holds, or what adding needs. */
  note: string | null;
  /** Whether the server can bring this source's files right now (search works either way). */
  ready: boolean;
  /** Whether it has shelves to look through before anything is typed. */
  browses: boolean;
}

/** A catalogue DeepRead can search and take books from, on the server's own initiative. */
export interface BookSource {
  /** Stable name used in addresses: "gutenberg", say. */
  name: string;
  displayName: string;
  provider: string;
  licence: string;
  /** The honest line under the name in the window. */
  note(): string | null;
  /** Whether this source's files can be brought right now. */
  ready(): boolean;
  /** Called once as the server comes up: a source with something slow to read starts on it. */
  warm?(): void;
  /** How many books the source says it holds, when it can say cheaply. */
  count?(): Promise<number | null>;
  /** One page of answers for `query`; `cursor` is a page the source itself handed out earlier. */
  search(query: string, cursor: string | null): Promise<SourcePage>;
  /** One page of one category of the source's shelves, when the source browses by category. */
  browse?(category: string | null, cursor: string | null): Promise<SourcePage>;
  /** The source's categories, in the order to offer them, when it has any. */
  shelves?(): Promise<SourceShelf[]>;
  /** What the source says about one book, by its id. */
  entry(id: string): Promise<SourceEntry | null>;
  /** The book's file, in a format DeepRead parses, with the magic bytes to prove it. */
  fetch(id: string): Promise<Uint8Array<ArrayBuffer>>;
}
