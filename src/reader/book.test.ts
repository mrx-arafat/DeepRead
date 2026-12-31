import { describe, expect, it } from "vitest";
import type { Block, Chapter, ChapterSummary } from "../../shared/types.ts";
import {
  textFraction,
  readableBlocks,
  repeatedChapterTitle,
  bookPercent,
  chapterMinutesLeft,
  chapterName,
  chapterPosition,
  headingTags,
  indexAtLine,
  nextInFlow,
  openingChapter,
  previousInFlow,
} from "./book.ts";
import { sentenceIndex, sentencesOf } from "./textRanges.ts";

const section = (id: string, wordCount: number, kind?: ChapterSummary["kind"]): ChapterSummary => ({
  id,
  title: id,
  kind,
  startPage: 1,
  endPage: 1,
  wordCount,
});

describe("chapterName", () => {
  const named = (id: string, title: string, wordCount: number, kind?: ChapterSummary["kind"]) => ({ ...section(id, wordCount, kind), title });
  const book = {
    title: "The Adventures of Sherlock Holmes",
    chapters: [
      named("c1", "The Adventures of Sherlock Holmes", 9),
      named("c2", "1", 3000),
      named("c3", "I. A Scandal in Bohemia", 5),
      named("c4", "I.", 3434),
      named("c5", "II.", 4005),
      named("c6", "II. The Red-Headed League", 9109),
      named("c7", "III.", 500),
    ],
  };

  it("gives a chapter that is only a number the name of the heading it stands under", () => {
    expect(chapterName(book, "c5")).toBe("I. A Scandal in Bohemia · II.");
  });

  it("keeps a title of its own, and a number under a title page or after a whole chapter", () => {
    expect(["c6", "c2", "c7", "none"].map((id) => chapterName(book, id))).toEqual(["II. The Red-Headed League", "1", "III.", undefined]);
  });
});

describe("indexAtLine", () => {
  // Three chapters stacked down the page: their bottom edges, in px from the top of the window.
  const bottoms = [400, 900, 1500];
  const at = (line: number) => indexAtLine(bottoms.length, (index) => bottoms[index] ?? 0, line);

  it("should give the first chapter when the eye line is above all of them", () => {
    // The way back to earlier chapters sits above the first one on the page.
    expect(at(-200)).toBe(0);
  });

  it("should give the chapter the eye line falls in", () => {
    expect(at(400)).toBe(1);
    expect(at(1499)).toBe(2);
  });

  it("should give the count when every item ends above the eye line", () => {
    expect(at(1600)).toBe(3);
  });
});

describe("bookPercent", () => {
  // Parsed before sections had kinds: every chapter counts.
  const chapters = [section("c1", 100), section("c2", 300), section("c3", 600)];

  it("should count earlier chapters plus the passed part of the current one when the reader is mid-book", () => {
    // 100 words of chapter one + half of chapter two's 300, out of 1000.
    expect(bookPercent(chapters, "c2", 0.5)).toBe(25);
  });

  it("should not show 100 when the last chapter is not fully passed", () => {
    expect(bookPercent(chapters, "c3", 0.999)).toBe(99);
  });

  it("should leave front and back matter out when the book has them", () => {
    const wrapped = [section("c1", 100, "front"), section("c2", 300, "body"), section("c3", 600, "body"), section("c4", 2000, "back")];
    // Half of chapter two's 300 words, out of the 900 words of the book's own text.
    expect(bookPercent(wrapped, "c2", 0.5)).toBe(16);
    expect(bookPercent(wrapped, "c1", 0.9)).toBe(0);
    expect(bookPercent(wrapped, "c4", 0)).toBe(100);
  });
});

describe("chapterMinutesLeft", () => {
  // 1,800 words: ten minutes at 180 words a minute.
  const chapters = [section("c1", 1800)];

  it("should count the minutes left in the part of the chapter not yet read", () => {
    expect(chapterMinutesLeft(chapters, "c1", 0)).toBe(10);
    expect(chapterMinutesLeft(chapters, "c1", 0.5)).toBe(5);
  });

  it("should say none are left under half a minute from the end, and know nothing of an unknown chapter", () => {
    // 18 words left.
    expect(chapterMinutesLeft(chapters, "c1", 0.99)).toBe(0);
    expect(chapterMinutesLeft(chapters, "c1", 1)).toBe(0);
    expect(chapterMinutesLeft(chapters, "c9", 0.5)).toBeNull();
  });
});

describe("the flow through a book with front and back matter", () => {
  const chapters = [section("c1", 50, "front"), section("c2", 300, "body"), section("c3", 600, "body"), section("c4", 80, "back"), section("c5", 900, "back")];

  it("should open at the first section of the book's own text when nothing was read yet", () => {
    expect(openingChapter(chapters)?.id).toBe("c2");
  });

  it("should end after the last chapter and not run on into the back matter", () => {
    expect(nextInFlow(chapters, "c1")?.id).toBe("c2");
    expect(nextInFlow(chapters, "c3")).toBeUndefined();
  });

  it("should carry on through the back matter when the reader opened it on purpose", () => {
    expect(nextInFlow(chapters, "c4")?.id).toBe("c5");
    expect(nextInFlow(chapters, "c5")).toBeUndefined();
  });

  it("should open the chapter before as the reader scrolls up, but not run back into the front matter", () => {
    expect(previousInFlow(chapters, "c3")?.id).toBe("c2");
    expect(previousInFlow(chapters, "c4")?.id).toBe("c3");
    expect(previousInFlow(chapters, "c2")).toBeUndefined();
    expect(previousInFlow(chapters, "c1")).toBeUndefined();
  });
});

