import { describe, expect, it } from "vitest";
import { type Burst, burstAfter, fastWay } from "./fastScroll.ts";

const SCREEN = 800;
/** The way a scroll through these places counts as fast, one place every `every` ms. */
const way = (every: number, places: number[]) =>
  fastWay(places.reduce<Burst>((burst, y, index) => burstAfter(burst, { at: index * every, y }, SCREEN), []), SCREEN);
/** Places `step` px apart, `count` of them, from `from` on. */
const run = (from: number, step: number, count: number) => Array.from({ length: count }, (_, index) => from + index * step);

describe("a fast scroll", () => {
  it("should be a flick through the book, either way", () => {
    expect(way(16, run(5000, 60, 30))).toBe("end");
    expect(way(16, run(9000, -60, 30))).toBe("start");
  });

  it("should be a mouse wheel turned quickly, notch after notch", () => {
    expect(way(60, run(5000, 100, 14))).toBe("end");
  });

  it("should be three quick turns of a coarse wheel from rest", () => {
    const turns = [{ at: 0, y: 5000 }, { at: 3000, y: 5420 }, { at: 3150, y: 5840 }, { at: 3300, y: 6260 }];
    expect(fastWay(turns.reduce<Burst>((burst, point) => burstAfter(burst, point, SCREEN), []), SCREEN)).toBe("end");
  });

  it("should not be reading on: one screen moved, or many at a walking pace", () => {
    expect(way(16, run(5000, 25, 33))).toBe(null);
    expect(way(16, run(5000, 12, 400))).toBe(null);
  });

  it("should not be the page growing above the reader, who has not moved", () => {
    expect(way(16, [...run(5000, 10, 5), ...run(17000, 10, 5)])).toBe(null);
  });

  it("should count again from where the reader turned round", () => {
    expect(way(16, [...run(5000, 60, 30), ...run(6740, -60, 10)])).toBe(null);
    expect(way(16, [...run(5000, 60, 30), ...run(6740, -60, 30)])).toBe("start");
  });
});
