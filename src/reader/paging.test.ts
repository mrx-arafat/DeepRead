import { afterEach, describe, expect, it, vi } from "vitest";
import { type Box, barAwayAfterPress, chaptersIn, hasNextPage, linesIn, mergeLines, pageBack, pageEnd, pagesLeft, pointPiece, previousPageTop, showOnPage, snapShift } from "./paging.ts";

/** Lines 20px tall every 30px from `first`, as text set with some leading would give. */
const linesFrom = (first: number, count: number) =>
  Array.from({ length: count }, (_, at) => ({ top: first + at * 30, bottom: first + at * 30 + 20 }));

describe("mergeLines", () => {
  it("should make one line of the pieces of text that share it, top to bottom", () => {
    const pieces = [
      { top: 140, bottom: 160 },
      { top: 100, bottom: 120 },
      { top: 141, bottom: 162 },
      { top: 101, bottom: 121 },
    ];
    expect(mergeLines(pieces)).toEqual([
      { top: 100, bottom: 121 },
      { top: 140, bottom: 162 },
    ]);
  });
});

describe("chaptersIn", () => {
  it("should read non-enumerable DOMRect bounds when selecting laid-out chapters", () => {
    const rect = { get top() { return 900; }, get bottom() { return 1900; } };
    const chapter = { id: 1, getBoundingClientRect: () => rect };
    expect(chaptersIn([chapter], 1000, 1800)).toEqual([chapter]);
  });

  it("should select only chapters that overlap the page band, including its boundaries", () => {
    const chapter = (id: number, top: number, bottom: number) => ({ id, getBoundingClientRect: () => ({ top, bottom }) });
    const chapters = Array.from({ length: 80 }, (_, index) => chapter(index, index * 3000, index * 3000 + 900));
    chapters[10] = chapter(10, 90, 950);
    chapters[11] = chapter(11, 950, 1900);
    chapters[12] = chapter(12, 1900, 2050);

    const overlapping = chaptersIn(chapters, 1000, 2000);
    expect(overlapping.map(({ id }) => id)).toEqual([11, 12]);
    expect(overlapping).toHaveLength(2);
  });
});

describe("figure paging", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the card after a run whole when a page has room for it, and lets a longer one run on", () => {
    class Card {
      readonly bottom: number;
      constructor(bottom: number) { this.bottom = bottom; }
      matches(selector: string) { return selector.split(", ").includes(".run-card"); }
      getBoundingClientRect() { return { top: 200, bottom: this.bottom, left: 0, right: 600, width: 600, height: this.bottom - 200 }; }
    }
    let card = new Card(500);
    vi.stubGlobal("Element", Card);
    vi.stubGlobal("NodeFilter", { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_SKIP: 3 });
    vi.stubGlobal("window", { innerHeight: 560 });
    vi.stubGlobal("getComputedStyle", () => ({ scrollPaddingTop: "50px" }));
    let answer = 0;
    vi.stubGlobal("document", {
      documentElement: { dataset: { layout: "pages" } },
      querySelector: (selector: string) => selector === "main.page" ? { querySelectorAll: () => [card] } : {},
      querySelectorAll: () => [],
      createRange: () => ({}),
      createTreeWalker: (_root: unknown, _what: number, filter: { acceptNode(node: Card): number }) => ({
        nextNode() { answer = filter.acceptNode(card); return null; },
      }),
    });
    expect(linesIn(50, 550)).toEqual([{ top: 200, bottom: 500 }]);
    // 600 px on a page of 500: its own lines and buttons are measured instead.
    card = new Card(800);
    expect(linesIn(50, 550)).toEqual([]);
    expect(answer).toBe(3);
  });

  it("measures a figure without text as a whole page item", () => {
    class ElementBox {
      readonly figure: boolean;
      readonly top: number;
      readonly bottom: number;
      constructor(figure: boolean, top: number, bottom: number) {
        this.figure = figure;
        this.top = top;
        this.bottom = bottom;
      }
      matches(selector: string) { return this.figure && selector === "[data-book-figure]"; }
      getBoundingClientRect() { return { top: this.top, bottom: this.bottom, left: 0, right: 600, width: 600, height: this.bottom - this.top }; }
    }
    const chapter = new ElementBox(false, 0, 900);
    const figure = new ElementBox(true, 200, 500);
    vi.stubGlobal("Element", ElementBox);
    vi.stubGlobal("NodeFilter", { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_SKIP: 3 });
    vi.stubGlobal("document", {
      documentElement: { dataset: { layout: "pages" } },
      querySelector: (selector: string) => selector === "main.page" ? { querySelectorAll: () => [chapter] } : {},
      createRange: () => ({}),
      createTreeWalker: (_root: unknown, _what: number, filter: { acceptNode(node: ElementBox): number }) => ({
        nextNode() { filter.acceptNode(figure); return null; },
      }),
    });
    const measured = linesIn(100, 600);
    expect(measured).toEqual([{ top: 200, bottom: 500 }]);
    expect(pageEnd(measured, 100, 400)).toBe(200);
    expect(snapShift(measured, 300)).toBe(-100);
  });
});

