// The feed reader and the OPDS source, on canned pages the real feeds were trimmed down to.
import { describe, expect, it } from "vitest";
import { acquisitionLink, readFeed } from "./atomFeed.ts";
import { entryToCard, isPrivateHost, opdsSource, safeJoin, type OpdsConfig } from "./opds.ts";

const SEARCH_PAGE = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:opds="http://opds-spec.org/2010/catalog" xmlns:dcterms="http://purl.org/dc/terms/">
<id>http://www.gutenberg.org/ebooks/search.opds/?query=austen</id>
<title>Books: austen</title>
<link rel="self" href="/ebooks/search.opds/?query=austen"/>
<link rel="next" title="Next Page" href="/ebooks/search.opds/?query=austen&amp;start_index=26"/>
<opensearch:itemsPerPage>25</opensearch:itemsPerPage>
<entry>
<updated>2026-12-23T17:11:13Z</updated>
<id>https://www.gutenberg.org/ebooks/1342.opds</id>
<title>Pride &amp; Prejudice</title>
<content type="text">Jane Austen</content>
<link type="application/atom+xml;profile=opds-catalog" rel="subsection" href="/ebooks/1342.opds"/>
</entry>
<entry>
<updated>2026-12-23T17:11:13Z</updated>
<id>https://www.gutenberg.org/ebooks/158.opds</id>
<title>Emma</title>
<author><name>Jane Austen</name></author>
<dcterms:issued>2015-12-08</dcterms:issued>
<content type="text">Before the end of the first chapter, the reader knows who Emma is.</content>
<link type="application/epub+zip" rel="http://opds-spec.org/acquisition" href="https://www.gutenberg.org/ebooks/158.epub3.images"/>
</entry>
</feed>`;

const ENTRY_PAGE = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:dcterms="http://purl.org/dc/terms/">
<id>https://www.gutenberg.org/ebooks/1342.opds</id>
<title>Pride and Prejudice</title>
<entry>
<id>https://www.gutenberg.org/ebooks/1342.opds</id>
<title>Pride and Prejudice</title>
<author><name>Jane Austen</name></author>
<dcterms:issued>1813-01-28</dcterms:issued>
<content type="text">Elizabeth Bennet learns what pride and what prejudice cost.</content>
<link type="application/epub+zip" rel="http://opds-spec.org/acquisition" href="https://www.gutenberg.org/ebooks/1342.epub3.images"/>
</entry>
</feed>`;

const ENTRY_PAGE_URN = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<id>http://www.gutenberg.org/ebooks/1342.opds</id>
<title>Pride and Prejudice</title>
<entry>
<id>urn:gutenberg:1342:2</id>
<title>Pride and Prejudice</title>
<content type="text">Jane Austen</content>
<link type="application/epub+zip" rel="http://opds-spec.org/acquisition" href="https://www.gutenberg.org/ebooks/1342.epub.noimages"/>
<link type="application/epub+zip" rel="http://opds-spec.org/acquisition" href="https://www.gutenberg.org/ebooks/1342.epub3.images"/>
</entry>
</feed>`;

describe("atomFeed", () => {
  it("reads entries, scalars, the year, and the next page's address", () => {
    const feed = readFeed(SEARCH_PAGE);
    expect(feed.entries).toHaveLength(2);
    expect(feed.next).toBe("/ebooks/search.opds/?query=austen&start_index=26");
    const pride = feed.entries[0]!;
    const emma = feed.entries[1]!;
    expect(pride.title).toBe("Pride & Prejudice");
    expect(pride.author).toBeNull();
    expect(pride.year).toBeNull();
    expect(emma.author).toBe("Jane Austen");
    expect(emma.year).toBe(2015);
    expect(emma.summary).toContain("who Emma is");
  });

  it("prefers the epub acquisition link, and survives a feed without one", () => {
    const emma = readFeed(SEARCH_PAGE).entries[1]!;
    expect(acquisitionLink(emma)?.href).toBe("https://www.gutenberg.org/ebooks/158.epub3.images");
    const naked = readFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>x</id><title>t</title></entry></feed>`);
    expect(acquisitionLink(naked.entries[0]!)).toBeNull();
    expect(readFeed("<not a feed>").entries).toEqual([]);
  });
});

