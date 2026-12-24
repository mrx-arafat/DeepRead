import { describe, expect, it } from "vitest";
import type { AskSource } from "../../../shared/types.ts";
import { answerNames, linesInCommon } from "./answers.ts";

const line = (blockId: string, offset: number, quote: string): AskSource => ({ chapterId: "c1", blockId, offset, quote, before: "", after: "", part: 0 });

describe("answerNames", () => {
  it("should call each answer by its model, in as few words as tell it from the others, and by its service where two share a name", () => {
    const haiku = { id: "main:haiku", name: "Claude Haiku 4.5", service: "OpenRouter" };
    const sonnet = { id: "main:sonnet", name: "Claude Sonnet 4.5", service: "OpenRouter" };
    expect(answerNames([haiku, sonnet])).toEqual([
      { full: "Claude Haiku 4.5", brief: "Claude Haiku", letter: "H" },
      { full: "Claude Sonnet 4.5", brief: "Claude Sonnet", letter: "S" },
    ]);
    expect(answerNames([haiku, { ...haiku, id: "s2:haiku", service: "Anthropic" }]).map((name) => name.full)).toEqual(["Claude Haiku 4.5 (OpenRouter)", "Claude Haiku 4.5 (Anthropic)"]);
    // An answer kept before DeepRead noted who wrote it has no model's name to shorten.
    expect(answerNames([undefined, sonnet])).toEqual([
      { full: "First answer", brief: "the first answer", letter: "F" },
      { full: "Claude Sonnet 4.5", brief: "Claude", letter: "C" },
    ]);
  });
});

describe("linesInCommon", () => {
  it("should count a line as shared when another answer quotes more or less of it, and say nothing where there is nothing to compare", () => {
    const mine = [line("b1", 10, "Call me Ishmael."), line("b2", 0, "Some years ago")];
    // The same line of b1, quoted from further back and cut shorter; and a line of b2 that only starts where mine ends.
    const theirs = [line("b1", 4, "said: Call me"), line("b2", 14, ", never mind how long")];
    expect(linesInCommon(mine, [{ name: "DeepSeek V3", lines: theirs }])).toBe("1 of these 2 lines is also in DeepSeek V3\u2019s answer.");
    expect(linesInCommon([mine[0]!], [{ name: "DeepSeek V3", lines: theirs }])).toBe("This line is also in DeepSeek V3\u2019s answer.");
    expect(linesInCommon(mine, [{ name: "First answer", lines: mine }])).toBe("All 2 of these lines are also in the first answer.");
    // Three answers: the two others are not named one by one.
    expect(linesInCommon(mine, [{ name: "DeepSeek V3", lines: theirs }, { name: "Qwen3", lines: [] }])).toBe("1 of these 2 lines is also in another answer.");
    expect(linesInCommon([], [{ name: "DeepSeek V3", lines: theirs }])).toBe("The tabs under the pages are from DeepSeek V3\u2019s answer.");
    // No other answer, or none with a line of the book.
    expect(linesInCommon(mine, [])).toBe("");
    expect(linesInCommon(mine, [{ name: "DeepSeek V3", lines: [] }])).toBe("");
  });
});
