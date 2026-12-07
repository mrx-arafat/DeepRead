import { describe, expect, it } from "vitest";
import { characterErrors, findRegressions, normalize, scoreDocument, summarize } from "./quality-metrics.mjs";

const page = (number, body, extra = {}) => ({ page: number, body, notContent: [], ...extra });
const block = (page, id, text, extra = {}) => ({ page, id, text, type: "paragraph", ...extra });
const book = (pageCount, blocks, extra = {}) => ({ pageCount, chapters: [{ blocks }], ...extra });

describe("character errors", () => {
  it("counts insertions, substitutions and deletions against reference code points", () => {
    expect(characterErrors("kitten", "sitting")).toEqual({ edits: 3, chars: 6 });
    expect(characterErrors("a🍐c", "a🍎c")).toEqual({ edits: 1, chars: 3 });
    expect(characterErrors("x", "")).toEqual({ edits: 1, chars: 1 });
    expect(characterErrors("", "xy")).toEqual({ edits: 2, chars: 0 });
    expect(characterErrors("", "")).toEqual({ edits: 0, chars: 0 });
  });

  it("uses NFC and collapses whitespace only for the normalized score", () => {
    const actual = "  Cafe\u0301\t\nau\u00a0lait ";
    expect(normalize(actual)).toBe("Café au lait");
    const result = scoreDocument([page(1, ["Café au lait"])], book(1, [block(1, "a", actual)]));
    expect(result.metrics.normalizedCer).toBe(0);
    expect(result.metrics.strictCer).toBeGreaterThan(0);
    expect(normalize("A!, B")).toBe("A!, B");
  });
});

describe("physical pages", () => {
  it("counts a continuation once, preserving the order of body phrases", () => {
    const truth = [page(1, ["The tide rose"]), page(2, ["during the night.", "A second boat came."])];
    const actual = book(2, [block(1, "a", "The tide rose during the night."), block(2, "b", "A second boat came.")]);
    const result = scoreDocument(truth, actual);
    expect(result.metrics).toMatchObject({ strictCer: 0, missing: 0 });
    const swapped = scoreDocument([page(1, ["North.", "South."])], book(1, [block(1, "a", "South. North.")]));
    expect(swapped.metrics.strictCer).toBeGreaterThan(0);
  });

  it("keeps a missing phrase on its own page and counts leaked folios as whole tokens", () => {
    const truth = [page(1, ["Measure 12 shells."], { notContent: ["2", "Log"] }), page(2, ["The boat landed."])];
    const result = scoreDocument(truth, book(2, [block(1, "a", "Measure 12 shells."), block(1, "b", "Log 2 2")]));
    expect(result.pages[0].leaks).toEqual(["2", "2", "Log"]);
    expect(result.pages[1].missingPhrases).toEqual(["The boat landed."]);
    expect(result.metrics).toMatchObject({ leaked: 3, missing: 1, labelAccuracy: null, linkRecall: null });
  });

  it("discounts a legitimate occurrence of a folio in the body", () => {
    const truth = [page(1, ["Box 1 of 12."], { notContent: ["1"] })];
    const result = scoreDocument(truth, book(1, [block(1, "a", "Box 1 of 12."), block(1, "b", "1")]));
    expect(result.metrics.leaked).toBe(1);
  });

  it("keeps repeated opening words on both pages and counts missing copies of a phrase", () => {
    const truth = [page(1, ["From the deck. Ring the bell."]), page(2, ["Ring the bell.", "Ring the bell."])];
    const result = scoreDocument(truth, book(2, [block(1, "a", truth[0].body[0]), block(2, "b", "Ring the bell.")]));
    expect(result.pages[0].strict.edits).toBe(0);
    expect(result.pages[1].missingPhrases).toEqual(["Ring the bell."]);
  });

  it("scores a marker in a cross-page paragraph against its physical page and target role", () => {
    const truth = [page(1, ["The boat"]), page(2, ["docked here1 today."], { footnotes: [{ marker: "1", text: "High water." }] })];
    const source = block(1, "a", "The boat docked here1 today.");
    const start = source.text.indexOf("1");
    source.noteRefs = [{ start, end: start + 1, target: "b" }, { start, end: start + 1, target: "c" }];
    const actual = book(2, [source, block(2, "b", "High water."), block(2, "c", "1 High water.", { format: "footnote" })]);
    const result = scoreDocument(truth, actual);
    expect(result.pages[1].links).toEqual({ expected: 1, predicted: 2, correct: 1 });
    source.noteRefs.pop();
    expect(scoreDocument(truth, actual).metrics.linkPrecision).toBe(0);
  });

  it("checks UTF-16 marker offsets, target text, physical page and duplicate links", () => {
    const truth = [
      page(1, ["🍐 Pear1 ripened."], { footnotes: [{ marker: "1", text: "Picked in May." }], label: "i" }),
      page(2, ["Quince1 fell."], { footnotes: [{ marker: "1", text: "Picked in June." }], label: "1" }),
    ];
    const correct = { start: 7, end: 8, target: "b" };
    const actual = book(2, [
      block(1, "a", "🍐 Pear1 ripened.", { noteRefs: [correct, correct, { ...correct, start: 6 }, { ...correct, target: "d" }] }),
      block(1, "b", "1 Picked in May.", { format: "footnote" }),
      block(2, "c", "Quince1 fell.", { noteRefs: [{ start: 6, end: 7, target: "missing" }] }),
      block(2, "d", "1 Picked in June.", { format: "footnote" }),
    ], { pageLabels: { 1: "i" } });
    const result = scoreDocument(truth, actual);
    expect(result.metrics).toMatchObject({ labelAccuracy: 0.5, linkPrecision: 1 / 5, linkRecall: 0.5, strictCer: 0 });
  });

  it("weights CER by reference characters, includes insertions on blank pages, and times by page", () => {
    const first = scoreDocument([page(1, ["abc"])], book(1, [block(1, "a", "ab")]));
    const second = scoreDocument([page(1, ["wxyz"]), page(2, [])], book(2, [block(1, "a", "wxyz"), block(2, "b", "x")]));
    expect(summarize([...first.pages, ...second.pages], 6)).toMatchObject({ strictCer: 2 / 7, secondsPerPage: 2 });
  });
});

describe("comparison with the previous run", () => {
  const before = { strictCer: 0.2, normalizedCer: 0.1, leaked: 0, missing: 2, labelAccuracy: 1, linkPrecision: 1, linkRecall: 1, secondsPerPage: 0.5 };
  it("flags each worse quality metric, including loss of previously measurable features", () => {
    const after = { ...before, strictCer: 0.21, normalizedCer: 0.11, leaked: 1, missing: 3, labelAccuracy: null, linkPrecision: 0.5, linkRecall: 0.5 };
    expect(findRegressions(before, after)).toEqual(["strictCer", "normalizedCer", "leaked", "missing", "labelAccuracy", "linkPrecision", "linkRecall"]);
  });

  it("ignores timing noise, ties, improvements and newly measurable features", () => {
    expect(findRegressions({ ...before, labelAccuracy: null }, { ...before, missing: 0, secondsPerPage: 20 })).toEqual([]);
  });
});
