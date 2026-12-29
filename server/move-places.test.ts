import { describe, expect, it } from "vitest";
import type { Block, ParsedBook } from "../shared/types.ts";
import { placeMover } from "./move-places.ts";

const book = (chapters: Record<string, string[]>): ParsedBook => ({
  title: "Walks", author: null, pageCount: 1, warnings: [],
  chapters: Object.entries(chapters).map(([id, texts]) => ({
    id, title: `Part ${id}`, startPage: 1, endPage: 1,
    blocks: texts.map((text, i): Block => ({ id: `${id}-b${i + 1}`, type: "paragraph", page: 1, text })),
  })),
});

// As a scan was read before: a paragraph at every printed line, and words cut at its end.
const before = book({
  c1: ["The river was quiet that", "evening, and it seemed as power", "ful to the walkers as the", "hills. They went home by the long road."],
  c2: ["The road was long. The exam", "ples of the road were many."],
});
const after = book({
  c1: ["The river was quiet that evening, and it seemed as powerful to the walkers as the hills. They went home by the long road."],
  c2: ["The road was long. The examples of the road were many."],
});
const textAt = ({ chapterId, blockId, offset }: { chapterId: string; blockId: string; offset?: number }, length: number): string =>
  after.chapters.find(({ id }) => id === chapterId)!.blocks.find(({ id }) => id === blockId)!.text.slice(offset, (offset ?? 0) + length);

describe("placeMover", () => {
  const mover = placeMover(before, after);

  it("finds a reading place again at the same words", () => {
    const place = mover.place({ chapterId: "c1", blockId: "c1-b3", offset: 7 });
    expect(place).toMatchObject({ chapterId: "c1", blockId: "c1-b1" });
    expect(textAt(place, 11)).toBe("the walkers");
  });

  it("moves a quote with its words as the new text has them, also over several of the old lines", () => {
    const quote = "as power\nful to the walkers as the\nhills.";
    const moved = mover.passage({ chapterId: "c1", blockId: "c1-b2", offset: 23, quote });
    expect(moved).toMatchObject({ chapterId: "c1", blockId: "c1-b1", quote: "as powerful to the walkers as the hills." });
    expect(textAt(moved, moved.quote.length)).toBe(moved.quote);
  });

  it("tells the same words in two places apart", () => {
    const moved = mover.passage({ chapterId: "c2", blockId: "c2-b2", offset: 12, quote: "road" });
    expect(moved.chapterId).toBe("c2");
    expect(after.chapters[1]!.blocks[0]!.text.slice(moved.offset! - 4)).toBe("the road were many.");
  });

  it("keeps a quote whose words are gone, near where it was, and leaves a chapter's title alone", () => {
    const lost = placeMover(book({ c1: ["One two three.", "Zebras graze here.", "Four five six."] }), book({ c1: ["One two three. Four five six."] }));
    const moved = lost.passage({ chapterId: "c1", blockId: "c1-b2", offset: 0, quote: "Zebras graze" });
    expect(moved).toMatchObject({ chapterId: "c1", blockId: "c1-b1", quote: "Zebras graze" });
    expect(mover.place({ chapterId: "c2", blockId: "chapter-title-c2", offset: 3 })).toEqual({ chapterId: "c2", blockId: "chapter-title-c2", offset: 3 });
  });
});
