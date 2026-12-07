import { describe, expect, it } from "vitest";
import type { Block } from "../../shared/types.ts";
import type { ReviewOp } from "./types.ts";
import { applyReviewOps } from "./validate.ts";

const paragraph = (text: string, extra: Partial<Block> = {}): Block => ({ id: "b1", type: "paragraph", text, page: 1, ...extra });
const image = (): Block => ({ id: "figure", type: "image", text: "", page: 1, image: { src: `figures/${"a".repeat(64)}.png`, width: 100, height: 80, alt: "Old alt" } });
const one = (blocks: Block[], op: ReviewOp, opts?: { lowConfidenceIds?: Set<string> }) => {
  const outcome = applyReviewOps(blocks, [op], opts);
  expect(outcome.results).toHaveLength(1);
  return { block: outcome.blocks[0]!, result: outcome.results[0]!, blocks: outcome.blocks };
};

describe("applyReviewOps operation routing", () => {
  it("returns a new array without mutating input blocks or operations", () => {
    const original = [paragraph("Original text", { runs: [{ start: 0, end: 8, bold: true }] })];
    const before = structuredClone(original);
    const op: ReviewOp = { op: "fix_text", block: "b1", text: "Original words" };
    const outcome = applyReviewOps(original, [op]);
    expect(outcome.blocks).not.toBe(original);
    expect(original).toEqual(before);
    expect(original[0]?.runs).toEqual(before[0]?.runs);
    expect(op).toEqual({ op: "fix_text", block: "b1", text: "Original words" });
    expect(outcome.results[0]).toEqual({ op, status: "applied" });
  });

  it("applies later operations to the result of earlier ones", () => {
    const outcome = applyReviewOps([paragraph("A simple heading")], [
      { op: "fix_text", block: "b1", text: "A simpler heading" },
      { op: "set_heading", block: "b1", level: 2 },
      { op: "set_role", block: "b1", role: "header" },
    ]);
    expect(outcome.blocks[0]).toMatchObject({ type: "heading", level: 2, text: "A simpler heading", hidden: true });
    expect(outcome.results.map(({ status }) => status)).toEqual(["applied", "applied", "applied"]);
  });

  it("rejects an unknown block id and keeps every block unchanged", () => {
    const original = [paragraph("Do not change")];
    const { block, result } = one(original, { op: "fix_text", block: "missing", text: "Do change" });
    expect(result).toMatchObject({ status: "rejected", reason: expect.stringMatching(/unknown block/i) });
    expect(block).toEqual(original[0]);
  });

  it.each(["image", "table", "code"] as const)("rejects text and structure operations on %s blocks", (type) => {
    const visual: Block = type === "image" ? image() : { id: type, type, text: type === "table" ? "A\tB" : "const x = 1;", page: 1, ...(type === "table" ? { rows: [["A", "B"]] } : {}) };
    const ops: ReviewOp[] = [
      { op: "fix_text", block: type === "image" ? "figure" : type, text: "Changed" },
      { op: "edit", block: type === "image" ? "figure" : type, find: "A", replace: "B" },
      { op: "set_role", block: type === "image" ? "figure" : type, role: "decoration" },
      { op: "set_heading", block: type === "image" ? "figure" : type, level: 1 },
    ];
    const outcome = applyReviewOps([visual], ops);
    expect(outcome.blocks).toEqual([visual]);
    expect(outcome.results.every(({ status }) => status === "rejected")).toBe(true);
  });
});

