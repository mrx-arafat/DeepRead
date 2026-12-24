// The Internet Archive as a Collections source: its texts that anyone may download without borrowing, which its
// search API counts at over a million EPUBs (scans of public-domain books, and uploads whose uploaders chose to share
// them). Search and shelf browsing go to archive.org's own advanced search; a book's file is picked from its metadata
// (the smallest real EPUB, so a 270 MB scan is not the first thing anyone downloads) and fetched straight from the
// item's own archive.org server.
import type { BookSource, SourceEntry, SourcePage, SourceShelf } from "../../shared/collections.ts";

const UA = "DeepRead/0.1 (self-hosted reading app; one book per reader request)";
const OPEN = "mediatype:texts AND format:EPUB AND NOT access-restricted-item:true";
const MAX_BYTES = 250 * 1024 * 1024;
const TIMEOUT_MS = 120_000;

type ArchiveDoc = { identifier?: unknown; title?: unknown; creator?: unknown; year?: unknown; downloads?: unknown };
type ArchiveFiles = { files?: Array<{ name?: unknown; format?: unknown; size?: unknown; private?: unknown }>; metadata?: { title?: unknown; creator?: unknown; year?: unknown } };

/** A user's words as archive.org's search understands them: whole terms joined with AND, nothing else passed through. */
function terms(query: string): string {
  return query
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((word) => `"${word}"`)
    .join(" AND ");
}

function text(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0].trim() || null;
  return null;
}

function cardFromDoc(doc: ArchiveDoc): SourceEntry | null {
  const id = text(doc.identifier);
  const title = text(doc.title);
  if (!id || !title) return null;
  const year = typeof doc.year === "number" ? doc.year : Number(/\d{4}/.exec(text(doc.year) ?? "")?.[0] ?? Number.NaN);
  return {
    id,
    title,
    author: text(doc.creator),
    year: Number.isFinite(year) && year > 0 ? year : null,
    summary: null,
    words: 0,
    format: "epub",
    sourceUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
  };
}

async function ask(url: URL): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(40_000), headers: { "user-agent": UA } });
  if (!response.ok) throw new Error(`${url.host} answered ${response.status}`);
  return (await response.json()) as unknown;
}

/** One search or shelf page of the archive's open EPUBs; `sort` decides whether the most downloaded lead. */
async function page(query: string, cursor: string | null, popular: boolean): Promise<SourcePage> {
  const start = cursor && /^\d{1,7}$/.test(cursor) ? Number(cursor) : 0;
  const url = new URL("https://archive.org/advancedsearch.php");
  url.searchParams.set("q", query ? `${query} AND ${OPEN}` : OPEN);
  for (const field of ["identifier", "title", "creator", "year"]) url.searchParams.append("fl[]", field);
  url.searchParams.set("rows", "24");
  url.searchParams.set("page", String(Math.floor(start / 24) + 1));
  url.searchParams.set("output", "json");
  if (popular) url.searchParams.set("sort[]", "downloads desc");
  const payload = (await ask(url)) as { response?: { numFound?: number; docs?: ArchiveDoc[]; start?: number } };
  const docs = payload.response?.docs ?? [];
  const total = typeof payload.response?.numFound === "number" ? payload.response!.numFound! : null;
  const entries = docs.map(cardFromDoc).filter((entry): entry is SourceEntry => entry !== null);
  const next = start + 24 < (total ?? Number.POSITIVE_INFINITY) && entries.length === 24 ? String(start + 24) : null;
  return { entries, cursor: next, total };
}

/** The smallest real EPUB in an item's file list: likely the plain text one, not the page scans. */
async function pickEpub(id: string): Promise<{ name: string; size: number } | null> {
  const meta = (await ask(new URL(`https://archive.org/metadata/${encodeURIComponent(id)}`))) as ArchiveFiles;
  const epubs = (meta.files ?? [])
    .filter((file) => /\.epub$/i.test(String(file.name ?? "")) && file.private !== "true")
    .map((file) => ({ name: String(file.name), size: Number(file.size) || 0 }))
    .filter((file) => file.size > 10_000)
    .sort((a, b) => a.size - b.size);
  return epubs[0] ?? null;
}

