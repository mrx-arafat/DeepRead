import { describe, expect, it } from "vitest";
import type { Block, HighlightColor, HighlightNote, ReflectionNote } from "../../shared/types.ts";
import { highlightAround, highlightTarget, marksAlone, noteOn, pressOnHighlight, quoteStart } from "./highlights.ts";
import { termSpan } from "./textRanges.ts";
import { wholePassage } from "./tongue/picked.ts";

const block = (id: string, text: string): Block => ({ id, type: "paragraph", text, page: 1 });
const blocks = [
  block("b1", "Is there any knowledge in the world? This question is hard."),
  block("b2", "The table is brown; the table is hard."),
  block("b3", "In daily life, we assume as certain many things."),
];
const textOf = (blockId: string) => blocks.find((item) => item.id === blockId)!.text;

/** A highlight over `quote`, found in its block from `from` on. */
function highlight(id: string, blockId: string, quote: string, from = 0, color: HighlightColor = "yellow"): HighlightNote {
  const offset = textOf(blockId).indexOf(quote.split("\n")[0]!, from);
  return { id, chapterId: "c1", blockId, quote, offset, mode: "highlight", color, lang: "bn" };
}

/** The reader's selection of `quote`, found in its block from `from` on. */
function selection(blockId: string, quote: string, from = 0) {
  return { blockId, quote, offset: textOf(blockId).indexOf(quote.split("\n")[0]!, from) };
}

describe("highlightAround", () => {
  const knowledge = highlight("k", "b1", "any knowledge in the world");
  const secondTable = highlight("t", "b2", "the table is hard", 10, "green");
  const across = highlight("x", "b2", "the table is hard.\nIn daily life", 10, "pink");
  const all = [knowledge, secondTable];
  const around = (quote: string, blockId = "b1", from = 0, highlights = all) =>
    highlightAround(highlights, blocks, selection(blockId, quote, from))?.id ?? null;

  it("should find the highlight a selection lies entirely inside, its edges included", () => {
    expect(around("any knowledge in the world")).toBe("k");
    expect(around("knowledge in")).toBe("k");
  });

  it("should find none for a selection that runs out of a highlight, over two, or in another paragraph", () => {
    expect(around("there any knowledge")).toBeNull();
    expect(around("world? This", "b1", 0, [knowledge, highlight("q", "b1", "? This question")])).toBeNull();
    expect(around("daily life", "b3")).toBeNull();
  });

  it("should tell the same words apart by where they are in the paragraph", () => {
    expect(around("table is hard", "b2", 10)).toBe("t");
    expect(around("table is", "b2", 0)).toBeNull();
  });

  it("should follow a highlight over the paragraphs it runs into", () => {
    expect(around("daily", "b3", 0, [across])).toBe("x");
    expect(around("daily life, we", "b3", 0, [across])).toBeNull();
  });

  it("should pick, of two highlights that both hold the selection, the one painted on top: the later colour, else the newer", () => {
    const blueUnder = highlight("n", "b1", "knowledge in", 0, "blue");
    expect(around("knowledge", "b1", 0, [blueUnder, knowledge])).toBe("n");
    expect(around("knowledge", "b1", 0, [knowledge, highlight("y", "b1", "knowledge in")])).toBe("y");
  });
});

describe("highlightTarget", () => {
  it("should anchor a short selection on its term, without quotes or full stop, so a tap on that term finds the highlight", () => {
    const text = 'Known a priori, and "a priori." again.';
    const page = [block("p", text)];
    const raw = '"a priori."';
    const from = text.indexOf(raw);
    // As the reader's text narrows a short mouse selection before the word card opens: to the term inside it.
    const term = termSpan(raw)!;
    const target = highlightTarget(page, [], { blockId: "p", quote: raw.slice(term.start, term.end), from: from + term.start });
    expect(target).toEqual({ blockId: "p", offset: from + 1, quote: "a priori", around: null });

    const made: HighlightNote = { id: "h", chapterId: "c1", blockId: "p", quote: "a priori", offset: from + 1, mode: "highlight", color: "blue", lang: "bn" };
    // A tap takes the word's own span: on the highlighted "a priori" it offers to change it, on the other one to add one.
    expect(highlightTarget(page, [made], { blockId: "p", quote: "a priori", from: text.lastIndexOf("a priori") })?.around).toBe(made);
    expect(highlightTarget(page, [made], { blockId: "p", quote: "a priori", from: text.indexOf("a priori") })?.around).toBeNull();
  });
});

