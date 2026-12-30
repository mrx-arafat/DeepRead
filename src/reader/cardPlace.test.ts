import { describe, expect, it } from "vitest";
import { besideLine, underPassage } from "./cardPlace.ts";

// A window whose text shows from 60 to 630 px. A card wants 320 px and makes do with 190.
const view = { top: 60, bottom: 630, need: 320, least: 190 };

describe("besideLine", () => {
  it("should put the card level with the selected line, not with a paragraph that begins above the window, and leave the page", () => {
    expect(besideLine({ ...view, line: 250, own: -200, above: -Infinity })).toEqual({ shift: 450, scroll: 0 });
  });

  it("should put the card higher than a line near the foot of the window, so that it has its room", () => {
    expect(besideLine({ ...view, line: 560, own: 540, above: -Infinity })).toEqual({ shift: -230, scroll: 0 });
  });

  it("should stay clear of the card above, and move the page only by what the card then lacks, never taking the line away", () => {
    expect(besideLine({ ...view, line: 560, own: 540, above: 400 })).toEqual({ shift: -140, scroll: 0 });
    expect(besideLine({ ...view, line: 560, own: 600, above: 600 })).toEqual({ shift: 0, scroll: 160 });
    expect(besideLine({ ...view, line: 100, own: 600, above: 600 })).toEqual({ shift: 0, scroll: 40 });
  });
});

describe("underPassage", () => {
  it("should leave the page when the card can be read from its start, and otherwise move it by the least", () => {
    expect(underPassage({ top: 60, bottom: 630, line: 400, own: 480, show: 144 })).toBe(0);
    expect(underPassage({ top: 60, bottom: 630, line: 400, own: 700, show: 144 })).toBe(214);
    expect(underPassage({ top: 60, bottom: 630, line: 0, own: 20, show: 144 })).toBe(-40);
  });

  it("should keep the selected line on the screen with less of the card, as long as its head can be seen", () => {
    expect(underPassage({ top: 60, bottom: 630, line: 300, own: 780, show: 144 })).toBe(240);
    expect(underPassage({ top: 60, bottom: 630, line: 100, own: 780, show: 144 })).toBe(294);
  });
});
