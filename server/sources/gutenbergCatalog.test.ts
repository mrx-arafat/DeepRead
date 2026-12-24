// The Gutenberg index on a miniature catalogue in the published csv's own shape.
import { describe, expect, it } from "vitest";
import { GutenbergCatalog, parseCsv } from "./gutenbergCatalog.ts";

const HEADER = "Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves";
const csv = [
  HEADER,
  '1,Text,1971-12-01,"The Declaration, and More",en,"Jefferson, Thomas","United States -- History",E201,"Politics; Category: History - American"',
  '1342,Text,1998-07-01,"Pride and Prejudice",en,"Austen, Jane","Courtship -- Fiction",PR,"Category: Novels; Category: British Literature"',
  '158,Text,1994-01-01,Emma,en,"Austen, Jane","England -- Fiction",PR,"Category: Novels"',
  '345,Text,2004-10-01,"Dracula",en,"Stoker, Bram","Vampires -- Fiction",PR,"Category: Novels; Category: Science-Fiction & Fantasy"',
  '500,Audio,2000-01-01,"Not a text",en,"Some Reader","Sound","",""',
  '600,Text,2010-01-01,"Les Misérables",fr,"Hugo, Victor","France","","Category: Novels"',
].join("\r\n");

describe("parseCsv", () => {
  it("keeps quoted commas and drops quotes the csv doubled", () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""')).toEqual([
      ["a", "b"],
      ["x, y", 'he said "hi"'],
    ]);
  });
});

describe("GutenbergCatalog", () => {
  const catalog = new GutenbergCatalog(csv);

  it("keeps the English texts only, with the number as the card id", () => {
    expect(catalog.size).toBe(4);
    expect(catalog.card("1342")).toMatchObject({ id: "1342", title: "Pride and Prejudice", author: "Austen, Jane", format: "epub" });
    expect(catalog.card("500")).toBeNull();
    expect(catalog.card("600")).toBeNull();
  });

  it("searches titles, authors and subjects, best match first, with a true total and pages", () => {
    const austen = catalog.search("austen", null, 1);
    expect(austen.total).toBe(2);
    expect(austen.entries).toHaveLength(1);
    expect(austen.entries[0]?.id).toBe("1342");
    expect(austen.cursor).toBe("1");
    expect(catalog.search("austen", austen.cursor, 1).entries[0]?.id).toBe("158");
    expect(catalog.search("vampires", null).entries.map((entry) => entry.title)).toEqual(["Dracula"]);
    expect(catalog.search("pride", null).entries[0]?.id).toBe("1342");
    expect(catalog.search("nothing here matches", null).total).toBe(0);
  });

  it("browses shelves by category, and \"new\" as the highest numbers", () => {
    const novels = catalog.browse("Novels", null);
    expect(novels.total).toBe(3);
    expect(novels.entries.map((entry) => entry.id).sort()).toEqual(["1342", "158", "345"]);
    const newest = catalog.browse("new", null);
    expect(newest.entries[0]?.id).toBe("1342");
    expect(catalog.shelves()[0]).toEqual({ name: "Novels", count: 3 });
  });
});
