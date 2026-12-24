// The Gutenberg index on a miniature catalogue in the published csv's own shape.
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CatalogKeeper, csvRows, GutenbergCatalog } from "./gutenbergCatalog.ts";

const HEADER = "Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves";
const csv = [
  HEADER,
  '1,Text,1971-12-01,"The Declaration, and More",en,"Jefferson, Thomas, 1743-1826","United States -- History",E201,"Politics; Category: History - American"',
  '158,Text,1994-01-01,Emma,en,"Austen, Jane, 1775-1817","England -- Fiction",PR,"Category: Novels"',
  '345,Text,2004-10-01,"Dracula",en,"Stoker, Bram, 1847-1912","Vampires -- Fiction",PR,"Category: Novels; Category: Science-Fiction & Fantasy"',
  '500,Audio,2000-01-01,"Not a text",en,"Some Reader","Sound","",""',
  '600,Text,2010-01-01,"Les Misérables",fr,"Hugo, Victor","France","","Category: Novels"',
  '1342,Text,1998-07-01,"Pride and Prejudice",en,"Austen, Jane, 1775-1817","Courtship -- Fiction",PR,"Best Books Ever Listings; Harvard Classics; Category: Novels; Category: Classics of Literature"',
  '8300,Text,2005-01-01,"Jane Austen\r\nHer life and letters",en,"Austen-Leigh, William, 1843-1921","Austen, Jane",PR,"Category: Biographies"',
  '42671,Text,2013-01-01,"Pride and Prejudice",en,"Austen, Jane, 1775-1817","Courtship -- Fiction",PR,"Category: Novels"',
].join("\r\n");
const bytes = Buffer.from(csv);

describe("csvRows", () => {
  it("should keep quoted commas and newlines, and halve doubled quotes", () => {
    expect([...csvRows(Buffer.from('a,b,\r\n"x, y","he said ""hi""\nthen é",""\n'))]).toEqual([
      ["a", "b", ""],
      ["x, y", 'he said "hi"\nthen é', ""],
    ]);
  });
});

describe("GutenbergCatalog", () => {
  it("should offer the English texts under plain names, one edition of each, and still know the others by number", async () => {
    const catalog = await GutenbergCatalog.read(bytes);
    expect(catalog.size).toBe(5);
    expect(catalog.card("1342")).toMatchObject({ title: "Pride and Prejudice", author: "Jane Austen", year: null, tags: ["Novels"] });
    expect(catalog.card("8300")?.title).toBe("Jane Austen: Her life and letters");
    expect(catalog.card("42671")?.id).toBe("42671");
    expect([catalog.card("500"), catalog.card("600")]).toEqual([null, null]);
  });

  it("should lead a search for a writer with their best known book, before books about them", async () => {
    const catalog = await GutenbergCatalog.read(bytes);
    const first = catalog.search("Jane Austen", null, 2);
    expect([first.entries.map((entry) => entry.id), first.total, first.cursor]).toEqual([["1342", "158"], 3, "2"]);
    expect(catalog.search("Jane Austen", first.cursor, 2)).toMatchObject({ entries: [{ id: "8300" }], cursor: null });
    expect(catalog.search("vampires", null).entries.map((entry) => entry.title)).toEqual(["Dracula"]);
    expect(catalog.search("nothing here matches", null).total).toBe(0);
  });

  it("should find a featured book by a story kept inside it", async () => {
    const catalog = await GutenbergCatalog.read(Buffer.from(`${csv}\r\n72890,Text,2024-02-08,"The Eternal Moment, and Other Stories",en,"Forster, E. M.",Fiction,PR,""`));
    expect(catalog.search("machine stops", null).entries.map((entry) => entry.id)).toEqual(["72890"]);
  });

  it("should put its shelves in order, the well known books first and the best known leading each", async () => {
    const catalog = await GutenbergCatalog.read(bytes);
    expect(catalog.shelves().filter((shelf) => shelf.front).map(({ label, count }) => [label, count])).toEqual([
      ["Well known", 1], ["Novels", 3], ["Science fiction and fantasy", 1], ["Biographies", 1], ["Just added", 5],
    ]);
    expect(catalog.browse("Novels", null).entries.map((entry) => entry.id)).toEqual(["1342", "158", "345"]);
    expect(catalog.browse("new", null).entries[0]?.id).toBe("8300");
  });
});

describe("CatalogKeeper", () => {
  let dir: string;
  beforeEach(async () => (dir = await mkdtemp(join(tmpdir(), "deepread-catalog-"))));
  afterEach(() => rm(dir, { recursive: true, force: true }));
  const old = async (text: string): Promise<void> => {
    await writeFile(join(dir, "gutenberg-csv"), text);
    await utimes(join(dir, "gutenberg-csv"), new Date(0), new Date(0));
  };
  const answer = (text: string) => vi.fn<typeof fetch>(async () => new Response(text));
  const more = `${csv}\r\n84,Text,1993-10-01,Frankenstein,en,"Shelley, Mary Wollstonecraft",Monsters,PR,"Category: Novels"`;

  it("should use an old copy at once and swap in the new one when it has come", async () => {
    await old(csv);
    const fetcher = answer(more);
    const keeper = new CatalogKeeper(dir, { fetcher, atLeast: 3 });
    expect((await keeper.get())?.size).toBe(5);
    expect(fetcher).not.toHaveBeenCalled();
    await keeper.refresh();
    expect((await keeper.get())?.size).toBe(6);
    expect(await readFile(join(dir, "gutenberg-csv"), "utf8")).toBe(more);
    await keeper.refresh();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("should keep the old copy when the new one is cut short", async () => {
    await old(csv);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const keeper = new CatalogKeeper(dir, { fetcher: answer(csv.slice(0, 500)), atLeast: 1 });
    await keeper.get();
    await keeper.refresh();
    expect(warned).toHaveBeenCalledOnce();
    expect((await keeper.get())?.size).toBe(5);
    expect(await readFile(join(dir, "gutenberg-csv"), "utf8")).toBe(csv);
    warned.mockRestore();
  });
});
