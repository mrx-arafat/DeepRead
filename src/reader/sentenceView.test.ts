import { afterEach, describe, expect, it } from "vitest";
import { besideText, clearSpan, dockFor, placeInView, scrollTopFor, setNoticeStrip } from "./sentenceView.ts";

const WINDOW = 900;
const VIEW = { top: 64, bottom: 836 };

describe("placeInView", () => {
  it("should say a sentence is above the window when it ended behind the top bar", () => {
    expect(placeInView({ top: -400, bottom: -360 }, WINDOW)).toBe("above");
  });

  it("should say a sentence is below the window when it starts under the player", () => {
    expect(placeInView({ top: 880, bottom: 940 }, WINDOW)).toBe("below");
  });

  it("should say a sentence is in view when part of it is on screen", () => {
    expect(placeInView({ top: -60, bottom: 120 }, WINDOW)).toBe("in");
  });
});

describe("scrollTopFor", () => {
  it("should not scroll when the sentence sits in the comfortable middle", () => {
    expect(scrollTopFor({ top: 300, bottom: 360 }, WINDOW, 1200)).toBeNull();
  });

  it("should put a sentence far below a third of the way down the window", () => {
    expect(scrollTopFor({ top: 1500, bottom: 1560 }, WINDOW, 1000)).toBe(1000 + 1500 - 270);
  });

  it("should scroll back up for a sentence above the window", () => {
    expect(scrollTopFor({ top: -2000, bottom: -1950 }, WINDOW, 2500)).toBe(2500 - 2000 - 270);
  });

  it("should leave the page alone when the sentence is whole on it, and show one cut by the top bar with the least move", () => {
    expect(scrollTopFor({ top: 58, bottom: 118 }, WINDOW, 1000)).toBeNull();
    expect(scrollTopFor({ top: 20, bottom: 118 }, WINDOW, 1000)).toBe(1000 + 20 - 90);
  });

  it("should only ever move onward when the page follows the voice by itself", () => {
    // The reader is a little ahead: the sentence is at the top edge, and a third of the way down would be back up.
    expect(scrollTopFor({ top: 58, bottom: 118 }, WINDOW, 1000, true)).toBeNull();
    expect(scrollTopFor({ top: 800, bottom: 860 }, WINDOW, 1000, true)).toBe(1000 + 800 - 270);
  });
});

describe("while the notice of a new version has moved the player up", () => {
  afterEach(() => setNoticeStrip(0));

  it("should follow the voice, and offer the way back, that much sooner", () => {
    const low = { top: 700, bottom: 730 };
    const behindPlayer = { top: 780, bottom: 830 };
    expect(scrollTopFor(low, WINDOW, 1000, true)).toBeNull();
    expect(placeInView(behindPlayer, WINDOW)).toBe("in");
    setNoticeStrip(53);
    expect(scrollTopFor(low, WINDOW, 1000, true)).toBe(1000 + 700 - 270);
    expect(placeInView(behindPlayer, WINDOW)).toBe("below");
  });

  it("should bring a long sentence higher than a third of the way down, so its end is not under the player", () => {
    setNoticeStrip(53);
    // 254 px of text on a 568 px phone: it has to end by 375, so it starts at 121 and not at 170.
    expect(scrollTopFor({ top: 500, bottom: 754 }, 568, 1000)).toBe(1000 + 500 - 121);
    // On a phone held sideways it does not fit: as high as the top bar lets it.
    expect(scrollTopFor({ top: 300, bottom: 425 }, 390, 1000)).toBe(1000 + 300 - 90);
  });
});

describe("clearSpan", () => {
  it("should keep the sentence being read clear when the card fits above it", () => {
    expect(clearSpan({ top: 607, bottom: 636 }, [{ top: 543, bottom: 603 }], 260, VIEW)).toEqual({ top: 543, bottom: 636 });
  });

  it("should give up the less important sentence when both leave no room for the card", () => {
    const spoken = { top: 380, bottom: 440 };
    const own = { top: 200, bottom: 700 };
    expect(clearSpan({ top: 400, bottom: 430 }, [spoken, own], 300, VIEW)).toEqual({ top: 380, bottom: 440 });
  });

  it("should ignore a sentence that is out of view", () => {
    const gone = { top: -500, bottom: -440 };
    expect(clearSpan({ top: 300, bottom: 330 }, [gone, { top: 280, bottom: 350 }], 300, VIEW)).toEqual({ top: 280, bottom: 350 });
  });

  it("should cover only the word when the card fits on neither side of a long sentence", () => {
    expect(clearSpan({ top: 300, bottom: 330 }, [{ top: 80, bottom: 820 }], 300, VIEW)).toEqual({ top: 300, bottom: 330 });
  });
});

describe("where a phone's card stands", () => {
  const screen = { top: 0, bottom: 568 };

  it("should stand at the foot of the screen, clear of the word's sentence", () => {
    expect(dockFor({ top: 100, bottom: 126 }, [{ top: 74, bottom: 180 }], screen)).toEqual({ side: "bottom", room: 388 });
  });

  it("should move to the top when the word is too low for a card under it", () => {
    expect(dockFor({ top: 420, bottom: 446 }, [{ top: 394, bottom: 500 }], screen)).toEqual({ side: "top", room: 394 });
  });

  it("should never cover the word, even mid-screen in a sentence that fills the page", () => {
    // Neither side has room for the sentence: the card takes the bigger side of the word alone, and scrolls inside it.
    expect(dockFor({ top: 300, bottom: 340 }, [{ top: 60, bottom: 560 }], screen)).toEqual({ side: "top", room: 300 });
  });
});

describe("besideText", () => {
  it("should give a word's card its own width and the notes' gutter where there is room for both", () => {
    // The text has moved over for a note: 24 + 416 + 40 px beside it.
    expect(besideText(480, 40, 16)).toEqual({ width: 336, gap: 40 });
  });

  it("should make the card narrower, then bring it nearer, but never put it over the text", () => {
    // A window of 1320 and of 1280 px, with a column of 608 in the middle.
    expect(besideText(356, 40, 16)).toEqual({ width: 304, gap: 40 });
    expect(besideText(336, 40, 16)).toEqual({ width: 304, gap: 20 });
  });

  it("should have no place for the card where even the narrowest one would touch the text", () => {
    expect(besideText(328, 40, 16)).toEqual({ width: 304, gap: 12 });
    expect(besideText(327, 40, 16)).toBeNull();
  });
});
