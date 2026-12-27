import { describe, expect, it } from "vitest";
import { lineAround, MAX_WORD_LINE_CHARS } from "../../shared/words.ts";

describe("lineAround", () => {
  const at = (text: string, word: string) => ({ start: text.indexOf(word), end: text.indexOf(word) + word.length });

  it("should keep a short sentence whole, and say where the word starts in it", () => {
    const text = "It was so. The former buffoon showed an insolent propensity. He left.";
    expect(lineAround(text, { start: 11, end: 60 }, at(text, "insolent"))).toEqual({ line: "The former buffoon showed an insolent propensity.", lineOffset: 29 });
  });

  it.each([
    ["in the middle", `${"before ".repeat(80)}insolent${" after".repeat(80)}`, /^…before .* after…$/],
    ["at the start", `insolent${" after".repeat(120)}`, /^insolent .* after…$/],
    ["at the end", `${"before ".repeat(120)}insolent`, /^…before .* insolent$/],
  ])("should cut a long sentence between words around a word %s", (_where, text, shape) => {
    const { line, lineOffset } = lineAround(text, { start: 0, end: text.length }, at(text, "insolent"));
    expect(line.length).toBeLessThanOrEqual(MAX_WORD_LINE_CHARS);
    expect(line.length).toBeGreaterThan(MAX_WORD_LINE_CHARS - 20);
    expect(line).toMatch(shape);
    expect(line.slice(lineOffset, lineOffset + 8)).toBe("insolent");
  });
});
