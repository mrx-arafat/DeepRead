import { expect, it } from "vitest";
import type { Block } from "../../../shared/types.ts";
import type { RangeCache } from "../markRanges.ts";
import type { Span } from "../textRanges.ts";
import { softRanges } from "./useSkim.ts";

const paragraph = (id: string): Block => ({ id, type: "paragraph", page: 1, text: "The table seems brown to me. To you it may look grey." });

it("should make ranges only for the paragraphs on the page that the reader has not opened", () => {
  const blocks = new Map(["near", "opened", "far"].map((id) => [id, paragraph(id)]));
  blocks.set("title", { id: "title", type: "heading", page: 1, text: "Appearance and reality. A first look." });
  // A range stands for its place here: the test has no page to make one on.
  const asked: { blockId: string; span: Span }[] = [];
  const cache: RangeCache = {
    rangeIn: (blockId, span) => {
      asked.push({ blockId, span });
      return {} as Range;
    },
    sweep: () => {},
  };
  // "far" is in the chapter but not mounted; "other" is on the page but in no chapter the reader has loaded.
  const ranges = softRanges(["near", "opened", "title", "other"], blocks, new Set(["opened"]), cache);
  expect(asked).toEqual([{ blockId: "near", span: { start: 29, end: 53 } }]);
  expect(ranges).toHaveLength(1);
});
