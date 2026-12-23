/**
 * Types shared by Collections sources (server adapters and the browser).
 * The browser never learns a file address: it sends a source name and an id, and the server does the rest.
 */

/** One book a source offers, ready for a card in the Collections window. */
export interface SourceEntry {
  /** The id inside the source, opaque to the browser: a Gutenberg number, say. Always sent back unchanged. */
  id: string;
  title: string;
  author: string | null;
  year: number | null;
  /** A short plain note, when the source offers one. */
  summary: string | null;
  /** Words, when the source or a quick reckoning knows them; zero when unknown, and the card then hides the reading time. */
  words: number;
  /** The format the server would fetch, when it is known before fetching: "epub" or "pdf". */
  format: string | null;
  /** The book's own page, linked from the card for the curious. */
  sourceUrl: string | null;
}

/** A catalogue DeepRead can search and take books from, on the server's own initiative. */
export interface BookSource {
  /** Stable name used in addresses: "gutenberg", say. */
  name: string;
  displayName: string;
  provider: string;
  licence: string;
  /** One page of answers for `query`; `cursor` is a page the source itself handed out earlier. */
  search(query: string, cursor: string | null): Promise<SourcePage>;
  /** What the source says about one book, by its id. */
  entry(id: string): Promise<SourceEntry | null>;
  /** The book's file, in a format DeepRead parses, with the magic bytes to prove it. */
  fetch(id: string): Promise<Uint8Array<ArrayBuffer>>;
}

/** One page of a source's answers: the entries, and how to ask for the page after. */
export interface SourcePage {
  entries: SourceEntry[];
  /** Cursor for the next page, or null at the end. Meaningless to the browser; sent back as it came. */
  cursor: string | null;
}

/** What one search of one source answers. */
export interface CollectionsResult {
  source: string;
  entries: SourceEntry[];
  cursor: string | null;
}

/** A source the Collections window may search, as the server describes itself. */
export interface CollectionsSource {
  /** Stable name used in addresses: "gutenberg", say. */
  name: string;
  displayName: string;
  provider: string;
  licence: string;
}