describe("edit", () => {
  it("replaces a find string that occurs exactly once", () => {
    const { block, result } = one([paragraph("The old word remains.")], { op: "edit", block: "b1", find: "old", replace: "new" });
    expect(result.status).toBe("applied");
    expect(block.text).toBe("The new word remains.");
  });

  it("rejects missing, repeated and empty find strings", () => {
    expect(one([paragraph("aaa")], { op: "edit", block: "b1", find: "aa", replace: "a" }).result.status).toBe("rejected");
    expect(one([paragraph("same")], { op: "edit", block: "b1", find: "missing", replace: "other" }).result.status).toBe("rejected");
    const repeated = one([paragraph("same same")], { op: "edit", block: "b1", find: "same", replace: "other" });
    expect(repeated.result).toMatchObject({ status: "rejected", reason: expect.stringMatching(/exactly once/i) });
    expect(repeated.block.text).toBe("same same");
    const empty = one([paragraph("same")], { op: "edit", block: "b1", find: "", replace: "other" });
    expect(empty.result.status).toBe("rejected");
  });

  it("rejects an edit whose whole result fails the fix text guards", () => {
    const { block, result } = one([paragraph("abc")], { op: "edit", block: "b1", find: "abc", replace: "entirely unrelated" });
    expect(result.status).toBe("rejected");
    expect(block.text).toBe("abc");
  });

  it("skips an edit that changes nothing", () => {
    expect(one([paragraph("same")], { op: "edit", block: "b1", find: "same", replace: "same" }).result.status).toBe("skipped");
  });
});

describe("fix text guards", () => {
  it("uses normalized Levenshtein similarity for case and whitespace changes", () => {
    const { block, result } = one([paragraph("The quick brown fox")], { op: "fix_text", block: "b1", text: "the  quick\nbrown fox" });
    expect(result.status).toBe("applied");
    expect(block.text).toBe("the  quick\nbrown fox");
  });

  it("accepts similarity exactly 0.6 and rejects lower similarity", () => {
    expect(one([paragraph("abcde")], { op: "fix_text", block: "b1", text: "abcXY" }).result.status).toBe("applied");
    expect(one([paragraph("abcde")], { op: "fix_text", block: "b1", text: "abcXYZ" }).result.status).toBe("rejected");
  });

  it("enforces both length ratio limits even when normalized text is identical", () => {
    const old = `word${" ".repeat(100)}`;
    expect(one([paragraph(old)], { op: "fix_text", block: "b1", text: "word" }).result.status).toBe("rejected");
    expect(one([paragraph("word")], { op: "fix_text", block: "b1", text: old }).result.status).toBe("rejected");
  });

  it("rejects empty replacements and replacements of empty text", () => {
    expect(one([paragraph("Text")], { op: "fix_text", block: "b1", text: "" }).result.status).toBe("rejected");
    expect(one([paragraph("")], { op: "fix_text", block: "b1", text: "Invented" }).result.status).toBe("rejected");
  });

  it("skips identical text", () => {
    expect(one([paragraph("Same text")], { op: "fix_text", block: "b1", text: "Same text" }).result.status).toBe("skipped");
  });
});

