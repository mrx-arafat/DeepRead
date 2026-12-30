import { afterEach, describe, expect, it, vi } from "vitest";
import type { BookDetail, Connection, KeptWord, Note } from "../../shared/types.ts";
import { exportNotebookMarkdown, notebookFileName, saveNotebook } from "./notebookExport.ts";

const book = {
  id: "walden-1",
  title: "Walden",
  author: "Henry David Thoreau",
  chapters: [
    { id: "c1", title: "Economy", startPage: 1, endPage: 2, wordCount: 100 },
    { id: "c2", title: "Where I Lived", startPage: 3, endPage: 4, wordCount: 100 },
  ],
} satisfies Pick<BookDetail, "id" | "title" | "author" | "chapters">;

const place = { chapterId: "c2", blockId: "c2-b14", offset: 0, quote: "I went to the woods", lang: "bn" } as const;
const highlight = { ...place, id: "h1", mode: "highlight", color: "yellow" } as Note;
const here = { bookId: "walden-1", bookTitle: "Walden", chapterId: "c2", chapterTitle: "Where I Lived", blockId: "c2-b14", offset: 0, quote: "I went to the woods" };
const there = { bookId: "tables-2", bookTitle: "A Book of Tables", chapterId: "c3", chapterTitle: "Chapter I", blockId: "c3-b9", offset: 0, quote: "The shape of the table\nis no better." };
const connection: Connection = { id: "k1", ends: [there, here], why: "Both strip a thing down.", madeAt: "2026-12-30T10:00:00.000Z" };
const word = {
  id: "w1", word: "deliberately", native: "ভেবেচিন্তে", meaning: "on purpose", lang: "bn", line: "I wished to live deliberately", lineOffset: 17,
  bookId: "walden-1", bookTitle: "Walden", chapterId: "c2", chapterTitle: "Where I Lived", blockId: "c2-b14", offset: 40, keptAt: "2026-12-30T10:00:00.000Z",
} as KeptWord;

function exported(entries: Note[], more: Partial<Parameters<typeof exportNotebookMarkdown>[0]> = {}): string {
  const selectedIds = new Set(entries.map(({ id }) => id));
  return exportNotebookMarkdown({ book, entries, selectedIds, connections: [], words: [], origin: "https://books.example", me: null, ...more });
}