describe("a card at the edge of the screen", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("should be no part of the page, with nothing in it, though it stands in the chapter", () => {
    const box = (names: string[]) => Object.assign(new (globalThis as unknown as { Element: new () => object }).Element(), {
      matches: (selector: string) => names.some((name) => selector.includes(name)),
      getBoundingClientRect: () => ({ top: 300, bottom: 600, left: 0, right: 390, width: 390, height: 300 }),
    });
    vi.stubGlobal("Element", class {});
    vi.stubGlobal("NodeFilter", { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_SKIP: 3 });
    const chapter = box([]);
    const card = box([".note:not(", "[data-dock]"]);
    let answer = 0;
    vi.stubGlobal("document", {
      documentElement: { dataset: { layout: "pages" } },
      querySelector: () => ({ querySelectorAll: () => [chapter] }),
      createRange: () => ({}),
      createTreeWalker: (_root: unknown, _what: number, filter: { acceptNode(node: unknown): number }) => ({ nextNode: () => { answer = filter.acceptNode(card); return null; } }),
    });
    expect(linesIn(50, 650)).toEqual([]);
    expect(answer).toBe(2);
  });
});

describe("pointPiece", () => {
  it("keeps a point of a summary whole, the first of a part with its name, and lets one taller than a page run on", () => {
    const at = (top: number, bottom: number, first: unknown = null) => ({ getBoundingClientRect: () => ({ top, bottom }), querySelector: () => first });
    const point = (top: number, bottom: number, firstOfPart: boolean, firstOfAll: boolean) => {
      const self: Record<string, unknown> = at(top, bottom);
      const boxes: Record<string, unknown> = { ".aid": at(0, 2_000, firstOfAll ? self : null), ".recap-part": at(top - 40, 900, firstOfPart ? self : null) };
      self.closest = (selector: string) => boxes[selector];
      return self as unknown as Element;
    };
    expect(pointPiece(point(200, 300, false, false), 500)).toEqual({ top: 200, bottom: 300 });
    expect(pointPiece(point(200, 300, true, false), 500)).toEqual({ top: 160, bottom: 300 });
    expect(pointPiece(point(100, 200, true, true), 500)).toEqual({ top: 0, bottom: 200 });
    expect(pointPiece(point(200, 800, true, false), 500)).toBeNull();
    // A paragraph runs on over the pages: only its first line stays with the name.
    expect(pointPiece(point(200, 800, true, false), 500, 30)).toEqual({ top: 160, bottom: 230 });
  });
});

describe("pageEnd", () => {
  const lines = linesFrom(40, 6);

  it("should end the page at the first line that does not fit whole", () => {
    // 160-180 crosses the page bottom at 175.
    expect(pageEnd(lines, 40, 175)).toBe(160);
  });

  it("should end the page where the next chapter starts, so each chapter opens on a page of its own", () => {
    expect(pageEnd(lines, 40, 175, [100])).toBe(100);
    // A chapter starting this very page does not end it.
    expect(pageEnd(lines, 40, 175, [40])).toBe(160);
  });

  it("should end at the page bottom when every line fits, or when one line is taller than the page", () => {
    expect(pageEnd(lines, 40, 400)).toBe(400);
    expect(pageEnd([{ top: 40, bottom: 900 }], 40, 175)).toBe(175);
  });
});

describe("snapShift", () => {
  it("should move a line cut by the top of the page down to start there", () => {
    expect(snapShift(linesFrom(25, 3), 40)).toBe(-15);
  });

  it("should leave a page that starts on a line as it is", () => {
    expect(snapShift(linesFrom(40, 3), 40)).toBe(0);
  });
});