describe("low confidence text guards", () => {
  it("relaxes similarity to 0.35 only for the supplied block ids", () => {
    const old = "!".repeat(20);
    const replacement = `${"!".repeat(7)}${"?".repeat(13)}`;
    const op: ReviewOp = { op: "fix_text", block: "b1", text: replacement };
    expect(one([paragraph(old)], op).result.status).toBe("rejected");
    expect(one([paragraph(old)], op, { lowConfidenceIds: new Set(["b1"]) }).result.status).toBe("applied");
    expect(one([paragraph(old)], { op: "fix_text", block: "b1", text: `${"!".repeat(6)}${"?".repeat(14)}` }, { lowConfidenceIds: new Set(["b1"]) }).result.status).toBe("rejected");
  });

  it("uses the relaxed length limits for low confidence blocks", () => {
    const old = "aa bb cc dd";
    const replacement = `${old}${" ".repeat(16)}`;
    const op: ReviewOp = { op: "fix_text", block: "b1", text: replacement };
    expect(one([paragraph(old)], op).result.status).toBe("rejected");
    expect(one([paragraph(old)], op, { lowConfidenceIds: new Set(["b1"]) }).result.status).toBe("applied");
  });

  it.each([
    [false, 49, "rejected"], [false, 50, "applied"], [false, 200, "applied"], [false, 201, "rejected"],
    [true, 32, "rejected"], [true, 33, "applied"], [true, 300, "applied"], [true, 301, "rejected"],
  ] as const)("enforces exact length limits (low confidence %s, length %i)", (lowConfidence, length, status) => {
    const source = paragraph("word".padEnd(100));
    const op: ReviewOp = { op: "fix_text", block: source.id, text: "word".padEnd(length) };
    expect(one([source], op, { lowConfidenceIds: new Set(lowConfidence ? [source.id] : []) }).result.status).toBe(status);
  });

  it("allows at most 25 percent new words in low confidence replacements", () => {
    const allowed = one([paragraph("known words stay here")], { op: "fix_text", block: "b1", text: "known words stay madeup" }, { lowConfidenceIds: new Set(["b1"]) });
    expect(allowed.result.status).toBe("applied");
    const invented = one([paragraph("known words stay here")], { op: "fix_text", block: "b1", text: "known words stay entirely madeup" }, { lowConfidenceIds: new Set(["b1"]) });
    expect(invented.result).toMatchObject({ status: "rejected", reason: expect.stringMatching(/new words/i) });
    expect(invented.block.text).toBe("known words stay here");
  });

  it("counts repeated invented words and compares words case insensitively", () => {
    const repeated = one([paragraph("one two three four")], { op: "fix_text", block: "b1", text: "one TWO invented invented" }, { lowConfidenceIds: new Set(["b1"]) });
    expect(repeated.result.status).toBe("rejected");
  });

  it("counts whole words with combining marks in the source language", () => {
    const source = paragraph("কি দিন রাত আজ");
    const op: ReviewOp = { op: "fix_text", block: source.id, text: "কে দীন রাত আজ" };
    expect(one([source], op, { lowConfidenceIds: new Set([source.id]) }).result.status).toBe("rejected");
  });

  it("checks successive edits against the original words too", () => {
    const source = paragraph("one two three four");
    const ops: ReviewOp[] = [
      { op: "edit", block: source.id, find: "one", replace: "once" },
      { op: "edit", block: source.id, find: "four", replace: "hour" },
    ];
    const { blocks, results } = applyReviewOps([source], ops, { lowConfidenceIds: new Set([source.id]) });
    expect(results.map((result) => result.status)).toEqual(["applied", "rejected"]);
    expect(blocks[0]!.text).toBe("once two three four");
  });
});

