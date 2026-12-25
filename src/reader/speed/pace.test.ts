import { describe, expect, it } from "vitest";
import type { Sentence } from "../textRanges.ts";
import { countWords, groupSize, paceSteps } from "./pace.ts";

const sentence = (text: string, start = 0): Sentence => ({ blockId: "b1", start, end: start + text.length, text });

/** What the reader sees at each stop. */
const shown = (item: Sentence, wpm: number, options?: Parameters<typeof paceSteps>[2]): string[] =>
  paceSteps(item, wpm, options).map((step) => item.text.slice(step.start - item.start, step.end - item.start));

const time = (steps: { ms: number }[]): number => steps.reduce((sum, step) => sum + step.ms, 0);

describe("groupSize", () => {
  it("should show more words together from 200 and from 400 words a minute", () => {
    expect([100, 199, 200, 399, 400, 800].map(groupSize)).toEqual([1, 1, 2, 2, 3, 3]);
  });
});

describe("countWords", () => {
  it("should count words and not the punctuation standing between them", () => {
    expect(countWords("One word - and \u201canother\u201d, e.g. sense-data.")).toBe(6);
    expect(countWords("colour--oblong and mind\u2014which")).toBe(5);
    expect(countWords("* * *")).toBe(0);
    expect(countWords("")).toBe(0);
  });

  it("should count words in Bengali, and in writing that puts no spaces between them", () => {
    expect(countWords("\u0986\u09ae\u09bf \u09ac\u0987 \u09aa\u09dc\u09bf \u0964")).toBe(3);
    // "I read books": the word breaks are the browser's, but it is never one long word, and never one word a letter.
    const japanese = countWords("\u79c1\u306f\u672c\u3092\u8aad\u307f\u307e\u3059\u3002");
    expect(japanese).toBeGreaterThan(2);
    expect(japanese).toBeLessThan(9);
  });
});

describe("paceSteps", () => {
  const seven = sentence("We see the brown table, not itself.", 40);

  it("should take exactly the time its words take at that speed, however it is cut", () => {
    // 7 words: 4.2 s at 100 a minute, 1.4 s at 300 and 0.525 s at 800.
    expect(time(paceSteps(seven, 100))).toBeCloseTo(4200, 6);
    expect(time(paceSteps(seven, 300))).toBeCloseTo(1400, 6);
    expect(time(paceSteps(seven, 800))).toBeCloseTo(525, 6);
    expect(paceSteps(seven, 300).reduce((sum, step) => sum + step.words, 0)).toBe(7);
  });

  it("should give a place in the block's text and share the words out evenly, so none is left alone at the end", () => {
    expect(shown(seven, 500)).toEqual(["We see the", "brown table,", "not itself."]);
    expect(paceSteps(seven, 500)[1]).toMatchObject({ blockId: "b1", start: 51, end: 63, words: 2 });
  });

  it("should give long words and the end of a clause or a sentence more of the time", () => {
    const [a, philosopher, sees, sat, end] = paceSteps(sentence("A philosopher sees, sees sees."), 150);
    expect(philosopher!.ms).toBeGreaterThan(a!.ms);
    expect(sees!.ms).toBeGreaterThan(sat!.ms);
    expect(end!.ms).toBeGreaterThan(sees!.ms);
    // A web address does not take the time of the words around it.
    const [, address, rest] = paceSteps(sentence(`See ${"x".repeat(300)} there now.`), 150);
    expect(address!.ms).toBeLessThan(rest!.ms * 3);
  });

  it("should never cut a word or leave punctuation on its own", () => {
    expect(shown(sentence("\u201cSo,\u201d e.g. sense-data \u2014 brown."), 150)).toEqual(["\u201cSo,\u201d", "e.g.", "sense-data \u2014", "brown."]);
    expect(shown(sentence("\u2014 colour--oblong"), 150)).toEqual(["\u2014 colour--", "oblong"]);
    expect(shown(sentence("\u0986\u09ae\u09bf \u09ac\u0987 \u09aa\u09dc\u09bf \u0964"), 150)).toEqual(["\u0986\u09ae\u09bf", "\u09ac\u0987", "\u09aa\u09dc\u09bf \u0964"]);
    expect(paceSteps(sentence("* * *"), 150)).toEqual([]);
  });

  it("should not run a stop over the end of a line on the page", () => {
    // "table," starts a new line.
    expect(shown(seven, 500, { lineStarts: new Set([57]) })).toEqual(["We see", "the brown", "table, not itself."]);
  });

  it("should carry on from a word at another speed with the time that word and the rest have there", () => {
    const rest = paceSteps(seven, 800, { from: 51 });
    expect(rest[0]!.start).toBe(51);
    // Each word keeps its share of the sentence, so what is left takes 3/8 as long at 800 as it does at 300.
    const slower = paceSteps(seven, 300, { from: 51 });
    expect(time(rest)).toBeCloseTo((time(slower) * 3) / 8, 6);
    expect(time(rest)).toBeLessThan(525);
  });
});
