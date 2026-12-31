import { beforeEach, describe, expect, it, vi } from "vitest";
import { asChosen, keepBookTongue, shownChoice, noteOf, readBookTongue, readingOf, saysReadIn, saysWhose, tongueOf, turned, usualChoice } from "./bookTongue.ts";

const bangla = { translation: true, translationView: "only" } as const;
const english = { translation: false, translationView: "only" } as const;

describe("the language a book is read in", () => {
  it("should follow the choice in Aa until the reader chooses for the book, and then keep the book's own", () => {
    expect(readingOf(null, bangla, true)).toMatchObject({ on: true, way: "only", rests: false, choice: "only" });
    expect(readingOf(null, english, true)).toMatchObject({ on: false, choice: "book" });
    // Chosen for this book, while Aa says English for the others, and the other way round.
    expect(readingOf({ way: "both", rests: false }, english, true)).toMatchObject({ on: true, way: "both", choice: "both" });
    expect(readingOf({ way: "book", rests: false }, bangla, true)).toMatchObject({ on: false, choice: "book" });
    // Turned to English with the switch: the page is the book's, and the switch stays, to turn it back the way it was.
    expect(readingOf({ way: "both", rests: true }, bangla, true)).toMatchObject({ on: true, way: "both", rests: true, choice: "book" });
  });

  it("should be English, and say so, for a reader the admin does not translate for", () => {
    expect(readingOf(null, bangla, false)).toMatchObject({ on: false, off: true, choice: "book" });
    expect(readingOf(null, english, false)).toMatchObject({ on: false, off: false, choice: "book" });
  });

  it("should change over when the other side of the switch is pressed, and do nothing when the lit one is", () => {
    const inBangla = readingOf(null, bangla, true);
    expect(turned(inBangla, "own")).toBeNull();
    expect(turned(inBangla, "book")).toEqual({ way: "only", rests: true });
    const inEnglish = readingOf({ way: "both", rests: true }, bangla, true);
    expect(turned(inEnglish, "book")).toBeNull();
    expect(turned(inEnglish, "own")).toEqual({ way: "both", rests: false });
  });

  it("should stand both languages side by side in the book it was chosen for, and in the books that follow Aa", () => {
    const beside = { translation: true, translationView: "both", translationBeside: true } as const;
    expect(readingOf(null, beside, true)).toMatchObject({ way: "both", beside: true, choice: "both" });
    expect(usualChoice(beside)).toBe("side");
    // A book the reader chose Both for, also before there were two columns, keeps it under the English.
    expect(readingOf({ way: "both", rests: false }, beside, true).beside).toBe(false);
    expect(readingOf({ way: "both", rests: false, beside: true }, { translation: true, translationView: "both" }, true).beside).toBe(true);
    // Read alone, there is no English to stand beside.
    expect(readingOf({ way: "only", rests: false }, beside, true).beside).toBe(false);
    expect(asChosen("only", true)).toBe("only");
    // In a window too narrow for two columns the page is in Both, and Aa shows that and says why.
    expect(shownChoice("side", false)).toEqual({ value: "both", narrow: true });
    expect(shownChoice("side", true)).toEqual({ value: "side", narrow: false });
    expect(shownChoice("both", false)).toEqual({ value: "both", narrow: false });
    // The switch turns the page and keeps the layout to turn back to.
    expect(turned(readingOf(null, beside, true), "book")).toEqual({ way: "both", rests: true, beside: true });
  });

  it("should say in Reader preferences what the open book is read in, whatever the language", () => {
    expect(saysReadIn("book", "Bangla")).toBe("This book is read in English.");
    expect(saysReadIn("both", "French")).toBe("This book is read in English and French.");
    expect(saysReadIn("only", "Arabic")).toBe("This book is read in Arabic.");
  });

  it("should say under Read in what the other books are read in, when that is not what this one is", () => {
    expect(saysWhose("only", "only", "Bangla")).toBe("This is for this book. Books you have not chosen for follow it.");
    // Turned to English with the switch, while Aa says Bangla for the rest.
    expect(saysWhose("book", "only", "Bangla")).toBe("This is for this book. Books you have not chosen for are read in Bangla.");
    expect(saysWhose("only", "book", "Hindi")).toBe("This is for this book. Books you have not chosen for are read in English.");
    expect(saysWhose("both", "side", "Urdu")).toBe("This is for this book. Books you have not chosen for are read in English and Urdu side by side.");
  });
});

describe("the choice kept on this device", () => {
  beforeEach(() => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) });
  });

  it("should be each reader's own for each book, and nothing for a book nobody chose for", () => {
    keepBookTongue("ann", "walden", { way: "only", rests: true });
    keepBookTongue("bob", "walden", { way: "both", rests: false });
    expect(readBookTongue("ann", "walden")).toEqual({ way: "only", rests: true });
    expect(readBookTongue("bob", "walden")).toEqual({ way: "both", rests: false });
    expect(readBookTongue("ann", "problems")).toBeNull();
    // Both languages side by side is kept with the book too.
    keepBookTongue("ann", "problems", { way: "both", rests: false, beside: true });
    expect(readBookTongue("ann", "problems")).toEqual({ way: "both", rests: false, beside: true });
  });

  it("should count a saved value it does not know as no choice", () => {
    localStorage.setItem("deepread.readIn:ann:walden", JSON.stringify({ way: "sideways", rests: true }));
    localStorage.setItem("deepread.readIn:ann:problems", "not json");
    expect(readBookTongue("ann", "walden")).toBeNull();
    expect(readBookTongue("ann", "problems")).toBeNull();
  });
});

describe("what stands in the switch's place", () => {
  const blocks = { p1: "Le texte" };
  const retry = () => {};

  it.each([
    ["the switch for a chapter that is translated", { status: "ready", blocks }, null],
    ["that it is being translated while the first paragraphs are awaited", { status: "loading" }, "making"],
    ["that it is being translated while the rest is still to come", { status: "ready", blocks, translating: true }, "making"],
    ["that it is not translated when making it failed", { status: "failed", message: "No.", retry }, "none"],
    ["the switch over what was made before the rest failed", { status: "ready", blocks, stalled: { message: "No.", retry } }, null],
    ["the switch for a chapter with nothing to translate", { status: "off" }, null],
  ] as const)("should be %s", (_, state, note) => {
    expect(noteOf(readingOf(null, bangla, true), tongueOf(state))).toBe(note);
  });

  it("should be the switch while it is turned to English, and that translation is off when the admin turned it off", () => {
    expect(noteOf(readingOf({ way: "only", rests: true }, bangla, true), tongueOf({ status: "failed", message: "No.", retry }))).toBeNull();
    expect(noteOf(readingOf(null, bangla, false), null)).toBe("off");
  });
});