describe("runs and footnote reference offsets", () => {
  it("moves annotations after an insertion using UTF-16 offsets", () => {
    const old = "😀 abc 12";
    const block = paragraph(old, {
      runs: [{ start: 0, end: 2, bold: true }, { start: 3, end: 6, italic: true }],
      noteRefs: [{ start: 7, end: 9, target: "note-1" }],
    });
    const { block: changed, result } = one([block], { op: "edit", block: "b1", find: "abc", replace: "Xabc" });
    expect(result.status).toBe("applied");
    expect(changed.text).toBe("😀 Xabc 12");
    expect(changed.runs).toEqual([{ start: 0, end: 2, bold: true }, { start: 3, end: 7, italic: true }]);
    expect(changed.noteRefs).toEqual([{ start: 8, end: 10, target: "note-1" }]);
    expect(changed.text.slice(changed.noteRefs?.[0]?.start, changed.noteRefs?.[0]?.end)).toBe("12");
  });

  it("expands a style run around inserted text and drops a deleted run", () => {
    const expanded = one([paragraph("abcd", { runs: [{ start: 0, end: 4, bold: true }] })], { op: "edit", block: "b1", find: "bc", replace: "bXYc" });
    expect(expanded.block.runs).toEqual([{ start: 0, end: 6, bold: true }]);
    const removed = one([paragraph("abcd", { runs: [{ start: 1, end: 2, bold: true }] })], { op: "edit", block: "b1", find: "b", replace: "" });
    expect(removed.result.status).toBe("applied");
    expect(removed.block.runs).toEqual([]);
  });

  it("remaps several annotations after deletion before them", () => {
    const old = "Alpha beta 12 gamma";
    const { block } = one([paragraph(old, {
      runs: [{ start: 0, end: 5, bold: true }, { start: 14, end: 19, italic: true }],
      noteRefs: [{ start: 11, end: 13, target: "note-1" }],
    })], { op: "edit", block: "b1", find: "Alpha ", replace: "" });
    expect(block.text).toBe("beta 12 gamma");
    expect(block.noteRefs).toEqual([{ start: 5, end: 7, target: "note-1" }]);
    expect(block.runs).toEqual([{ start: 8, end: 13, italic: true }]);
  });

  it("maps annotations through several separated changes in one replacement", () => {
    const old = "Alpha beta 12 gamma delta";
    const { block, result } = one([paragraph(old, {
      runs: [{ start: 14, end: 19, italic: true }],
      noteRefs: [{ start: 11, end: 13, target: "note-1" }],
    })], { op: "fix_text", block: "b1", text: "Alpha betA! 12 gammO delta" });
    expect(result.status).toBe("applied");
    expect(block.noteRefs).toEqual([{ start: 12, end: 14, target: "note-1" }]);
    expect(block.runs).toEqual([{ start: 15, end: 20, italic: true }]);
  });

  it("rejects an edit that loses a footnote marker instead of retargeting it", () => {
    const original = paragraph("Word 12 end", { noteRefs: [{ start: 5, end: 7, target: "note-1" }] });
    const { block, result } = one([original], { op: "edit", block: "b1", find: "12", replace: "" });
    expect(result).toMatchObject({ status: "rejected", reason: expect.stringMatching(/marker/i) });
    expect(block).toEqual(original);
  });

  it("rejects deletion of a duplicated marker instead of retargeting its reference", () => {
    const original = paragraph("Word 12 12 end", { noteRefs: [{ start: 8, end: 10, target: "second" }] });
    const { block, result } = one([original], { op: "edit", block: "b1", find: " 12 end", replace: " end" });
    expect(result.status).toBe("rejected");
    expect(block).toEqual(original);
  });

  it("allows edits that remove identical text outside the referenced marker", () => {
    const year = paragraph("Word 1 end 2021", { noteRefs: [{ start: 5, end: 6, target: "note" }] });
    const changedYear = one([year], { op: "edit", block: "b1", find: "2021", replace: "2020" });
    expect(changedYear.result.status).toBe("applied");
    expect(changedYear.block.noteRefs).toEqual([{ start: 5, end: 6, target: "note" }]);
    const duplicates = paragraph("Word 12 12 end", { noteRefs: [{ start: 5, end: 7, target: "first" }] });
    const changedDuplicate = one([duplicates], { op: "edit", block: "b1", find: " 12 end", replace: " end" });
    expect(changedDuplicate.result.status).toBe("applied");
    expect(changedDuplicate.block.noteRefs).toEqual([{ start: 5, end: 7, target: "first" }]);
  });

  it("keeps inserted text out of a style run that starts at the same boundary", () => {
    const original = paragraph("😀ab", { runs: [{ start: 0, end: 2, bold: true }, { start: 2, end: 4, italic: true }] });
    const { block, result } = one([original], { op: "edit", block: "b1", find: "a", replace: "Xa" });
    expect(result.status).toBe("applied");
    expect(block.text).toBe("😀Xab");
    expect(block.runs).toEqual([{ start: 0, end: 3, bold: true }, { start: 3, end: 5, italic: true }]);
  });

  it("rejects a replacement that changes marker text", () => {
    const original = paragraph("Word 12 end", { noteRefs: [{ start: 5, end: 7, target: "note-1" }] });
    const { block, result } = one([original], { op: "fix_text", block: "b1", text: "Word 1X2 end" });
    expect(result.status).toBe("rejected");
    expect(block).toEqual(original);
  });

  it("allows a unique find that starts inside a marker and corrects the following word", () => {
    const source = paragraph("Word 12 enc", { noteRefs: [{ start: 5, end: 7, target: "note" }] });
    const { block, result } = one([source], { op: "edit", block: source.id, find: "2 enc", replace: "2 end" });
    expect(result.status).toBe("applied");
    expect(block.noteRefs).toEqual(source.noteRefs);
  });

  it.each([5, 8])("rejects a whole-block fix if either repeated marker could be the one lost (%i)", (start) => {
    const source = paragraph("Word 12 12 end", { noteRefs: [{ start, end: start + 2, target: "note" }] });
    const { block, result } = one([source], { op: "fix_text", block: source.id, text: "Word 12 end" });
    expect(result.status).toBe("rejected");
    expect(block).toEqual(source);
  });
});

