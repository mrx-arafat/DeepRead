import { afterEach, describe, expect, it, vi } from "vitest";
import { archive } from "./archive.ts";

const doc = (identifier: string, title: string, creator: string, year?: number) => ({ identifier, title, creator, year });

describe("the Internet Archive", () => {
  afterEach(() => void vi.unstubAllGlobals());

  it("should put further copies of a book after the first of each, told apart by their year", async () => {
    const docs = [{ ...doc("emma1", "Emma", "Austen, Jane, 1775-1817", 1816), description: "xiv, 370 pages ; 18 cm" }, doc("emma2", "Emma : a novel", "Austen, Jane, 1775-1817", 1833), doc("persuasion1", "Persuasion", "Austen, Jane, 1775-1817", 1818)];
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ response: { numFound: 3, docs } })));
    const { entries, total } = await archive().search("austen emma", null);
    expect(entries.map(({ id, author, edition }) => [id, author, edition ?? null])).toEqual([
      ["emma1", "Jane Austen", null],
      ["persuasion1", "Jane Austen", null],
      ["emma2", "Jane Austen", "Another edition, 1833"],
    ]);
    expect(entries[0]!.summary).toBeNull();
    expect(total).toBe(3);
  });
});
