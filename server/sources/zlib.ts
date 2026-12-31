// Z-Library as a Collections source, through the eAPI its mobile apps use (the research annex has the full map).
// Search works with no account on the right domain: the server walks a list of Z-Library fronts (zlib.bz answered
// today; z-lib.sk and others sit behind the DiamWall wall that bounces non-browser clients) and skips any front that
// does not answer with the API's own JSON envelope. Adding a book needs the reader's Z-Library session: the two
// remix cookies copied from a signed-in browser, or an email and password, in the server's settings
// (ZLIB_SESSION_USER_ID and ZLIB_SESSION_KEY, or ZLIB_EMAIL and ZLIB_PASSWORD). Nothing is downloaded without one,
// and a missing session is said plainly instead of being hidden.
import type { BookSource, SourceEntry, SourcePage } from "../../shared/collections.ts";

/** Thrown when a book is asked for and no account is set: the window shows what to do about it. */
export class ZlibNeedsAccount extends Error {
  /** For a reader who can do nothing about the server's settings. */
  readonly readerMessage = "Books from Z-Library cannot be added here yet. Ask the admin to turn this on.";

  constructor() {
    super("Adding a Z-Library book needs a Z-Library sign-in in the server settings (ZLIB_SESSION_USER_ID and ZLIB_SESSION_KEY, or ZLIB_EMAIL and ZLIB_PASSWORD).");
    this.name = "ZlibNeedsAccount";
  }
}

/** Where the eAPI may live, walked in order: zlib.bz answers directly today. */
const domains = (): string[] =>
  (process.env.ZLIB_DOMAINS ?? "https://zlib.bz")
    .split(",")
    .map((domain) => domain.trim().replace(/\/+$/, ""))
    .filter((domain) => /^https:\/\/[a-z0-9.-]+$/i.test(domain));

const UA = "DeepRead/0.1 (self-hosted reading app; user-initiated)";
const MAX_BYTES = 250 * 1024 * 1024;
const PAGE = 24;

type Envelope = { success?: number; error?: string; [key: string]: unknown };
type ZBook = { id?: unknown; hash?: unknown; title?: unknown; author?: unknown; year?: unknown; extension?: unknown; href?: unknown; cover?: unknown; description?: unknown };

let lastGood: string | null = null;

/** One eAPI call against the first front that answers with a real envelope; never follows redirects (cookies stay put). */
async function call(path: string, options: { method?: string; form?: Record<string, string | string[]>; session?: { id: string; key: string } } = {}): Promise<Envelope> {
  const list = domains();
  if (list.length === 0) throw new Error("No Z-Library domains are configured.");
  const ordered = lastGood && list.includes(lastGood) ? [lastGood, ...list.filter((d) => d !== lastGood)] : list;
  const headers: Record<string, string> = { "user-agent": UA, accept: "application/json", source: "android" };
  let body: string | undefined;
  if (options.form) {
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(options.form)) {
      for (const item of Array.isArray(value) ? value : [value]) params.append(name, item);
    }
    body = params.toString();
    headers["content-type"] = "application/x-www-form-urlencoded";
  }
  if (options.session) headers.cookie = `remix_userid=${options.session.id}; remix_userkey=${options.session.key}`;
  const problems: string[] = [];
  for (const base of ordered) {
    try {
      const response = await fetch(`${base}${path}`, {
        method: options.method ?? "GET",
        body,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(25_000),
      });
      if (response.status >= 300 && response.status < 400) {
        problems.push(`${base}: wall (${response.status})`);
        await response.body?.cancel();
        continue;
      }
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        problems.push(`${base}: not the eAPI (${response.status})`);
        continue;
      }
      if (typeof payload !== "object" || payload === null || !("success" in payload)) {
        problems.push(`${base}: not the eAPI (${response.status})`);
        continue;
      }
      lastGood = base;
      return payload as Envelope;
    } catch (error) {
      problems.push(`${base}: ${error instanceof Error ? error.message : "unreachable"}`);
    }
  }
  throw new Error(`No Z-Library front answered (${problems.join("; ")}).`);
}

let session: { from: string; id: string; key: string } | null = null;

function configured(): { email?: string; password?: string; id?: string; key?: string } {
  const env = process.env;
  return {
    email: env.ZLIB_EMAIL?.trim() || undefined,
    password: env.ZLIB_PASSWORD || undefined,
    id: env.ZLIB_SESSION_USER_ID?.trim() || undefined,
    key: env.ZLIB_SESSION_KEY?.trim() || undefined,
  };
}

function hasSession(): boolean {
  const c = configured();
  return Boolean((c.email && c.password) || (c.id && c.key));
}

async function getSession(): Promise<{ id: string; key: string }> {
  const c = configured();
  if (!c.email || !c.password) {
    if (c.id && c.key) return { id: c.id, key: c.key };
    throw new ZlibNeedsAccount();
  }
  const stamp = `${c.email}\n${c.password}`;
  if (session && session.from === stamp) return { id: session.id, key: session.key };
  const payload = await call("/eapi/user/login", { method: "POST", form: { email: c.email, password: c.password } });
  const user = (payload.user ?? {}) as Record<string, unknown>;
  const id = typeof user.id === "string" || typeof user.id === "number" ? String(user.id) : "";
  const key = typeof user.remix_userkey === "string" ? user.remix_userkey : typeof user.remix_user_key === "string" ? user.remix_user_key : "";
  if (payload.success !== 1 || !id || !key) throw new Error(`Z-Library sign-in was refused: ${payload.error ?? "no session returned"}`);
  session = { from: stamp, id, key };
  return { id, key };
}

const REJECTED = new Set(["invalid credentials", "please login"]);

