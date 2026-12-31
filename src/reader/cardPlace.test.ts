import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { besideLine, passageLines, riseBy, showStart, startShift, underPassage } from "./cardPlace.ts";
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

  it("should stand lower under a note the reader is writing without moving the page, unless the card would not be seen at all", () => {
    // Without the note it has its room from 400 on. Under the note it starts at 500, with 130 px of it in the window.
    expect(besideLine({ ...view, line: 560, own: 500, above: 500, noteless: 400 })).toEqual({ shift: 0, scroll: 0 });
    // At 600 only 30 px would show: the page moves by what is missing to 72.
    expect(besideLine({ ...view, line: 560, own: 600, above: 600, noteless: 400 })).toEqual({ shift: 0, scroll: 42 });
  });
});

describe("riseBy", () => {
  it("should take the card up by what of its answer does not fit, as far as the top of the page or the card above, and never down", () => {
    // 120 px of the answer are out of sight under a card that starts at 400: it goes up by those.
    expect(riseBy({ lack: 120, top: 400, floor: 60 })).toBe(120);
    // A longer answer takes it to the top of the page, 340 px up, and scrolls in the card from there.
    expect(riseBy({ lack: 500, top: 400, floor: 60 })).toBe(340);
    // All of it shows, or the reader has scrolled the card past the top: it stays.
    expect(riseBy({ lack: 0, top: 400, floor: 60 })).toBe(0);
    expect(riseBy({ lack: 200, top: 20, floor: 60 })).toBe(0);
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

describe("showStart, on a browser that does not say when a scroll has ended", () => {
  let scrolled: number, page: EventTarget, asked: number[];
  // A text of two lines of 30 px, 208 px under the foot of a window of 700.
  const text = { getBoundingClientRect: () => ({ top: 840 - scrolled, bottom: 900 - scrolled }) } as unknown as Element;

  beforeEach(() => {
    vi.useFakeTimers();
    [scrolled, asked] = [0, []];
    page = Object.assign(new EventTarget(), { documentElement: { dataset: {} }, querySelector: () => null, querySelectorAll: () => [] });
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", Object.assign(new EventTarget(), { innerHeight: 700, scrollBy: ({ top }: { top: number }) => void asked.push(top) }));
    vi.stubGlobal("getComputedStyle", () => ({ lineHeight: "30px" }));
    showStart(text, 2, "smooth");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const moveTo = (at: number) => {
    scrolled = at;
    page.dispatchEvent(new Event("scroll"));
  };

  it("should go on from where the scroll was cut short, and stop once the text shows", () => {
    moveTo(50);
    vi.advanceTimersByTime(60);
    moveTo(90);
    vi.advanceTimersByTime(60);
    expect(asked).toEqual([208]);
    vi.advanceTimersByTime(1000);
    expect(asked).toEqual([208, 118]);
    moveTo(208);
    vi.advanceTimersByTime(1000);
    expect(asked).toEqual([208, 118]);
  });

  it("should leave the page to a reader who moves it, and not try again where it cannot move", () => {
    vi.advanceTimersByTime(1000);
    expect(asked).toEqual([208]);
    moveTo(90);
    window.dispatchEvent(new Event("touchmove"));
    vi.advanceTimersByTime(1000);
    expect(asked).toEqual([208]);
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