/** Downloads from archive.org only, redirects followed by hand and checked at every hop. */
export async function fetchArchiveFile(id: string, name: string): Promise<Uint8Array<ArrayBuffer>> {
  let url = new URL(`https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(name)}`);
  const request = fetch;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop <= 4; hop++) {
    const host = url.hostname;
    if (url.protocol !== "https:" || (host !== "archive.org" && !host.endsWith(".archive.org"))) throw new Error(`refused address ${url.href}`);
    const response = await request(url, { redirect: "manual", signal, headers: { "user-agent": UA } });
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      await response.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`archive.org answered ${response.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw new Error("this book's scan is larger than DeepRead takes (250 MB)");
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(Buffer.concat(chunks));
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("archive.org did not answer with an EPUB");
    return bytes;
  }
  throw new Error("too many redirects from archive.org");
}

let counted: { at: number; total: number } | null = null;

export function archive(): BookSource {
  return {
    name: "archive",
    displayName: "Internet Archive",
    provider: "archive.org",
    licence: "Openly downloadable scans; rights vary by upload.",
    note: () => "More than a million openly downloadable EPUBs; scans vary in quality.",
    ready: () => true,

    async search(query: string, cursor: string | null): Promise<SourcePage> {
      // Most downloaded first: relevance alone leads with theses that mention the words, not the book itself.
      return await page(terms(query), cursor, true);
    },

    async browse(category: string | null, cursor: string | null): Promise<SourcePage> {
      // One shelf deserves the name: the archive's most downloaded books lead with the classics everyone starts with.
      return await page("", cursor, category === "popular" || !category);
    },

    async shelves(): Promise<SourceShelf[]> {
      return [{ name: "popular", count: (await this.count()) ?? 0 }];
    },

    async entry(id: string): Promise<SourceEntry | null> {
      if (!/^[A-Za-z0-9._-]{1,200}$/.test(id)) return null;
      const meta = (await ask(new URL(`https://archive.org/metadata/${encodeURIComponent(id)}`))) as ArchiveFiles;
      const title = text(meta.metadata?.title);
      if (!title) return null;
      return {
        id,
        title,
        author: text(meta.metadata?.creator),
        year: Number(/\d{4}/.exec(text(meta.metadata?.year) ?? "")?.[0] ?? Number.NaN) || null,
        summary: null,
        words: 0,
        format: "epub",
        sourceUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
      };
    },

    async fetch(id: string): Promise<Uint8Array<ArrayBuffer>> {
      if (!/^[A-Za-z0-9._-]{1,200}$/.test(id)) throw new Error("no such book in this source");
      const epub = await pickEpub(id);
      if (!epub) throw new Error("this archive item has no downloadable EPUB");
      if (epub.size > MAX_BYTES) throw new Error("this book's scan is larger than DeepRead takes (250 MB)");
      return await fetchArchiveFile(id, epub.name);
    },

    async count(): Promise<number | null> {
      if (counted && Date.now() - counted.at < 6 * 60 * 60_000) return counted.total;
      try {
        const url = new URL("https://archive.org/advancedsearch.php");
        url.searchParams.set("q", OPEN);
        url.searchParams.set("rows", "0");
        url.searchParams.set("output", "json");
        const payload = (await ask(url)) as { response?: { numFound?: number } };
        const total = typeof payload.response?.numFound === "number" ? payload.response.numFound : null;
        if (total !== null) counted = { at: Date.now(), total };
        return total;
      } catch {
        return counted?.total ?? null;
      }
    },
  } as BookSource & { count(): Promise<number | null> };
}