describe("chapterPosition", () => {
  const titled = (id: string, title: string, kind: ChapterSummary["kind"]) => ({ ...section(id, 100, kind), title });

  it("should count the chapters of the book's own text when their titles carry no number", () => {
    const chapters = [titled("c1", "Front Matter", "front"), titled("c2", "It's All Invented", "body"), titled("c3", "Being a Contribution", "body")];
    expect(chapterPosition(chapters, "c3")).toEqual({ number: 2, count: 2 });
    expect(chapterPosition(chapters, "c1")).toBeUndefined();
  });

  it("should give no number of its own when the book numbers its chapters, so a preface cannot put 2 above CHAPTER I", () => {
    const chapters = [
      titled("c1", "Front Matter", "front"),
      titled("c2", "PREFACE", "body"),
      titled("c3", "CHAPTER I. APPEARANCE AND REALITY", "body"),
      titled("c4", "CHAPTER II. THE EXISTENCE OF MATTER", "body"),
    ];
    expect(chapterPosition(chapters, "c2")).toBeUndefined();
    expect(chapterPosition(chapters, "c3")).toBeUndefined();
    expect(chapterPosition([titled("c1", "1. It's All Invented", "body"), titled("c2", "2. Being a Contribution", "body")], "c2")).toBeUndefined();
  });
});

describe("sentenceIndex", () => {
  const first: Block = { id: "c1-b1", type: "paragraph", text: "One. Two.", page: 1 };
  const second: Block = { id: "c2-b1", type: "paragraph", text: "Three.", page: 2 };

  it("should find the same sentence and the one after it when the next chapter is appended", () => {
    const sentences = sentencesOf([first, second]);
    const index = sentenceIndex(sentences, { blockId: "c1-b1", start: 5 });
    expect(sentences[index]?.text).toBe("Two.");
    expect(sentences[index + 1]?.text).toBe("Three.");
  });

  it("should return -1 when the position is no longer on the page", () => {
    expect(sentenceIndex(sentencesOf([second]), { blockId: "c1-b1", start: 5 })).toBe(-1);
  });
});

describe("readableBlocks", () => {
  it("skips hidden blocks before removing a visible heading that repeats the chapter title", () => {
    const chapter: Chapter = {
      id: "c1", title: "The Chapter", startPage: 1, endPage: 1,
      blocks: [
        { id: "running", type: "heading", text: "A running head", page: 1, hidden: true },
        { id: "title", type: "heading", text: "The Chapter", page: 1 },
        { id: "body", type: "paragraph", text: "The book itself.", page: 1 },
        { id: "footer", type: "paragraph", text: "47", page: 1, hidden: true },
      ],
    };
    expect(readableBlocks(chapter).map(({ id }) => id)).toEqual(["body"]);
    expect(repeatedChapterTitle(chapter)?.id).toBe("title");
    expect(repeatedChapterTitle({ ...chapter, blocks: [{ ...chapter.blocks[1]!, hidden: true }, chapter.blocks[2]!] })).toBeUndefined();
  });
});

describe("repeatedChapterTitle", () => {
  const opening = (title: string, heading: string) => repeatedChapterTitle({ id: "c1", title, startPage: 1, endPage: 1, blocks: [{ id: "c1-b1", type: "heading", text: heading, page: 1 }] })?.id;

  it("should tell two Bangla titles apart, and know one written in another form", () => {
    expect(opening("পুরোনো কল", "শহরে একদিন")).toBeUndefined();
    expect(opening("কল", "কাল")).toBeUndefined();
    expect(opening("অধ্যা\u09df ১: পুরোনো কল", "অধ্যা\u09af\u09bc ১ - পুরোনো কল")).toBe("c1-b1");
  });
});

describe("headingTags", () => {
  const heading = (level: 1 | 2 | 3): Block => ({ id: `h${level}`, type: "heading", level, text: "A heading", page: 1 });
  const paragraph: Block = { id: "p", type: "paragraph", text: "Some text.", page: 1 };

  it("should put headings inside the text below the chapter's h2, one level per level", () => {
    expect(headingTags([heading(1), paragraph, heading(2), paragraph, heading(3)])).toEqual(["h3", null, "h4", null, "h5"]);
  });

  it("should never skip a level: a deeper heading straight under the chapter title is lifted to follow it", () => {
    // The first thing in a front-matter chapter may already be a level-2 heading.
    expect(headingTags([heading(2), paragraph, heading(3)])).toEqual(["h3", null, "h4"]);
    expect(headingTags([heading(1), heading(3)])).toEqual(["h3", "h4"]);
  });

  it("should let a heading go back up to a shallower level", () => {
    expect(headingTags([heading(1), heading(2), heading(1)])).toEqual(["h3", "h4", "h3"]);
  });
});

describe("textFraction", () => {
  it("should count the characters above the place, those of the line the reader is on included", () => {
    expect(textFraction([100, 300, 100], 1, 150)).toBe(0.5);
    expect(textFraction([100, 300, 100], 0, 0)).toBe(0);
  });

  it("should stop at the end of a block, and read a place past the last block as the end of the chapter", () => {
    expect(textFraction([100, 300], 0, 999)).toBe(0.25);
    expect(textFraction([100, 300], 2, 0)).toBe(1);
  });

  it("should give 0 for a chapter with no text", () => {
    expect(textFraction([], 0, 0)).toBe(0);
  });
});
