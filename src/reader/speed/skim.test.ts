import { describe, expect, it } from "vitest";
import type { Block } from "../../../shared/types.ts";
import { softenedSpans } from "./skim.ts";

const paragraph = (id: string, text: string, more: Partial<Block> = {}): Block => ({ id, type: "paragraph", page: 1, text, ...more });

/** The words Skim softens in each block, by block id. */
function softened(blocks: Block[]): Record<string, string> {
  return Object.fromEntries(
    softenedSpans(blocks).map(({ blockId, span }) => [blockId, blocks.find((block) => block.id === blockId)!.text.slice(span.start, span.end)]),
  );
}

describe("softenedSpans", () => {
  it("should soften all but the first sentence of a paragraph, and nothing in a paragraph of one sentence", () => {
    const blocks = [
      paragraph("long", "The table seems brown to me. To you it may look grey. Both of us are right."),
      paragraph("one", "A single sentence stands as it is."),
    ];
    expect(softened(blocks)).toEqual({ long: "To you it may look grey. Both of us are right." });
  });

  it("should keep the second sentence too when the first has under five words", () => {
    const blocks = [
      paragraph("why", "Why? Because the senses tell us only how things appear. The table itself is hidden."),
      paragraph("four", "It is not so. The table is there. We only infer it."),
      paragraph("five", "It is not so now. The table is there. We only infer it."),
      paragraph("two", "Not so. The table is there."),
    ];
    expect(softened(blocks)).toEqual({
      why: "The table itself is hidden.",
      four: "We only infer it.",
      five: "The table is there. We only infer it.",
    });
  });

  it("should leave whole everything that is not a plain paragraph", () => {
    const text = "First point here and now. Second point. Third point.";
    const blocks: Block[] = [
      { id: "heading", type: "heading", level: 2, page: 1, text },
      { id: "code", type: "code", page: 1, text },
      { id: "table", type: "table", page: 1, text },
      paragraph("item", text, { format: "list-item" }),
      paragraph("caption", text, { format: "caption" }),
      paragraph("figure", text, { format: "figure-text" }),
      paragraph("footnote", text, { format: "footnote" }),
    ];
    expect(softenedSpans(blocks)).toEqual([]);
  });

  it("should count a footnote mark with the sentence it follows, and leave one after the last sentence in its own colour", () => {
    const text = "Hume doubted this claim strongly.1 Kant answered him. Russell sums both up.23";
    const blocks = [
      paragraph("noted", text, {
        noteRefs: [
          { start: text.indexOf("1"), end: text.indexOf("1") + 1, target: "n1" },
          { start: text.indexOf("23"), end: text.length, target: "n23" },
        ],
      }),
    ];
    expect(softened(blocks)).toEqual({ noted: "Kant answered him. Russell sums both up." });
  });
});
