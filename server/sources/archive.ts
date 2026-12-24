// The Internet Archive as a Collections source: its texts that anyone may download without borrowing, which its
// search API counts at over a million EPUBs (scans of public-domain books, and uploads whose uploaders chose to share
// them). Search and shelf browsing go to archive.org's own advanced search; a book's file is picked from its metadata
// (the smallest real EPUB, so a 270 MB scan is not the first thing anyone downloads) and fetched straight from the
// item's own archive.org server.
import type { BookSource, SourceEntry, SourcePage, SourceShelf } from "../../shared/collections.ts";
import { keep, SourceSays } from "./kept.ts";
import { fold, plainAuthor, plainTitle, shortSummary } from "./plain.ts";

const UA = "DeepRead/0.1 (self-hosted reading app; one book per reader request)";
const OPEN = "mediatype:texts AND format:EPUB AND NOT access-restricted-item:true";
const MAX_BYTES = 250 * 1024 * 1024;
const TIMEOUT_MS = 120_000;
/** A search someone is waiting on: past this they are better told than kept waiting. It usually answers in a second. */
const SEARCH_MS = 8_000;
const ASK_MS = 20_000;
const HOUR = 60 * 60_000;
const PAGE = 24;

type ArchiveDoc = { identifier?: unknown; title?: unknown; creator?: unknown; year?: unknown; description?: unknown; subject?: unknown };
type ArchiveFiles = { files?: Array<{ name?: unknown; format?: unknown; size?: unknown; private?: unknown }>; metadata?: ArchiveDoc };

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

const all = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((each): each is string => typeof each === "string").map((each) => each.trim()).filter(Boolean);

/** Notes about the scan or the paper book ("xiv, 370 pages ; 18 cm"), not about what is in it. */
const ABOUT_THE_SCAN = /^(?:book digitized|digitized|scanned|includes? (?:bibliograph|index)|bibliograph|addeddate|title from|originally published|reprint|\W*\d|\W*v(?:ol)?\.|[ivxlc]+,\s*\[?\d+)/i;

/** An uploader's subject words, those short and plain enough to say what kind of book it is. */
function tagsFrom(value: unknown): string[] {
  const words = all(value).flatMap((each) => each.split(/[;,]|--/)).map((each) => each.trim());
  const plain = words.filter((each) => /^\p{L}[\p{L} '&-]{2,23}$/u.test(each));
  return [...new Set(plain.map((each) => each[0]!.toUpperCase() + each.slice(1)))].slice(0, 3);
}

function cardFrom(id: string, doc: ArchiveDoc): SourceEntry | null {
  const title = plainTitle(all(doc.title)[0] ?? "");
  if (!title) return null;
  const year = Number(/\d{4}/.exec(String(typeof doc.year === "number" ? doc.year : (all(doc.year)[0] ?? "")))?.[0]);
  const about = shortSummary(all(doc.description).join(" "));
  return {
    id,
    title,
    author: plainAuthor(all(doc.creator).join("; ")),
    year: year > 0 ? year : null,
    summary: about && !ABOUT_THE_SCAN.test(about) ? about : null,
    words: 0,
    format: "epub",
    sourceUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
    tags: tagsFrom(doc.subject),
  };
}

/** Different books first: the same book scanned a dozen times would otherwise fill a page. The other scans follow. */
export function editionsLast(entries: SourceEntry[]): SourceEntry[] {
  const seen = new Set<string>();
  const first: SourceEntry[] = [];
  const again: SourceEntry[] = [];
  for (const entry of entries) {
    const key = `${fold(entry.title.split(/[:;(]/, 1)[0]!)}|${fold(entry.author ?? "")}`;
    if (seen.has(key)) again.push({ ...entry, edition: entry.year ? `Another edition, ${entry.year}` : "Another edition" });
    else first.push(entry);
    seen.add(key);
  }
  return [...first, ...again];
}

async function ask(url: URL, waitMs = ASK_MS): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(waitMs), headers: { "user-agent": UA } });
  if (!response.ok) throw new Error(`${url.host} answered ${response.status}`);
  return (await response.json()) as unknown;
}

