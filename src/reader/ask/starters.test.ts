import { describe, expect, it } from "vitest";
import type { AskNote } from "../../../shared/types.ts";
import { nameIn, starters } from "./starters.ts";

describe("nameIn", () => {
  it("should find a name that stands inside a sentence", () => {
    expect(nameIn("Call me Ishmael.")).toBe("Ishmael");
    expect(nameIn("and then old Captain Ahab’s leg was gone")).toBe("Captain Ahab");
    expect(nameIn("they called him Mr. Starbuck, the mate")).toBe("Mr Starbuck");
    expect(nameIn("the whale they named Moby-Dick")).toBe("Moby-Dick");
  });

  it("should find none where a capital letter does not surely start a name", () => {
    expect(nameIn("the chief mate, in his soul, abhorred his captain’s quest")).toBeNull();
    // The first word of a sentence has its capital for that, and so has the first word of the quote and of a speech.
    expect(nameIn("Ahab stood there. Starbuck watched him, and said, “Stubb knows.”")).toBeNull();
    expect(nameIn("when I saw it, and I'm sure I\u2019ll see it again")).toBeNull();
    // A new line starts anew, as a line of verse does.
    expect(nameIn("the sea was calm\nAhab stood alone")).toBeNull();
    expect(nameIn("he cried WHALE and ran")).toBeNull();
    expect(nameIn("it was a Monday in December, by the English coast")).toBeNull();
    expect(nameIn("he read The Whale And The Sea that night")).toBeNull();
    expect(nameIn("they asked the Dr. to come")).toBeNull();
    // Only a quote in Latin letters is read.
    expect(nameIn("তিনি Ahab কে দেখলেন")).toBeNull();
  });
});

describe("starters", () => {
  const passage: AskNote = { id: "a1", chapterId: "c1", blockId: "c1-b1", quote: "Call me Ishmael.", lang: "bn", mode: "ask", turns: [] };

  it("should offer first questions about a passage, one about a name in it and one in the reader's own language", () => {
    expect(starters(passage)).toEqual(["What does this mean?", "Tell me about Ishmael", "Why does this matter here?", "এর মানে কী?"]);
    expect(starters({ ...passage, quote: "the whale that took his leg", lang: "fr" })).toEqual(["What does this mean?", "Why does this matter here?", "Qu'est-ce que cela veut dire ?"]);
  });

  it("should offer first questions about a chapter as a whole", () => {
    expect(starters({ ...passage, quote: "", lang: "hi" })).toEqual(["What is this chapter about?", "Who is in this chapter?", "What should I remember?", "यह अध्याय किस बारे में है?"]);
  });
});
