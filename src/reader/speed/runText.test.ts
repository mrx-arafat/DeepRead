import { describe, expect, it } from "vitest";
import type { Block } from "../../../shared/types.ts";
import { titleId } from "../listenBlocks.ts";
import { chapterOf, minutesLeft, restOf, sentenceAfter, stopAfter } from "./runText.ts";

/** `count` words in sentences of ten, so a place in the text is easy to name. */
const words = (count: number): string =>
  Array.from({ length: count / 10 }, () => "One two three four five six seven eight nine ten.").join(" ");
const paragraph = (id: string, count: number): Block => ({ id, type: "paragraph", page: 1, text: words(count) });
const heading = (id: string, text: string): Block => ({ id, type: "heading", level: 2, page: 1, text });
const title = (chapterId: string): Block => ({ id: titleId(chapterId), type: "heading", level: 1, page: 1, text: "A chapter" });

describe("stopAfter", () => {
  it("should put the line under the first paragraph that ends 150 words on or more", () => {
    const blocks = [paragraph("a", 60), paragraph("b", 60), paragraph("c", 60), paragraph("d", 60)];
    expect(stopAfter(blocks, { blockId: "a", start: 0 })).toEqual({ blockId: "c", words: 180 });
  });

  it("should count from the sentence the reading starts at, and never stop under a heading", () => {
    const blocks = [paragraph("a", 60), paragraph("b", 100), heading("h", "What follows from this"), paragraph("c", 30)];
    // The second sentence of "a" starts after the 49 letters and the space of the first: 50 of its words are left.
    expect(stopAfter(blocks, { blockId: "a", start: 50 })).toEqual({ blockId: "b", words: 150 });
    // From the top of "b" the 150th word is in "c": the heading's four words are read on the way.
    expect(stopAfter(blocks, { blockId: "b", start: 0 })).toEqual({ blockId: "c", words: 134 });
  });

  it("should stop at the end of the text when it ends first, and give nothing where there is nothing to read", () => {
    const blocks = [title("one"), paragraph("a", 60), title("two")];
    expect(stopAfter(blocks, { blockId: "a", start: 0 })).toEqual({ blockId: "a", words: 60 });
    expect(stopAfter(blocks, { blockId: titleId("two"), start: 0 })).toBeNull();
    expect(stopAfter(blocks, { blockId: "gone", start: 0 })).toBeNull();
  });
});

describe("minutesLeft", () => {
  const blocks = [title("one"), paragraph("a", 300), paragraph("b", 300), title("two"), paragraph("c", 900)];
  const rest = restOf(blocks);

  it("should give the whole minutes left in the chapter the place is in, and not count the next one", () => {
    expect(minutesLeft(rest, { blockId: "a", start: 0 }, 300)).toBe(2);
    expect(minutesLeft(rest, { blockId: "c", start: 0 }, 300)).toBe(3);
    // Half of "a" is read: 150 and 300 words are left, a minute and a half.
    expect(minutesLeft(rest, { blockId: "a", start: words(300).length / 2 }, 300)).toBe(2);
  });

  it("should give 0 for under a minute, and nothing for a place that is not on the page", () => {
    expect(minutesLeft(rest, { blockId: "b", start: 0 }, 400)).toBe(0);
    expect(minutesLeft(rest, { blockId: "gone", start: 0 }, 300)).toBeNull();
  });
});

describe("sentenceAfter", () => {
  it("should go on with the sentence a run stopped in, and with the next block when it stopped at a block's end", () => {
    const blocks = [title("one"), paragraph("a", 20), title("two"), paragraph("b", 20)];
    // Ten words in: the first sentence of "a" is over, its second starts after one space.
    expect(sentenceAfter(blocks, { blockId: "a", start: 49 })).toEqual({ blockId: "a", start: 50 });
    expect(sentenceAfter(blocks, { blockId: "a", start: 20 })).toEqual({ blockId: "a", start: 0 });
    expect(sentenceAfter(blocks, { blockId: "a", start: words(20).length })).toEqual({ blockId: titleId("two"), start: 0 });
    expect(sentenceAfter(blocks, { blockId: "b", start: words(20).length })).toBeNull();
    expect(chapterOf(blocks, "b")).toBe("two");
  });
});
