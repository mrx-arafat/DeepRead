import { describe, expect, it } from "vitest";
import { MAX_CONNECTED_CHARS } from "../../shared/connections.ts";
import { foundPlace, matcher, parseQuery } from "../../shared/search.ts";
import type { FoundPlace } from "../../shared/search.ts";
import type { Chapter } from "../../shared/types.ts";
import { isChapterTitle, passageAt, sentenceAt } from "./foundLine.ts";

const place = (text: string, words: string, blockId = "c1-b0"): FoundPlace => ({ chapterId: "c1", blockId, offset: text.indexOf(words), length: words.length, within: 0, excerpt: text, matchStart: text.indexOf(words) });

describe("the line a found place gives a connection", () => {
  it("should be the whole sentence around the found words, where it stands in its paragraph", () => {
    const text = "First one. The soul of a man is here. Last one.";
    expect(sentenceAt(text, text.indexOf("soul"), 4)).toEqual({ offset: 11, quote: "The soul of a man is here." });
    // A phrase found across the end of a sentence takes both.
    expect(sentenceAt(text, text.indexOf("one. The"), 8)).toEqual({ offset: 0, quote: "First one. The soul of a man is here." });
    const bangla = "প্রথম বাক্য। আত্মা অমর। শেষ বাক্য।";
    expect(sentenceAt(bangla, bangla.indexOf("অমর"), 3)).toEqual({ offset: 13, quote: "আত্মা অমর।" });
  });

  it("should be the sentence the typed words stand in together, not an earlier one that holds one of them", () => {
    const text = "The mass of men lead lives of quiet desperation. What is called resignation is confirmed desperation. I went to the woods because I wished to live deliberately, to front only the essential facts of life.";
    const chapter: Chapter = { id: "c1", title: "Where I Lived", startPage: 1, endPage: 1, blocks: [{ id: "c1-b0", type: "paragraph", text, page: 1 }] };
    // As a search finds it: "the" stands in the first sentence too.
    const [at] = matcher(parseQuery("went to the woods because")!)(text);
    const found = passageAt({ id: "walden", title: "Walden" }, chapter, foundPlace("c1", "c1-b0", text, at!, at!.offset, text.length));
    expect(found?.quote).toBe("I went to the woods because I wished to live deliberately, to front only the essential facts of life.");
  });

  it("should keep no more than a connection can hold of a sentence that never ends, from the found words on", () => {
    const text = `${"before ".repeat(500)}treasure ${"after ".repeat(1_000)}end.`;
    const found = sentenceAt(text, text.indexOf("treasure"), 8)!;
    expect(found.offset).toBe(text.indexOf("treasure"));
    expect(found.quote.length).toBeLessThanOrEqual(MAX_CONNECTED_CHARS);
    expect(found.quote).toMatch(/^treasure after .* after$/);
    expect(text.startsWith(found.quote, found.offset)).toBe(true);
  });

  it("should name the book and the chapter, and be nothing when the paragraph is not there", () => {
    const text = "It was the best of times. It was the worst of times.";
    const chapter: Chapter = { id: "c1", title: " The Period ", startPage: 1, endPage: 1, blocks: [{ id: "c1-b0", type: "paragraph", text, page: 1 }] };
    const book = { id: "tale", title: "A Tale of Two Cities" };
    expect(passageAt(book, chapter, place(text, "worst"))).toEqual({ bookId: "tale", bookTitle: "A Tale of Two Cities", chapterId: "c1", chapterTitle: "The Period", blockId: "c1-b0", offset: 26, quote: "It was the worst of times." });
    expect(passageAt(book, chapter, place(text, "worst", "c1-b9"))).toBeNull();
  });

  it("should know a chapter's own title, which the page shows as its heading and not as a line", () => {
    const blocks: Chapter["blocks"] = [{ id: "c1-b0", type: "heading", text: "MARLEY'S GHOST", page: 1 }, { id: "c1-b1", type: "paragraph", text: "Marley's ghost came.", page: 1 }];
    const chapter: Chapter = { id: "c1", title: "Marley's Ghost", startPage: 1, endPage: 1, blocks };
    expect(isChapterTitle(chapter, place("MARLEY'S GHOST", "GHOST", "c1-b0"))).toBe(true);
    expect(isChapterTitle(chapter, place("Marley's ghost came.", "ghost", "c1-b1"))).toBe(false);
  });
});