describe("roles and headings", () => {
  it("hides non-content roles without adding a separate role field", () => {
    const { block, result } = one([paragraph("Running head")], { op: "set_role", block: "b1", role: "page_number" });
    expect(result.status).toBe("applied");
    expect(block.hidden).toBe(true);
    expect("role" in block).toBe(false);
  });

  it("restores content by removing the hidden field", () => {
    const { block } = one([paragraph("Body", { hidden: true })], { op: "set_role", block: "b1", role: "content" });
    expect("hidden" in block).toBe(false);
  });

  it("skips a role that would not change visibility", () => {
    expect(one([paragraph("Body")], { op: "set_role", block: "b1", role: "content" }).result.status).toBe("skipped");
    expect(one([paragraph("Head", { hidden: true })], { op: "set_role", block: "b1", role: "header" }).result.status).toBe("skipped");
  });

  it("converts paragraphs and headings in both directions", () => {
    const made = one([paragraph("Title")], { op: "set_heading", block: "b1", level: 2 });
    expect(made.block).toMatchObject({ type: "heading", level: 2 });
    const changed = one([{ ...made.block }], { op: "set_heading", block: "b1", level: 3 });
    expect(changed.block).toMatchObject({ type: "heading", level: 3 });
    const restored = one([{ ...made.block }], { op: "set_heading", block: "b1", level: null });
    expect(restored.block.type).toBe("paragraph");
    expect("level" in restored.block).toBe(false);
  });

  it("skips unchanged heading state", () => {
    expect(one([paragraph("Text")], { op: "set_heading", block: "b1", level: null }).result.status).toBe("skipped");
    expect(one([paragraph("Title", { type: "heading", level: 1 })], { op: "set_heading", block: "b1", level: 1 }).result.status).toBe("skipped");
  });
});

describe("alt text and flags", () => {
  it("sets trimmed alt text on images", () => {
    const { block, result } = one([image()], { op: "alt_text", block: "figure", text: "  A useful description.  " });
    expect(result.status).toBe("applied");
    expect(block.image?.alt).toBe("A useful description.");
  });

  it("enforces alt text length and image targets", () => {
    expect(one([image()], { op: "alt_text", block: "figure", text: "   " }).result.status).toBe("rejected");
    expect(one([image()], { op: "alt_text", block: "figure", text: "x".repeat(401) }).result.status).toBe("rejected");
    expect(one([image()], { op: "alt_text", block: "figure", text: "x".repeat(400) }).result.status).toBe("applied");
    expect(one([image()], { op: "alt_text", block: "figure", text: "𠮷".repeat(400) }).result.status).toBe("applied");
    expect(one([paragraph("Text")], { op: "alt_text", block: "b1", text: "Not an image" }).result.status).toBe("rejected");
    expect(one([{ ...image(), image: undefined }], { op: "alt_text", block: "figure", text: "Missing metadata" }).result.status).toBe("rejected");
  });

  it("skips identical alt text", () => {
    expect(one([image()], { op: "alt_text", block: "figure", text: "Old alt" }).result.status).toBe("skipped");
  });

  it("records flags only in operation results, including on visual blocks", () => {
    const original = image();
    const input = [original];
    const { block, result, blocks } = one(input, { op: "flag", block: "figure", reason: "Check this figure" });
    expect(result).toEqual({ op: { op: "flag", block: "figure", reason: "Check this figure" }, status: "applied" });
    expect(block).toEqual(original);
    expect(blocks).not.toBe(input);
  });
});
