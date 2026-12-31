import { describe, expect, it } from "vitest";
import { inPairs, roomForTwo } from "./sideBySide.ts";

describe("roomForTwo", () => {
  it.each([
    [15, 748],
    [19, 924],
    [26, 1232],
  ])("should have room for two columns of %i px text from %i px on", (size, least) => {
    expect(roomForTwo(least, size)).toBe(true);
    expect(roomForTwo(least - 1, size)).toBe(false);
  });
});

describe("inPairs", () => {
  it.each([
    ["ready", 3, true],
    ["loading", 3, true],
    // Not asked for yet: the English already stands where it will stay.
    ["off", 3, true],
    ["failed", 3, false],
    ["refused", 3, false],
    ["ready", 0, false],
  ] as const)("should, for a chapter whose translation is %s and that has %i paragraphs, be %s", (status, blocks, pairs) => {
    expect(inPairs(status, blocks)).toBe(pairs);
  });
});
