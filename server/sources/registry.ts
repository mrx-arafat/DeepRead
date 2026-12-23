// The Collections sources this server offers, in one place. Project Gutenberg is always there: public domain,
// its whole catalogue searchable through the OPDS feed the site itself publishes. Further libraries are line-item
// configuration, so adding one is settings, not code, and removing one is deleting a line.
//
// Configuration (DEEPREAD_OPDS_SOURCES): a JSON array of
//   { "name": "standardebooks", "displayName": "Standard Ebooks", "url": "https://standardebooks.org/feeds/opds/",
//     "searchPath": "?query={query}", "username": "...", "password": "...", "licence": "CC0" }
// only https addresses, only names the window can spell, and each source checked to be on the open internet.
import type { BookSource } from "../../shared/collections.ts";
import { isPrivateHost, opdsSource } from "./opds.ts";

/** Gutenberg's feed: a search page at /ebooks/search.opds/, an entry's page at /ebooks/<number>.opds. */
export const gutenberg = (): BookSource =>
  opdsSource({
    name: "gutenberg",
    displayName: "Whole catalogue",
    provider: "Project Gutenberg",
    licence: "Public domain in the USA.",
    base: new URL("https://www.gutenberg.org/ebooks/"),
    idOf: (entryId) => /\/ebooks\/(\d{1,6})\.opds$/.exec(entryId)?.[1] ?? null,
    idPattern: /^\d{1,6}$/,
    entryPath: (id) => `${id}.opds`,
    searchPath: (query) => `search.opds/?query=${encodeURIComponent(query)}`,
  });

type ExtraConfig = {
  name: string;
  displayName?: string;
  url: string;
  /** Where a search starts, with {query} where the words go, when the source has one. */
  searchPath?: string;
  username?: string;
  password?: string;
  licence?: string;
};

const NAME_OK = /^[a-z0-9-]{1,24}$/;

/** A url becomes a search path with the query's words put in, escaped; anything odd about it is a config error. */
function buildExtra(config: ExtraConfig): BookSource | null {
  let base: URL;
  try {
    base = new URL(config.url);
  } catch {
    return null;
  }
  if (base.protocol !== "https:" || isPrivateHost(base.hostname) || !NAME_OK.test(config.name)) return null;
  return opdsSource({
    name: config.name,
    displayName: config.displayName ?? config.name,
    provider: base.hostname,
    licence: config.licence ?? "See the source's own terms.",
    base,
    // A general OPDS entry names itself however it likes; only characters that cannot climb out of a path survive.
    idOf: (entryId) => (/^[A-Za-z0-9._~/-]{1,300}$/.test(entryId) && !entryId.includes("..") ? entryId : null),
    idPattern: /^[A-Za-z0-9._~/-]{1,300}$/,
    entryPath: (id) => (id.startsWith(base.pathname) ? id.slice(base.pathname.length) : id),
    ...(config.searchPath ? { searchPath: (query: string) => config.searchPath!.replace("{query}", encodeURIComponent(query)) } : {}),
    ...(config.username && config.password ? { username: config.username, password: config.password } : {}),
  });
}

/** The sources to offer: Gutenberg, then whatever DEEPREAD_OPDS_SOURCES asks for, bad entries skipped loudly. */
export function loadSources(env: Record<string, string | undefined> = process.env): Map<string, BookSource> {
  const sources = new Map<string, BookSource>();
  const main = gutenberg();
  sources.set(main.name, main);
  const configured = env.DEEPREAD_OPDS_SOURCES?.trim();
  if (!configured) return sources;
  let list: unknown;
  try {
    list = JSON.parse(configured);
  } catch {
    console.warn("DEEPREAD_OPDS_SOURCES is not JSON; ignoring it.");
    return sources;
  }
  for (const config of Array.isArray(list) ? list : []) {
    const source = buildExtra(config as ExtraConfig);
    if (!source) {
      console.warn(`DEEPREAD_OPDS_SOURCES: ${(config as ExtraConfig).name ?? "an unnamed source"} was not usable and is skipped.`);
      continue;
    }
    if (sources.has(source.name)) {
      console.warn(`DEEPREAD_OPDS_SOURCES: a source named ${source.name} is already offered; the later one is skipped.`);
      continue;
    }
    sources.set(source.name, source);
  }
  return sources;
}