describe("entryToCard", () => {
  const config: OpdsConfig = {
    name: "gutenberg",
    displayName: "Whole catalogue",
    provider: "Project Gutenberg",
    licence: "Public domain in the USA.",
    base: new URL("https://www.gutenberg.org/ebooks/"),
    idOf: (entryId) => /\/ebooks\/(\d{1,6})\.opds$/.exec(entryId)?.[1] ?? null,
    idPattern: /^\d{1,6}$/,
    entryPath: (id) => `${id}.opds`,
  };

  it("keeps the book's number, title, author and its own page, and hides the reading time", () => {
    const emma = readFeed(SEARCH_PAGE).entries[1]!;
    const card = entryToCard(emma, config.base, config)!;
    expect(card).toMatchObject({ id: "158", title: "Emma", author: "Jane Austen", year: 2015, words: 0, format: "epub" });
    expect(card.sourceUrl).toBe("https://www.gutenberg.org/ebooks/158.opds");
  });

  it("passes over entries whose id the source does not recognise", () => {
    const feed = readFeed(SEARCH_PAGE);
    const stranger = { ...feed.entries[0]!, entryId: "https://example.org/elsewhere.opds" };
    expect(entryToCard(stranger, config.base, config)).toBeNull();
  });
});

describe("opdsSource", () => {
  const config: OpdsConfig = {
    name: "gutenberg",
    displayName: "Whole catalogue",
    provider: "Project Gutenberg",
    licence: "Public domain in the USA.",
    base: new URL("https://www.gutenberg.org/ebooks/"),
    idOf: (entryId) => /\/ebooks\/(\d{1,6})\.opds$/.exec(entryId)?.[1] ?? null,
    idPattern: /^\d{1,6}$/,
    entryPath: (id) => `${id}.opds`,
    searchPath: (query) => `search.opds/?query=${encodeURIComponent(query)}`,
  };

  const served = (pages: Record<string, string>) => opdsSource({ ...config, fetcher: (async (url: string | URL | Request) => new Response(pages[String(url)] ?? "")) as typeof fetch });

  it("asks the feed for the search page and turns its cursor into the next start_index", async () => {
    const source = served({
      "https://www.gutenberg.org/ebooks/search.opds/?query=jane%20eyre": SEARCH_PAGE,
      "https://www.gutenberg.org/ebooks/1342.opds": ENTRY_PAGE,
    });
    const page = await source.search("jane eyre", null);
    expect(page.cursor).toBe("26");
    expect(page.entries.map((entry) => entry.id)).toEqual(["1342", "158"]);

    const entry = await source.entry("1342");
    expect(entry).toMatchObject({ id: "1342", title: "Pride and Prejudice", author: "Jane Austen", year: 1813 });
  });

  it("brings the epub bytes home, refusing anything that is not a zip", async () => {
    const zip = new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3, 4]);
    const source = opdsSource({
      ...config,
      fetcher: (async (url: string | URL | Request) =>
        String(url).endsWith(".opds") ? new Response(ENTRY_PAGE) : new Response(zip)) as typeof fetch,
    });
    expect(Buffer.from(await source.fetch("1342")).compare(Buffer.from(zip))).toBe(0);
    const liar = opdsSource({
      ...config,
      fetcher: (async (url: string | URL | Request) =>
        String(url).endsWith(".opds") ? new Response(ENTRY_PAGE) : new Response("<html>no book here</html>")) as typeof fetch,
    });
    await expect(liar.fetch("1342")).rejects.toThrow("did not answer with an EPUB");
  });

  it("reads an entry page whose entry names itself with an opaque urn id (the real Gutenberg shape)", async () => {
    const asked: string[] = [];
    const source = opdsSource({
      ...config,
      fetcher: (async (url: string | URL | Request) => {
        asked.push(String(url));
        return new Response(String(url).endsWith(".opds") ? ENTRY_PAGE_URN : new Uint8Array([0x50, 0x4b, 3, 4]));
      }) as typeof fetch,
    });
    const entry = await source.entry("1342");
    expect(entry).toMatchObject({ id: "1342", title: "Pride and Prejudice", author: "Jane Austen", summary: null, format: "epub" });
    expect(entry?.sourceUrl).toBe("https://www.gutenberg.org/ebooks/1342.opds");
    await source.fetch("1342");
    // The illustrated epub3 is asked for, not the plain one listed before it.
    expect(asked.at(-1)).toBe("https://www.gutenberg.org/ebooks/1342.epub3.images");
  });

  it("refuses ids that do not look like ids, cursors that are not numbers, and foreign or private addresses", async () => {
    const source = served({});
    await expect(source.entry("../../secret")).resolves.toBeNull();
    await expect(source.search("oz", "9999999999")).rejects.toThrow("bad cursor");

    const wandered = opdsSource({
      ...config,
      fetcher: (async () => new Response("", { status: 302, headers: { location: "https://elsewhere.example/x.opds" } })) as typeof fetch,
    });
    await expect(wandered.entry("1342")).rejects.toThrow("refused address");

    expect(safeJoin("https://elsewhere.example/x.opds", config.base)).toBeNull();
    expect(isPrivateHost("192.168.1.4")).toBe(true);
    expect(isPrivateHost("www.gutenberg.org")).toBe(false);
  });
});
