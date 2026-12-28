import { describe, expect, it } from "vitest";
import { pageView, shareAbove } from "./pageView.ts";

const page = { on: true, saved: "only", asBook: false, glance: false, following: false } as const;

describe("what a page shows", () => {
  it.each([
    ["the book as it is while translation is off", { ...page, on: false }, "book"],
    ["the reader's language alone when they chose that", page, "only"],
    ["the book's words while the switch is held or turned to them", { ...page, glance: true }, "book"],
    ["the book's words with the switch turned to them, also under the voice", { ...page, asBook: true, following: true }, "book"],
    ["both while the voice or speed reading goes through the book's words", { ...page, following: true }, "both"],
  ])("should be %s", (_, state, view) => {
    expect(pageView(state)).toBe(view);
  });
});

describe("shareAbove", () => {
  it("tells how far into a paragraph the reader is, in whichever of its two languages is at their line", () => {
    const both = [{ top: -400, bottom: -100 }, { top: -90, bottom: 310 }];
    expect(shareAbove(both, 10)).toBe(0.25);
    expect(shareAbove(both, -250)).toBe(0.5);
    // A paragraph that starts below the line is held by its top.
    expect(shareAbove(both, -400)).toBeNull();
  });
});