/** One page of the archive's open EPUBs, the most downloaded first: relevance alone leads with theses that mention the words. */
async function page(query: string, cursor: string | null, waitMs: number): Promise<SourcePage> {
  const start = cursor && /^\d{1,7}$/.test(cursor) ? Number(cursor) : 0;
  const url = new URL("https://archive.org/advancedsearch.php");
  url.searchParams.set("q", query ? `${query} AND ${OPEN}` : OPEN);
  for (const field of ["identifier", "title", "creator", "year", "description", "subject"]) url.searchParams.append("fl[]", field);
  url.searchParams.set("rows", String(PAGE));
  url.searchParams.set("page", String(Math.floor(start / PAGE) + 1));
  url.searchParams.set("output", "json");
  url.searchParams.set("sort[]", "downloads desc");
  const payload = (await ask(url, waitMs)) as { response?: { numFound?: number; docs?: ArchiveDoc[] } };
  const docs = payload.response?.docs;
  if (!docs) throw new Error("archive.org answered without a list of books");
  const total = typeof payload.response?.numFound === "number" ? payload.response.numFound : null;
  const entries = docs.flatMap((doc) => {
    const id = all(doc.identifier)[0];
    const card = id ? cardFrom(id, doc) : null;
    return card ? [card] : [];
  });
  // A page can hold a nameless item that makes no card, so what the archive sent decides whether there is more.
  const next = docs.length === PAGE && start + PAGE < (total ?? Number.POSITIVE_INFINITY) ? String(start + PAGE) : null;
  return { entries: editionsLast(entries), cursor: next, total };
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
      if (size > MAX_BYTES) throw new SourceSays("This scan is larger than DeepRead takes (250 MB). Try another edition.");
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(Buffer.concat(chunks));
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("archive.org did not answer with an EPUB");
    return bytes;
  }
  throw new Error("too many redirects from archive.org");
}

/** The same words asked again within ten minutes, by anyone, are answered from here. */
const searches = keep<SourcePage>(80, HOUR / 6);
/** Its shelf changes slowly and takes a second or more to ask for: a kept page is shown at once and renewed behind it. */
const shelfPages = keep<SourcePage>(40, 6 * HOUR);
const popular = (cursor: string | null): Promise<SourcePage> => shelfPages(cursor ?? "", () => page("", cursor, ASK_MS));

export function archive(): BookSource {
  return {
    name: "archive",
    displayName: "Internet Archive",
    provider: "archive.org",
    licence: "Free to download. Rights differ from book to book.",
    note: () => "Old books scanned by libraries. Some scans read better than others.",
    ready: () => true,
    // The shelf every reader sees first, asked for before the first of them does.
    warm: () => void popular(null).catch((error: unknown) => console.warn("the Internet Archive's shelf is not ready yet:", error)),

    async search(query: string, cursor: string | null): Promise<SourcePage> {
      const asked = terms(query);
      if (!asked) return { entries: [], cursor: null, total: 0 };
      return await searches(`${asked.toLowerCase()}|${cursor ?? ""}`, () => page(asked, cursor, SEARCH_MS));
    },

    // One shelf deserves the name: the most downloaded books lead with the classics everyone starts with.
    browse: (_shelf: string | null, cursor: string | null): Promise<SourcePage> => popular(cursor),

    async shelves(): Promise<SourceShelf[]> {
      return [{ name: "popular", label: "Most downloaded", count: (await popular(null)).total ?? 0, front: true }];
    },

    async entry(id: string): Promise<SourceEntry | null> {
      if (!/^[A-Za-z0-9._-]{1,200}$/.test(id)) return null;
      const meta = (await ask(new URL(`https://archive.org/metadata/${encodeURIComponent(id)}`))) as ArchiveFiles;
      return meta.metadata ? cardFrom(id, meta.metadata) : null;
    },

    async fetch(id: string): Promise<Uint8Array<ArrayBuffer>> {
      if (!/^[A-Za-z0-9._-]{1,200}$/.test(id)) throw new Error("no such book in this source");
      const epub = await pickEpub(id);
      if (!epub) throw new SourceSays("The Internet Archive has no EPUB of this scan. Try another edition.");
      if (epub.size > MAX_BYTES) throw new SourceSays("This scan is larger than DeepRead takes (250 MB). Try another edition.");
      return await fetchArchiveFile(id, epub.name);
    },

    count: async (): Promise<number | null> => (await popular(null)).total ?? null,
  };
}