describe("quoteStart", () => {
  it("should place the selected words at or after where the selection starts in its paragraph", () => {
    const text = textOf("b2");
    expect(quoteStart(blocks, "b2", "the table is", 0)).toEqual({ blockId: "b2", offset: text.indexOf("the table is") });
    expect(quoteStart(blocks, "b2", "table is", 6)).toEqual({ blockId: "b2", offset: text.lastIndexOf("table is") });
  });

  it("should place a selection that starts past a paragraph's last word in the next paragraph", () => {
    const end = textOf("b1").length;
    expect(quoteStart(blocks, "b1", "The table is", end)).toEqual({ blockId: "b2", offset: 0 });
  });

  it("should place a selection over several paragraphs at the end of the first", () => {
    const text = textOf("b1");
    expect(quoteStart(blocks, "b1", "is hard.\nThe table", 30)).toEqual({ blockId: "b1", offset: text.length - "is hard.".length });
  });

  it("should give no place for words that are not where the selection is", () => {
    expect(quoteStart(blocks, "b1", "Not in the book", 0)).toBeNull();
    expect(quoteStart(blocks, "gone", "The table", 0)).toBeNull();
  });
});

describe("a page in the reader's language alone", () => {
  const whole = highlight("w", "b2", textOf("b2"), 0, "green");
  const part = highlight("p", "b1", "any knowledge in the world");

  it("should show a highlight over a whole paragraph as that paragraph painted, and one over part of it as a dab, in every paragraph it covers", () => {
    expect(marksAlone(blocks, [part, whole])).toEqual({ whole: new Map([["b2", "green"]]), part: new Map([["b1", "yellow"]]) });
    const across = highlight("x", "b1", `This question is hard.\n${textOf("b2")}\nIn daily life`, 0, "pink");
    expect(marksAlone(blocks, [across])).toEqual({ whole: new Map([["b2", "pink"]]), part: new Map([["b1", "pink"], ["b3", "pink"]]) });
  });

  it("should reach, from a paragraph picked in its translation, the same highlight as its words do in the book", () => {
    const picked = { blockId: "b2", quote: wholePassage(["b2"], blocks)!.text, from: 0 };
    expect(highlightTarget(blocks, [part, whole], picked)?.around).toBe(whole);
    // So does each paragraph of a highlight made over several of them.
    const two = highlight("2", "b2", wholePassage(["b2", "b3"], blocks)!.text, 0, "blue");
    for (const blockId of ["b2", "b3"]) {
      expect(highlightTarget(blocks, [two], { blockId, quote: wholePassage([blockId], blocks)!.text, from: 0 })?.around).toBe(two);
    }
    // One over some of its words only is not the paragraph's: highlighting the paragraph makes a new one.
    expect(highlightTarget(blocks, [highlight("t", "b2", "the table is hard", 10)], picked)).toMatchObject({ blockId: "b2", offset: 0, around: null });
  });
});

describe("noteOn", () => {
  it("should find the reader's note on a highlight's own words, the newest of several, and none on other words", () => {
    const mark = highlight("h1", "b2", "the table is hard", 10);
    const note = (id: string, quote: string, offset: number): ReflectionNote => ({ id, chapterId: "c1", blockId: "b2", quote, offset, mode: "reflection", text: `A note, ${id}.`, lang: "bn" });
    const elsewhere = note("r0", "The table is brown", 0);
    expect(noteOn([note("r1", mark.quote, mark.offset), elsewhere, note("r2", mark.quote, mark.offset)], mark)?.id).toBe("r2");
    expect(noteOn([elsewhere], mark)).toBeNull();
    // The same words earlier in the paragraph are another place.
    expect(noteOn([note("r3", "the table", 4)], highlight("h2", "b2", "the table", 10))).toBeNull();
  });
});

describe("pressOnHighlight", () => {
  it("should close the open card at a second press on its highlight, keep it for the second half of a double-click, and open at any other press", () => {
    expect(pressOnHighlight("h1", "h1", 900)).toBe("close");
    expect(pressOnHighlight("h1", "h1", 120)).toBe("keep");
    expect(pressOnHighlight("h1", "h2", 900)).toBe("open");
    expect(pressOnHighlight(null, "h1", 900)).toBe("open");
    // A word outside every highlight: its own card, whatever is open.
    expect(pressOnHighlight("h1", null, 900)).toBe("open");
  });
});
