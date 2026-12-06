import { describe, expect, it } from "vitest";
import type { Block, Chapter } from "../../shared/types.ts";
import { listenBlocks } from "./listenBlocks.ts";
import { sentencesOf } from "./textRanges.ts";

const block = (id: string, type: Block["type"], text: string): Block => ({ id, type, text, page: 2 });

describe("what is read aloud", () => {
  const chapters: Chapter[] = [
    {
      id: "c3",
      title: "CHAPTER I. APPEARANCE AND REALITY",
      startPage: 2,
      endPage: 5,
      // The chapter's own first block repeats its title, as the parser leaves it.
      blocks: [block("c3-b1", "heading", "CHAPTER I. APPEARANCE AND REALITY"), block("c3-b2", "paragraph", "Is there any knowledge in the world?")],
    },
    {
      id: "c4",
      title: "CHAPTER II. THE EXISTENCE OF MATTER",
      startPage: 5,
      endPage: 8,
      blocks: [block("c4-b1", "paragraph", "In this chapter we have to ask whether matter exists.")],
    },
  ];

  it("should read each chapter's title once, as one sentence, before its text", () => {
    const spoken = sentencesOf(listenBlocks(chapters)).map((sentence) => sentence.text);
    expect(spoken).toEqual([
      "CHAPTER I. APPEARANCE AND REALITY",
      "Is there any knowledge in the world?",
      "CHAPTER II. THE EXISTENCE OF MATTER",
      "In this chapter we have to ask whether matter exists.",
    ]);
  });

  it("skips hidden running matter", () => {
    const chapter: Chapter = {
      id: "c1", title: "Hidden matter", startPage: 1, endPage: 1,
      blocks: [{ ...block("header", "paragraph", "A running head"), hidden: true }, block("body", "paragraph", "The book itself.")],
    };
    expect(listenBlocks([chapter]).map(({ id }) => id)).toEqual(["chapter-title-c1", "body"]);
  });

  it("skips figures and empty blocks while reading recovered text and code", () => {
    const chapter: Chapter = {
      id: "c1", title: "Illustrations", startPage: 1, endPage: 1,
      blocks: [block("figure", "image", ""), block("empty", "paragraph", "  "), block("ocr", "paragraph", "Recovered words."), block("code", "code", "return value;")],
    };
    expect(listenBlocks([chapter]).map(({ id }) => id)).toEqual(["chapter-title-c1", "ocr", "code"]);
  });

  it("skips linked footnote digits while keeping spoken words at their original UTF-16 offsets", () => {
    const text = "An 🦉 account12 cites 3 sources. More follows.";
    const start = text.indexOf("12");
    const source = { ...block("body", "paragraph", text), noteRefs: [{ start, end: start + 2, target: "note" }] };
    const [first, second] = sentencesOf([source]);
    expect(first!.text.trim().replace(/\s+/g, " ")).toBe("An 🦉 account cites 3 sources.");
    expect(first!.text.indexOf("cites")).toBe(text.indexOf("cites"));
    expect(second!.start).toBe(text.indexOf("More"));
    expect(source.text).toBe(text);
  });

  it("also skips a printed marker in a heading used as the chapter title", () => {
    const chapter: Chapter = { id: "c1", title: "The journey1", startPage: 1, endPage: 1,
      blocks: [{ ...block("heading", "heading", "The journey1"), noteRefs: [{ start: 11, end: 12, target: "note" }] }] };
    expect(sentencesOf(listenBlocks([chapter])).map((sentence) => sentence.text)).toEqual(["The journey"]);
  });
});