describe("exportNotebookMarkdown", () => {
  it("should write a book's entries by chapter, then its connections and its words, in plain Markdown", () => {
    const entries = [
      { ...place, id: "b1", chapterId: "c1", blockId: "c1-b2", quote: "Simplify", mode: "bookmark" },
      highlight,
      { ...place, id: "r1", mode: "reflection", text: "Is this a choice,\nor an escape?" },
      { ...place, id: "q1", mode: "native", savedAnswer: "**In context:** আমি বনে গিয়েছিলাম।\n- one *small* thing\n- another" },
      { ...place, id: "q2", mode: "simple", answer: "Kept with its card, not saved" },
    ] as Note[];
    const elsewhere = { ...word, id: "w2", bookId: "tables-2" };
    expect(exported(entries, { connections: [connection, { ...connection, id: "k2", ends: [there, there] }], words: [word, elsewhere] })).toBe(`\
Exported from DeepRead. The links open only where this DeepRead can be opened. The next export replaces this file, so keep notes of your own in another one.

# Walden

By Henry David Thoreau

## Economy

**Bookmark** ([open](https://books.example/book/walden-1/c1#c1-b2))

> Simplify

## Where I Lived

**Highlight, yellow** ([open](https://books.example/book/walden-1/c2#c2-b14))

> I went to the woods

**My note** ([open](https://books.example/book/walden-1/c2#c2-b14))

> I went to the woods

Is this a choice,${"  "}
or an escape?

**AI answer: In Bangla** ([open](https://books.example/book/walden-1/c2#c2-b14))

> I went to the woods

**In context:** আমি বনে গিয়েছিলাম।

- one *small* thing
- another

## Connections

> I went to the woods (Where I Lived, [open](https://books.example/book/walden-1/c2#c2-b14))

> The shape of the table${"  "}
> is no better. (A Book of Tables, Chapter I, [open](https://books.example/book/tables-2/c3#c3-b9))

**Why:** Both strip a thing down.

## Words

- **deliberately**: ভেবেচিন্তে; on purpose. "I wished to live **deliberately**" (Where I Lived, [open](https://books.example/book/walden-1/c2#c2-b14))
`);
  });

  it("should write every question once, with each model's answer in plain words and the book's lines under it", () => {
    const source = { chapterId: "c1", blockId: "c1-b2", offset: 3, quote: "Simplify", before: "", after: "", part: 0 };
    const ask = {
      ...place, id: "a1", quote: "", mode: "ask", saved: true,
      turns: [
        { question: "Why the woods?", scope: "read", answer: "To see what life needs [[1]].", sources: [source] },
        { question: "And then?", scope: "book", answer: "He left.", sources: [], by: { id: "m:a", name: "Model A" } },
        { question: "And then?", scope: "book", answer: "He wrote.", sources: [], by: { id: "m:b", name: "Model B" }, again: true },
      ],
    } as Note;
    const markdown = exported([ask, { ...ask, id: "a2", saved: undefined } as Note]);
    expect(markdown.slice(markdown.indexOf("## Where"))).toBe(`\
## Where I Lived

**My question** ([open](https://books.example/book/walden-1/c2#c2-b14))

Why the woods?

**AI answer**

To see what life needs.

> Simplify (Economy, [open](https://books.example/book/walden-1/c1#c1-b2))

**My question**

And then?

**AI answer (Model A)**

He left.

**AI answer (Model B)**

He wrote.
`);
    // An answer that is nothing but the mark of a source.
    expect(exported([{ ...ask, turns: [{ question: "Where?", scope: "read", answer: "[[1]]", sources: [source] }] } as Note])).toContain("**AI answer**\n\n> Simplify (Economy,");
  });

  it("should never let the words of a book or a reader turn into Markdown, and leave ordinary prose as it is", () => {
    const text = "# Not a heading\n- not a list\n1. nor this\n> nor a quote\n===\n<script>alert(1)</script> [evil](x) #tag %%hidden%% ==mark== $x$ a^b &lt; `c` **d**\na = b";
    const markdown = exported([{ ...place, id: "r1", mode: "reflection", text } as Note]);
    expect(markdown).toContain(
      "\\# Not a heading  \n\\- not a list  \n1\\. nor this  \n\\> nor a quote  \n\\=\\=\\=  \n" +
        "\\<script>alert(1)\\</script> \\[evil\\](x) \\#tag \\%\\%hidden\\%\\% \\=\\=mark\\=\\= \\$x\\$ a\\^b \\&lt; \\`c\\` \\*\\*d\\*\\*  \na = b\n",
    );
    const listed = exported([{ ...place, id: "q1", mode: "simple", savedAnswer: "- 1. of these\n- > and *that*\n- - or this" } as Note]);
    expect(listed).toContain("\n- 1\\. of these\n- \\> and *that*\n- \\- or this\n");
    expect(exported([{ ...place, id: "r1", mode: "reflection", text: "It is well-known (see p. 4), Tom & Jerry: 50% off!" } as Note])).toContain("\nIt is well-known (see p. 4), Tom & Jerry: 50% off!\n");
  });

  it("should link to a passage's address and nothing more, in the form that opens for its other readers too", () => {
    const markdown = exported([highlight], { me: "mina", connections: [{ ...connection, ends: [here, { ...there, bookId: "sam--tables-2" }] }] });
    expect(markdown).toMatch(/^Exported from DeepRead\. The links open only for somebody who can sign in there\./);
    expect([...new Set(markdown.match(/\]\(.*?\)/g))]).toEqual(["](https://books.example/book/mina--walden-1/c2#c2-b14)", "](https://books.example/book/sam--tables-2/c3#c3-b9)"]);
  });

  it("should write only what was selected, and then no connections or words", () => {
    const other = { ...highlight, id: "h2", quote: "Left out" } as Note;
    const markdown = exported([highlight, other], { selectedIds: new Set(["h1"]), connections: [connection], words: [word] });
    expect(markdown).toContain("> I went to the woods");
    expect(markdown).not.toMatch(/Left out|Connections|Words/);
  });

  it("should say so when connections or words had not loaded, as the file takes the place of one that had them", () => {
    const missing = "DeepRead had not loaded these yet. Export again to have them here.";
    expect(exported([highlight], { connections: null, words: null })).toMatch(new RegExp(`## Connections\\n\\n${missing}\\n\\n## Words\\n\\n${missing}\\n$`));
  });
});