async function authedGet(path: string): Promise<Envelope> {
  const payload = await call(path, { session: await getSession() });
  if (payload.success === 1) return payload;
  if (REJECTED.has(String(payload.error ?? "").toLowerCase())) {
    session = null;
    return await call(path, { session: await getSession() });
  }
  return payload;
}

function card(book: ZBook): SourceEntry | null {
  const id = String(book.id ?? "");
  const hash = String(book.hash ?? "");
  const title = typeof book.title === "string" ? book.title.trim() : "";
  if (!/^\d{1,20}$/.test(id) || !/^[0-9A-Za-z]{1,64}$/.test(hash) || !title) return null;
  const year = typeof book.year === "number" ? book.year : Number(/\d{4}/.exec(String(book.year ?? ""))?.[0] ?? Number.NaN);
  const extension = typeof book.extension === "string" ? book.extension.toLowerCase() : "";
  return {
    // The pair the eAPI needs back for details and files: "id:hash".
    id: `${id}:${hash}`,
    title,
    author: typeof book.author === "string" && book.author.trim() ? book.author.trim() : null,
    year: Number.isFinite(year) && year > 0 ? year : null,
    summary: typeof book.description === "string" && book.description.trim() ? book.description.trim().slice(0, 400) : null,
    words: 0,
    format: extension === "epub" || extension === "pdf" ? extension : extension || null,
    sourceUrl: typeof book.href === "string" && /^https:\/\//.test(book.href) ? book.href : null,
  };
}

function splitRef(id: string): { id: string; hash: string } | null {
  const match = /^(\d{1,20}):([0-9A-Za-z]{1,64})$/.exec(id);
  return match ? { id: match[1]!, hash: match[2]! } : null;
}

/** The file from the CDN link the eAPI hands over; the link itself needs no cookies, redirects are checked by hand. */
async function fetchLink(link: string): Promise<Uint8Array<ArrayBuffer>> {
  let url = new URL(link);
  for (let hop = 0; hop <= 4; hop++) {
    if (url.protocol !== "https:") throw new Error(`refused address ${url.href}`);
    const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(120_000), headers: { "user-agent": UA } });
    const next = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && next) {
      await response.body?.cancel();
      url = new URL(next, url);
      continue;
    }
    if (!response.ok || !response.body) throw new Error(`the Z-Library file answered ${response.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > MAX_BYTES) throw new Error("this file is larger than DeepRead takes (250 MB)");
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(Buffer.concat(chunks));
    const pdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
    const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
    if (!pdf && !zip) throw new Error("Z-Library did not answer with the book (its page came instead)");
    return bytes;
  }
  throw new Error("too many redirects from the Z-Library file");
}

export function estimateCover(book: ZBook): string | null {
  return typeof book.cover === "string" && /^https:\/\//.test(book.cover) ? book.cover : null;
}

export function zlib(): BookSource {
  return {
    name: "zlib",
    displayName: "Z-Library",
    provider: "z-library",
    licence: "Mostly copyrighted works, shared without a licence from their rights holders.",
    note: () => (hasSession() ? "Millions of modern books. Your Z-Library account signs the downloads." : "Millions of modern books. They cannot be added here until whoever set up DeepRead turns this on."),
    ready: () => hasSession(),
    count: () => zlibCount(),

    async search(query: string, cursor: string | null): Promise<SourcePage> {
      const page = cursor && /^\d{1,4}$/.test(cursor) ? Number(cursor) : 1;
      const payload = await call("/eapi/book/search", {
        method: "POST",
        form: { message: query, page: String(page), limit: String(PAGE), "extensions[]": ["epub", "pdf"] },
      });
      if (payload.success !== 1) throw new Error(`Z-Library search failed: ${payload.error ?? "refused"}`);
      const books = Array.isArray(payload.books) ? (payload.books as ZBook[]) : [];
      const entries = books.map(card).filter((entry): entry is SourceEntry => entry !== null);
      return { entries, cursor: books.length === PAGE ? String(page + 1) : null, total: null };
    },

    async entry(id: string): Promise<SourceEntry | null> {
      const ref = splitRef(id);
      if (!ref) return null;
      try {
        const payload = await call(`/eapi/book/${ref.id}/${ref.hash}`);
        if (payload.success !== 1 || typeof payload.book !== "object" || payload.book === null) return null;
        return card(payload.book as ZBook);
      } catch {
        return null;
      }
    },

    async fetch(id: string): Promise<Uint8Array<ArrayBuffer>> {
      const ref = splitRef(id);
      if (!ref) throw new Error("no such book in this source");
      if (!hasSession()) throw new ZlibNeedsAccount();
      const payload = await authedGet(`/eapi/book/${ref.id}/${ref.hash}/file`);
      if (payload.success !== 1) throw new Error(`Z-Library refused the download: ${payload.error ?? "refused"}`);
      const file = (payload.file ?? {}) as Record<string, unknown>;
      const link = typeof file.downloadLink === "string" ? file.downloadLink : typeof payload.downloadLink === "string" ? payload.downloadLink : null;
      if (!link) throw new Error("Z-Library did not return a download link");
      return await fetchLink(link);
    },
  };
}

/** How many books the library holds, for the window's one-line note; asked once and remembered. */
let knownCount: { at: number; total: number } | null = null;
export async function zlibCount(): Promise<number | null> {
  if (knownCount && Date.now() - knownCount.at < 24 * 60 * 60_000) return knownCount.total;
  try {
    const payload = await call("/eapi/info");
    const total = typeof payload.books === "number" ? payload.books : null;
    if (total !== null) knownCount = { at: Date.now(), total };
    return total;
  } catch {
    return knownCount?.total ?? null;
  }
}