describe("pageBack", () => {
  const frame = { top: 40, bottom: 175 };
  /** The page before the one starting at `current`: where it ends, and where turning on again starts. */
  const back = (lines: Box[], current: number) => {
    const scroll = previousPageTop(lines, current, frame.top, frame.bottom) - frame.top;
    const inWindow = lines.map((line) => ({ top: line.top - scroll, bottom: line.bottom - scroll }));
    const { shown, next } = pageBack(frame, pageEnd(inWindow, frame.top, frame.bottom), current - scroll);
    return { start: scroll + frame.top, shown: shown + scroll, next: next + scroll };
  };

  it("should end an ordinary page where the one the reader came from starts", () => {
    expect(back(linesFrom(0, 20), 300)).toEqual({ start: 180, shown: 300, next: 300 });
  });

  it("should fill a page that a card did not fit on, and still turn on to the page the reader came from", () => {
    // A card of 100 px, then two lines, then the page the reader was on.
    const lines = [...linesFrom(0, 5), { top: 150, bottom: 250 }, ...linesFrom(260, 10)];
    expect(back(lines, 320)).toEqual({ start: 260, shown: 380, next: 320 });
  });
});

describe("previousPageTop", () => {
  // Document coordinates: lines every 30px from the top of the book.
  const lines = linesFrom(0, 20);

  it("should start the page before on the first whole line that fits above the current one", () => {
    // The page is 135px tall (40 to 175 in the window), so the page before starts at or after 300 - 135.
    expect(previousPageTop(lines, 300, 40, 175)).toBe(180);
  });

  it("should end that page where the current one starts, so turning on again comes back to it", () => {
    const top = previousPageTop(lines, 300, 40, 175);
    const scroll = top - 40;
    const inWindow = lines.map((line) => ({ top: line.top - scroll, bottom: line.bottom - scroll }));
    expect(pageEnd(inWindow, 40, 175) + scroll).toBe(300);
  });

  it("should start the page before at a chapter start between the two, as no page runs across one", () => {
    expect(previousPageTop(lines, 300, 40, 175, [200])).toBe(200);
    // Above that chapter's first line, in the space over its title: the page still starts at the chapter's top.
    expect(previousPageTop(lines, 300, 40, 175, [170])).toBe(170);
    // A chapter starting further back than a page away is another page's business.
    expect(previousPageTop(lines, 300, 40, 175, [100])).toBe(180);
  });

  it("should go no further back than the start of the book", () => {
    expect(previousPageTop(lines, 60, 40, 175)).toBe(0);
  });
});

describe("pagesLeft", () => {
  it("should count the pages after this one up to the chapter's last line", () => {
    // 700px of chapter after this page's end, 135px a page.
    expect(pagesLeft(1000, 300, 40, 175)).toBe(6);
  });

  it("should say none are left on the chapter's last page", () => {
    expect(pagesLeft(280, 300, 40, 175)).toBe(0);
  });
});

describe("hasNextPage", () => {
  it("should offer another page only while something is still hidden below this one", () => {
    // The end of the book, with "Mark as finished" under the foot of the page and 41px left to turn.
    expect(hasNextPage(719, 662, 1736, 1777)).toBe(true);
    // The same place with everything in view and only blank paper left.
    expect(hasNextPage(640, 662, 1736, 1777)).toBe(false);
    expect(hasNextPage(678, 662, 1777, 1777)).toBe(false);
  });
});

describe("barAwayAfterPress", () => {
  it("should leave the bar shown after a mouse press in the top margin, and let a finger show it and send it away", () => {
    const mouse = true;
    const finger = false;
    // The pointer brought the bar just by coming there: the press was meant for the bar.
    expect(barAwayAfterPress(false, mouse)).toBe(false);
    // A page turned by key, with the pointer resting in the margin, had sent it away.
    expect(barAwayAfterPress(true, mouse)).toBe(false);
    expect(barAwayAfterPress(true, finger)).toBe(false);
    expect(barAwayAfterPress(false, finger)).toBe(true);
  });
});

describe("showOnPage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("should report a turn only when the sentence is outside the current page", () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("document", {
      documentElement: {},
      querySelectorAll: () => [{ getBoundingClientRect: () => ({ top: 650 }) }],
    });
    vi.stubGlobal("window", { innerHeight: 720, scrollY: 100, scrollTo });
    vi.stubGlobal("getComputedStyle", () => ({ scrollPaddingTop: "60px" }));

    expect(showOnPage({ top: 100, bottom: 120 })).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(showOnPage({ top: 680, bottom: 700 })).toBe(true);
    expect(scrollTo).toHaveBeenCalledWith({ top: 720, behavior: "instant" });

    // The reader has turned ahead of the voice: a page is turned back only when that is asked for.
    scrollTo.mockClear();
    expect(showOnPage({ top: -4, bottom: 80 }, true)).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
    expect(showOnPage({ top: -4, bottom: 80 })).toBe(true);
  });
});
