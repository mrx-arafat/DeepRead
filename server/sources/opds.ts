// A Collections source that speaks OPDS, the catalogue feed Calibre's server, Project Gutenberg, Standard Ebooks and
// hundreds of libraries publish. One reader here covers all of them: search and paging on the feed, one entry's page
// for its details, and the acquisition link for the file itself. Gutenberg is the source the Collections window
// ships with; the same reader takes any further library the server is told about (see registry.ts).
//
// Everything a feed says is treated as a suggestion, not a command: the file is only ever fetched from the source's
// own https origin, redirects are followed by hand and re-checked on every hop, and a book id is checked to look
// like one before it is put into an address. The browser names a source and an id, never an address.
import type { BookSource, SourceEntry, SourcePage } from "../../shared/collections.ts";
import { acquisitionLink, readFeed, type FeedEntry } from "./atomFeed.ts";
import { SignInRefused, SourceSays } from "./kept.ts";

/** The file sizes books really are; larger is a scan we do not want, or a mistake. */
export const SOURCE_MAX_BYTES = 20 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const MAX_HOPS = 3;
const UA = "DeepRead/0.1 (self-hosted reading app; one book per reader request)";
/** How many characters of a page's text the summary keeps, so a card stays a card. */
const SUMMARY_CAP = 500;

export type OpdsConfig = {
  /** Stable name used in addresses: "gutenberg", say. */
  name: string;
  displayName: string;
  provider: string;
  licence: string;
  /** Where the feed lives, https only: https://www.gutenberg.org/ebooks/ for Gutenberg. */
  base: URL;
  /** The card id of a feed entry, when the source offers one ("1342" out of ".../ebooks/1342.opds", say). */
  idOf: (entryId: string) => string | null;
  /** What an id must look like, checked before it is put anywhere near an address. */
  idPattern: RegExp;
  /** Where an id's own feed page lives under the base. */
  entryPath: (id: string) => string | null;
  /** Finds the sentences on what the book is about in an entry's text, where the feed mixes them with everything else. */
  summaryOf?: (text: string) => string | null;
  /** How a search begins, when the source's feed has a search at all. */
  searchPath?: (query: string) => string;
  fetcher?: typeof fetch;
  username?: string;
  password?: string;
  /** The setting its sign-in is in, for a library that may want one. */
  setting?: string;
};

/** A page or file that did not come: 401 and 403 from a library that may want a sign-in are about that sign-in. */
function noAnswer(url: URL, status: number, { setting }: OpdsConfig): Error {
  const message = `${url.href} answered ${status}`;
  return setting && (status === 401 || status === 403) ? new SignInRefused(message, setting) : new Error(message);
}

/** Hosts that are ways of reaching this same computer, not a library: refused in a source's address. */
export function isPrivateHost(hostname: string): boolean {
  const name = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return (
    name === "localhost" ||
    name === "127.0.0.1" ||
    name === "::1" ||
    /^0\./.test(name) ||
    /^10\./.test(name) ||
    /^169\.254\./.test(name) ||
    /^192\.168\./.test(name) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(name) ||
    /^f[cd][0-9a-f]{2}:/i.test(name)
  );
}

function allowedHop(url: URL, base: URL): boolean {
  return url.origin === base.origin && (url.protocol === "https:" || url.protocol === "http:") && !isPrivateHost(url.hostname) && !url.username && !url.password;
}

/** `href` against `base`, when it lands on the same origin and nowhere private. */
export function safeJoin(href: string, base: URL): URL | null {
  try {
    const url = new URL(href, base);
    if (!allowedHop(url, base)) return null;
    return url;
  } catch {
    return null;
  }
}

/** Turns one feed entry into a card, or null when the feed says too little about it to show.
 * `knownId` is the book's id when the caller already knows it (an entry's own page names its entries with
 * opaque ids like urn:gutenberg:1342:2, while the page's address already carries the number). */
export function entryToCard(entry: FeedEntry, base: URL, config: OpdsConfig, knownId?: string): SourceEntry | null {
  const title = entry.title?.trim();
  const raw = entry.entryId;
  const id = knownId ?? (raw ? config.idOf(raw) : null);
  if (!id || !title) return null;
  const file = acquisitionLink(entry);
  const format = file ? (file.type?.includes("pdf") ? "pdf" : file.type?.includes("epub") ? "epub" : null) : null;
  // Gutenberg's search feed says the author where other feeds put the summary ("Charles Dickens", not a sentence).
  let author = entry.author?.trim() || null;
  const said = entry.summary?.trim() ?? "";
  let summary = (config.summaryOf ? config.summaryOf(said) : said.slice(0, SUMMARY_CAP)) || null;
  if (!author && said && said.length <= 80 && !/[.!?]/.test(said)) {
    author = said;
    summary = null;
  }
  return {
    id,
    title,
    author,
    year: entry.year,
    summary,
    // Words are unknown until the book is parsed; zero hides the reading time on the card.
    words: 0,
    format,
    sourceUrl: raw ? (safeJoin(raw, base)?.href ?? null) : null,
  };
}

