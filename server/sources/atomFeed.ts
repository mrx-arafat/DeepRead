// Reading the bits of an Atom (OPDS) feed that a Collections source needs: entries, a few scalars, and links.
// Pulling in an XML library for five fields is more code than reading them; every feed these sources trust is
// regular Atom written by one publisher, so the reader below stays small, keeps inside the string's bounds,
// and never invents markup. Anything it cannot find comes back null and the entry is simply thinner.

/** The longest field the reader will lift out of a feed, so one odd entry cannot balloon a page. */
const MAX_SCALAR = 2000;
/** The whole of a feed read at once; search pages are far under this. */
const MAX_FEED = 512 * 1024;

/** The entities publishers actually write, plus numeric ones; everything else is left as it came. */
function decodeEntities(text: string): string {
  return text
    .replace(/&(amp|lt|gt|quot|apos|#x?[0-9a-fA-F]{1,6});/g, (entity: string) => {
      const body = entity.slice(1, -1);
      if (body.startsWith("#x") || body.startsWith("#X")) return String.fromCodePoint(parseInt(body.slice(2), 16));
      if (body.startsWith("#")) return String.fromCodePoint(Number(body.slice(1)));
      return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[body] ?? entity;
    })
    .trim();
}

function inner(first: string, tag: string): string | null {
  const at = first.indexOf(`<${tag}`);
  if (at === -1) return null;
  const openEnd = first.indexOf(">", at);
  if (openEnd === -1) return null;
  const close = first.indexOf(`</${tag}`, openEnd);
  if (close === -1) return null;
  // XHTML summaries hold their own markup: the tags go, the words stay.
  return decodeEntities(first.slice(openEnd + 1, close).replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
}

const scalar = (block: string, tag: string, cap = MAX_SCALAR): string | null => {
  const found = inner(block, tag);
  return found ? found.slice(0, cap) : null;
};

/** Attributes of one <link> element. */
export type FeedLink = { rel: string | null; type: string | null; href: string };

function attributes(part: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of part.matchAll(/([a-zA-Z:.-]+)="([^"]*)"/g)) {
    const name = match[1];
    const value = match[2];
    if (name !== undefined && value !== undefined) out.set(name.toLowerCase(), decodeEntities(value));
  }
  return out;
}

const ACQUISITION = "http://opds-spec.org/acquisition";

/** One book as an OPDS feed describes it: its feed id, its words, and where the file is. */
export type FeedEntry = {
  /** The entry's own id or, failing that, its self/subsection address; a source decides what of it is a book id. */
  entryId: string | null;
  title: string | null;
  author: string | null;
  summary: string | null;
  /** <dcterms:issued> or <published>, as the year it names, when one is there. */
  year: number | null;
  links: FeedLink[];
};

/** The pieces of a feed the pager and the search route use. */
export type Feed = {
  entries: FeedEntry[];
  /** The address of the next page, when the feed names one. */
  next: string | null;
};

export function readFeed(xmlRaw: string): Feed {
  const xml = xmlRaw.length > MAX_FEED ? xmlRaw.slice(0, MAX_FEED) : xmlRaw;
  const blocks = xml.match(/<entry[\s>][\s\S]*?<\/entry>/g) ?? [];
  const nextAttr = [...xml.matchAll(/<link\b([^>]*?)\/?>/g)]
    .map(([whole, part]) => ({ attrs: attributes(String(part)), whole }))
    .find(({ attrs }) => attrs.get("rel") === "next");
  return {
    entries: blocks.map((block): FeedEntry => {
      const authorBlock = /<author[\s>][\s\S]*?<\/author>/.exec(block)?.[0] ?? "";
      const stamp = scalar(block, "dcterms:issued", 20) ?? scalar(block, "published", 20) ?? "";
      const year = /^\d{4}/.exec(stamp)?.[0];
      return {
        entryId: scalar(block, "id", 500),
        title: scalar(block, "title", 300),
        author: scalar(authorBlock, "name", 200),
        summary: inner(block, "content") ?? scalar(block, "summary", 1200),
        year: year ? Number(year) : null,
        links: [...block.matchAll(/<link\b([^>]*?)\/?>/g)].map(([, part]) => {
          const attrs = attributes(String(part));
          return { rel: attrs.get("rel") ?? null, type: attrs.get("type") ?? null, href: attrs.get("href") ?? "" };
        }),
      };
    }),
    next: nextAttr?.attrs.get("href") ?? null,
  };
}

/** The feed's link that hands over the book itself: the illustrated epub3 first, then other epubs, then a pdf. */
export function acquisitionLink(entry: FeedEntry): FeedLink | null {
  const files = entry.links.filter((link) => link.rel === ACQUISITION && link.href);
  const epubs = files.filter((link) => link.type === "application/epub+zip" || link.type?.includes("epub"));
  return epubs.find((link) => link.href.includes(".epub3.images")) ?? epubs.find((link) => link.href.includes("epub3")) ?? epubs[0] ?? files[0] ?? null;
}
