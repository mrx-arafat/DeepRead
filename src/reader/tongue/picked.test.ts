import { describe, expect, it } from "vitest";
import type { Block } from "../../../shared/types.ts";
import { quoteSpans } from "../textRanges.ts";
import { wholePassage } from "./picked.ts";

const paragraph = (id: string, text: string): Block => ({ id, type: "paragraph", page: 1, text });
const figure: Block = { id: "f1", type: "image", page: 1, text: "" };

describe("the book's paragraphs that words selected in a translation stand for", () => {
  const blocks = [paragraph("p1", " I went to the woods. "), figure, paragraph("p2", "To live deliberately."), paragraph("p3", "x".repeat(1_490)), paragraph("p4", "And not, when I came to die.")];

  it("should take each paragraph whole, a line each, and be found again in the book as exactly those paragraphs", () => {
    const passage = wholePassage(["p1", "p2"], blocks);
    expect(passage).toEqual({ ids: ["p1", "p2"], text: "I went to the woods. \nTo live deliberately." });
    // Where a highlight of it is painted: all the words of both, and nothing else.
    expect(quoteSpans(blocks, "p1", passage!.text, 0)).toEqual([
      { blockId: "p1", span: { start: 1, end: 22 } },
      { blockId: "p2", span: { start: 0, end: 21 } },
    ]);
  });

  it("should never cut a paragraph: one that would make the passage too long is left out whole, and so is all after it", () => {
    expect(wholePassage(["p2", "p3", "p4"], blocks)).toEqual({ ids: ["p2"], text: "To live deliberately." });
    // The first is taken however long, up to what DeepRead can keep as a quote.
    expect(wholePassage(["p3"], blocks)?.text).toHaveLength(1_490);
    expect(wholePassage(["long"], [paragraph("long", "x".repeat(5_001))])).toBeNull();
  });

  it("should stop at a paragraph that does not follow in this chapter, and take nothing from another chapter", () => {
    expect(wholePassage(["p1", "p4"], blocks)?.ids).toEqual(["p1"]);
    expect(wholePassage(["other-chapter"], blocks)).toBeNull();
  });
});
