import { afterEach, describe, expect, it, vi } from "vitest";
import { besideLine, passageLines, startShift, underPassage } from "./cardPlace.ts";
import * as dom from "./domText.ts";
import * as mounted from "./mountRegistry.ts";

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

describe("startShift", () => {
  const under = (top: number) => [{ top, bottom: top + 30 }, { top: top + 30, bottom: top + 60 }];

  it("should show the first two lines of a text opened under the pressed line, by the least", () => {
    expect(startShift(under(500), 300, view)).toBe(0);
    expect(startShift(under(600), 300, view)).toBe(30);
  });

  it("should show one line rather than take the pressed line off the screen", () => {
    expect(startShift(under(600), 80, view)).toBe(0);
    expect(startShift(under(615), 80, view)).toBe(15);
  });

  it("should let the pressed line go where the text would not be seen at all otherwise, and move no more once it is", () => {
    expect(startShift(under(1300), 300, view)).toBe(730);
    expect(startShift(under(570), -430, view)).toBe(0);
  });

  it("should go back up to a text that ends above the window", () => {
    expect(startShift(under(-400), -400, view)).toBe(-460);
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

describe("passageLines", () => {
  afterEach(() => vi.restoreAllMocks());

  it("should give the place of each line of a passage, also where the browser's boxes cannot be copied", () => {
    // As a DOMRect: its numbers are read from the class, and a copy has none.
    class Rect {
      readonly #top: number;
      constructor(top: number) { this.#top = top; }
      get top() { return this.#top; }
      get bottom() { return this.#top + 20; }
    }
    const block = { dataset: { block: "b1" }, closest: () => null } as unknown as HTMLElement;
    vi.spyOn(mounted, "blockElement").mockReturnValue(block);
    vi.spyOn(dom, "blockText").mockReturnValue("one two three");
    const within = vi.spyOn(dom, "rangeWithin").mockReturnValue({ getClientRects: () => [new Rect(130), new Rect(100)] } as unknown as Range);
    expect(passageLines({ blockId: "b1", quote: "two three" })).toEqual([{ top: 100, bottom: 120 }, { top: 130, bottom: 150 }]);
    expect(within).toHaveBeenCalledWith(block, 4, 13);
  });
});
