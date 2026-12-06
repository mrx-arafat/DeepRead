import { describe, expect, it } from "vitest";
import { applyHiddenWordHints, englishWordRepairsEnabled, splitGluedWords } from "./wordRepair.ts";

describe("English word spacing", () => {
  it("uses strong two and three word splits and preserves case and punctuation", () => {
    expect(splitGluedWords('“thebook,” ofthe, inthebook! hisLife.', new Map()))
      .toBe('“the book,” of the, in the book! his Life.');
  });

  it("keeps known words, doubtful splits, names, identifiers and other scripts", () => {
    const safe = ["often within alone another", "Thebook THEBOOK Bookman", "asif",
      "thebook2 _thebook https://thebook.org pre-thebook", "বাংলা thebook", "inthebo\u00adok"];
    for (const line of safe) expect(splitGluedWords(line, new Map())).toBe(line);
    expect(splitGluedWords("listento", new Map([["listento", 6]]))).toBe("listento");
    // Both "paper backer" and "paperback er" would use equally frequent book words.
    const ambiguous = new Map(["paper", "backer", "paperback", "er"].map((w) => [w, 25]));
    expect(splitGluedWords("paperbacker", ambiguous)).toBe("paperbacker");
  });

  it("learns frequent parts from this book and declines a lone rare part", () => {
    expect(splitGluedWords("theastrolabe", new Map([["astrolabe", 32]]))).toBe("the astrolabe");
    expect(splitGluedWords("theastrolabe", new Map([["astrolabe", 1]]))).toBe("theastrolabe");
  });

  it("protects ordinary compounds and inflections even on their first appearance in OCR", () => {
    const text = "undertake assigns weather doubtless forgetting timeless upset outcome";
    expect(splitGluedWords(text, new Map([["signs", 25], ["doubt", 21]]))).toBe(text);
  });

  it("repairs recurring OCR errors when one split still clearly wins", () => {
    expect(splitGluedWords("thebook ofthe thebook", new Map([["thebook", 3], ["ofthe", 2]])))
      .toBe("the book of the the book");
  });

  it("prefers the split with stronger evidence and keeps close alternatives unchanged", () => {
    const counts = new Map([["paper", 100], ["backer", 64], ["paperback", 20], ["er", 20]]);
    expect(splitGluedWords("paperbacker", counts)).toBe("paper backer");
    counts.set("backer", 25);
    expect(splitGluedWords("paperbacker", counts)).toBe("paperbacker");
  });

  it("honors an English PDF language and opts out for mixed or non-English settings", () => {
    const prose = [{ s: "The next page continues this chapter." }];
    expect(englishWordRepairsEnabled("eng", "en-GB", [])).toBe(true);
    expect(englishWordRepairsEnabled("eng", null, prose)).toBe(true);
    expect(englishWordRepairsEnabled("deu", "en", prose)).toBe(false);
    expect(englishWordRepairsEnabled("eng+deu", null, prose)).toBe(false);
    expect(englishWordRepairsEnabled("eng", "fr-FR", prose)).toBe(false);
  });
});

describe("hidden word hints", () => {
  const item = (s: string, x: number, y = 100, w = 24) => ({ s, x, y, w, size: 12 });

  it("requires a known, close reading with one matching box and keeps OCR geometry", () => {
    const ocr = [item("b0ok,", 10), item("read", 50), item("xxyy", 90), item("w0rd", 130),
      item("h0me", 170), item("mo0n", 210), item("gl0w", 250)];
    const hints = [item("book", 10), item("road", 50), item("book", 90), item("word", 130, 118),
      item("home", 186), item("moan", 210), item("moon", 210), item("glow", 250)];
    const lex = new Map([["moon", 8], ["moan", 8], ["glow", 8]]);
    const fixed = applyHiddenWordHints(ocr, hints, lex);
    expect(fixed.map((it) => it.s)).toEqual(["book,", "read", "xxyy", "w0rd", "h0me", "mo0n", "glow"]);
    expect(fixed[0]).toEqual({ ...ocr[0], s: "book," });
    expect(ocr[0]?.s).toBe("b0ok,");
  });

  it("preserves a real OCR word and rejects a hint whose box only touches it vertically", () => {
    const ocr = [item("honk", 10), item("b0ok", 50)];
    const hints = [item("hank", 10), { ...item("book", 50, 94), size: 6 }];
    expect(applyHiddenWordHints(ocr, hints, new Map([["hank", 8]]))).toEqual(ocr);
  });

  it("recognizes repeated lookalike glyphs without changing printed numbers", () => {
    const ocr = [item("b00k", 10), item("100", 50)];
    const hints = [item("book", 10), item("loo", 50)];
    expect(applyHiddenWordHints(ocr, hints, new Map()).map((word) => word.s)).toEqual(["book", "100"]);
  });
});
