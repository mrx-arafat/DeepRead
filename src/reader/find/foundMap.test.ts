import { describe, expect, it } from "vitest";
import { firstFrom, marksPath, nearestTo, spotOf, stretchesOf } from "./foundMap.ts";

describe("the book as a line", () => {
  const line = stretchesOf([
    { id: "c1", title: "One", wordCount: 100 },
    { id: "c2", title: "Two", wordCount: 300 },
  ]);

  it("should place a passage by its chapter's share of the book", () => {
    expect(spotOf(line, "c1", 0.5)).toBe(0.125);
    expect(spotOf(line, "c2", 0.5)).toBe(0.625);
  });

  it("should give a chapter without words a stretch of its own", () => {
    const [plate, text] = stretchesOf([{ id: "plate", title: "", wordCount: 0 }, { id: "text", title: "", wordCount: 9 }]);
    expect([plate!.start, plate!.end, text!.start, text!.end]).toEqual([0, 0.1, 0.1, 1]);
  });

  it("should start from the reader's page and go round the end of the book", () => {
    const spots = [0.1, 0.4, 0.8];
    expect(firstFrom(spots, 0.3, 1)).toBe(1);
    expect(firstFrom(spots, 0.3, -1)).toBe(0);
    expect(firstFrom(spots, 0.9, 1)).toBe(0);
    expect(firstFrom(spots, 0.05, -1)).toBe(2);
    expect(firstFrom(spots, 0.9, -1)).toBe(2);
    expect(firstFrom([], 0.5, 1)).toBe(-1);
    expect(firstFrom([], 0.5, -1)).toBe(-1);
  });

  it("should find the place closest to a finger, and draw places on one spot once", () => {
    expect(nearestTo([0.1, 0.4, 0.8], 0.55)).toBe(1);
    expect(nearestTo([], 0.5)).toBe(-1);
    expect(marksPath([0.5, 0.50001, 1])).toBe("M1000 0V1M2000 0V1");
  });
});