describe("notebookFileName", () => {
  it("should give two books in Bangla two names, each in its own letters", () => {
    expect(notebookFileName({ title: "নদীর গল্প", author: null }, true)).toBe("নদীর গল্প - DeepRead.md");
    expect(notebookFileName({ title: "আকাশের চিঠি", author: "একজন লেখক" }, true)).toBe("আকাশের চিঠি - একজন লেখক - DeepRead.md");
  });

  it("should leave out what a file name or a link in Obsidian cannot hold, and stay short enough for any disk", () => {
    expect(notebookFileName({ title: ' ..Is it C/C++? [Vol. 1]: a #1 "guide"\n', author: "A|B^C" }, true)).toBe("Is it C C++ Vol. 1 a 1 guide - A B C - DeepRead.md");
    expect(notebookFileName({ title: "???", author: null }, true)).toBe("Book - DeepRead.md");
    const long = notebookFileName({ title: "নদীর গল্প ".repeat(20), author: null }, true);
    expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(200);
    expect(long).toMatch(/^নদীর গল্প নদীর .*\S - DeepRead\.md$/);
  });

  it("should give a selection a name of its own, so that it never takes the place of the whole notebook", () => {
    expect(notebookFileName(book, false)).toBe("Walden - Henry David Thoreau - DeepRead selection.md");
  });
});

describe("saveNotebook", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A device's browser: whether it is a phone, and what its share sheet does with the file. */
  function device({ phone, takes, share }: { phone: boolean; takes: boolean; share: () => Promise<void> }) {
    const link = { href: "", download: "", click: vi.fn(), remove: vi.fn() };
    const sheet = vi.fn(share);
    vi.stubGlobal("matchMedia", () => ({ matches: phone }));
    vi.stubGlobal("navigator", { canShare: () => takes, share: sheet });
    vi.stubGlobal("document", { createElement: () => link, body: { append: vi.fn() } });
    return { sheet, downloads: () => link.click.mock.calls.length, link };
  }

  it("should open a phone's share sheet with the file, and download it only where the sheet cannot take it", async () => {
    const done = async (): Promise<void> => {};
    const phone = device({ phone: true, takes: true, share: done });
    await saveNotebook("Walden - DeepRead.md", "# Walden");
    expect(phone.sheet).toHaveBeenCalledOnce();
    expect(phone.downloads()).toBe(0);

    const closed = device({ phone: true, takes: true, share: () => Promise.reject(new DOMException("closed", "AbortError")) });
    await saveNotebook("Walden - DeepRead.md", "# Walden");
    expect(closed.downloads()).toBe(0);

    const refused = device({ phone: true, takes: true, share: () => Promise.reject(new DOMException("no", "NotAllowedError")) });
    await saveNotebook("Walden - DeepRead.md", "# Walden");
    expect(refused.downloads()).toBe(1);

    for (const other of [{ phone: true, takes: false }, { phone: false, takes: true }]) {
      const plain = device({ ...other, share: done });
      await saveNotebook("Walden - DeepRead.md", "# Walden");
      expect(plain.sheet).not.toHaveBeenCalled();
      expect(plain.downloads()).toBe(1);
      expect(plain.link.download).toBe("Walden - DeepRead.md");
    }
  });
});