/** Bytes from this source's own origin only, redirects followed by hand and re-checked like catalog-fetch does. */
export async function fetchFrom(base: URL, address: URL, config: OpdsConfig, expectZip: boolean): Promise<Uint8Array<ArrayBuffer>> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const request = config.fetcher ?? fetch;
  let url = address;
  const headers: Record<string, string> = { "user-agent": UA };
  if (config.username && config.password) headers.authorization = `Basic ${btoa(`${config.username}:${config.password}`)}`;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!allowedHop(url, base)) throw new Error(`refused address ${url.href}`);
    const response = await request(url.href, { redirect: "manual", signal, headers });
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      await response.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    if (!response.ok || !response.body) throw noAnswer(url, response.status, config);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > SOURCE_MAX_BYTES) throw new SourceSays(`This book is larger than DeepRead takes from ${config.provider} (20 MB).`);
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(Buffer.concat(chunks));
    if (expectZip && (bytes[0] !== 0x50 || bytes[1] !== 0x4b)) throw new Error(`${url.href} did not answer with an EPUB`);
    return bytes;
  }
  throw new Error(`too many redirects from ${address.href}`);
}

/** Headers the source's feed wants: ours to say, credentials when there are any. */
function feedHeaders(config: OpdsConfig): Record<string, string> {
  const headers: Record<string, string> = { "user-agent": UA, accept: "application/atom+xml" };
  if (config.username && config.password) headers.authorization = `Basic ${btoa(`${config.username}:${config.password}`)}`;
  return headers;
}

/** One OPDS catalogue as a Collections source. */
export function opdsSource(config: OpdsConfig): BookSource {
  const getText = async (url: URL): Promise<string> => {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    const request = config.fetcher ?? fetch;
    let where = url;
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      if (!allowedHop(where, config.base)) throw new Error(`refused address ${where.href}`);
      const response = await request(where.href, { redirect: "manual", signal, headers: feedHeaders(config) });
      const next = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && next) {
        await response.body?.cancel();
        where = new URL(next, where);
        continue;
      }
      if (!response.ok) throw noAnswer(where, response.status, config);
      return await response.text();
    }
    throw new Error(`too many redirects from ${url.href}`);
  };
  const entryPage = async (id: string): Promise<URL | null> => {
    // A book id goes into an address only after it has been checked to look like one.
    if (!config.idPattern.test(id)) return null;
    const path = config.entryPath(id);
    return path ? new URL(path, config.base) : null;
  };

  return {
    name: config.name,
    displayName: config.displayName,
    provider: config.provider,
    licence: config.licence,
    note: () => null,

    async search(query: string, cursor: string | null): Promise<SourcePage> {
      if (!config.searchPath) return { entries: [], cursor: null };
      // The cursor is the page's own start_index; anything else about it is refused, not interpreted.
      const startIndex = cursor === null ? 0 : /^\d{1,6}$/.test(cursor) ? Number(cursor) : null;
      if (startIndex === null) throw new Error("bad cursor");
      const address = new URL(config.searchPath(query), config.base);
      if (startIndex) address.searchParams.set("start_index", String(startIndex));
      const feed = readFeed(await getText(address));
      const entries = feed.entries
        .map((entry) => entryToCard(entry, address, config))
        .filter((entry): entry is SourceEntry => entry !== null);
      const next = feed.next ? safeJoin(feed.next, address) : null;
      return {
        entries,
        cursor: next && entries.length > 0 ? (next.searchParams.get("start_index") ?? null) : null,
      };
    },

    async entry(id: string): Promise<SourceEntry | null> {
      const where = await entryPage(id);
      if (!where) return null;
      const feed = readFeed(await getText(where));
      const raw = feed.entries[0];
      if (!raw) return null;
      const card = entryToCard(raw, where, config, id);
      if (card) card.sourceUrl = where.href;
      return card;
    },

    async fetch(id: string): Promise<Uint8Array<ArrayBuffer>> {
      const where = await entryPage(id);
      if (!where) throw new Error("no such book in this source");
      const feed = readFeed(await getText(where));
      const raw = feed.entries[0];
      const file = raw ? acquisitionLink(raw) : null;
      const href = file?.href;
      if (!raw || !file || !href) throw new SourceSays(`${config.provider} has no EPUB or PDF of this book.`);
      const address = safeJoin(href, where);
      if (!address) throw new Error("the file's address is not this source's");
      const wantZip = !(file.type?.includes("pdf") ?? false);
      return await fetchFrom(config.base, address, config, wantZip);
    },
  };
}
