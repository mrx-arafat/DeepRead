import { describe, expect, it } from "vitest";
import { nextStop, type Stop } from "./tabHere.ts";

const bar = (name: string): Stop<string> => ({ element: name, inBook: false, seen: true, card: null });
const book = (name: string, seen: boolean, card: string | null = null): Stop<string> => ({ element: name, inBook: true, seen, card });

// Chapter two was loaded above the reader, who is in the middle of chapter three.
const page = [
  bar("settings"),
  book("chapter 2: original pages", false),
  book("chapter 2: text", false),
  book("chapter 3: original pages", false),
  book("keep the note above", true),
  { ...book("chapter 3: text at the eye line", true), reading: true },
  book("fold the note", true, "note"),
  book("remove the note", false, "note"),
  book("chapter 3: summary", false),
];
const tab = (from: string | null) => nextStop(page, from, 1)?.element ?? null;
const back = (from: string | null) => nextStop(page, from, -1)?.element ?? null;

describe("nextStop", () => {
  it("should start at the text on the screen, from nowhere and from a control the reader has scrolled away from", () => {
    expect(tab(null)).toBe("chapter 3: text at the eye line");
    expect(tab("chapter 2: original pages")).toBe("chapter 3: text at the eye line");
    // From the top bar every control on the screen comes by, also one that stands before that text.
    expect(tab("settings")).toBe("keep the note above");
    expect(tab("keep the note above")).toBe("chapter 3: text at the eye line");
  });

  it("should go back from the text to the top bar, past what is off the screen", () => {
    expect(back("keep the note above")).toBe("settings");
    expect(back(null)).toBe("keep the note above");
  });

  it("should go through a card to its end, also where it runs off the screen, and leave the page after the last stop", () => {
    expect(tab("fold the note")).toBe("remove the note");
    expect(tab("remove the note")).toBeNull();
  });
});
