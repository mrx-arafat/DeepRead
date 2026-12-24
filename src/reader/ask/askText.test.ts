import { describe, expect, it } from "vitest";
import { answerLines, boxKey, knownMarks, marksIn, plainAnswer } from "./askText.ts";

describe("plainAnswer", () => {
  it("should take each mark away with the space before it and leave the sentence as it was written", () => {
    expect(plainAnswer("Ahab lost his leg [[1]] to the whale [[2]].\n\nQui parle ? [[3]]\nসে চলে গেল [[1]]।  ")).toBe(
      "Ahab lost his leg to the whale.\n\nQui parle ?\nসে চলে গেল।",
    );
  });

  it("should drop a colon that only leads to a mark, and keep one with words after it", () => {
    expect(plainAnswer("a way of lifting his dark mood: [[1]]. He says it replaces a gun: [[2]]")).toBe("a way of lifting his dark mood. He says it replaces a gun");
    expect(plainAnswer("He names it: a substitute for pistol and ball [[1]].")).toBe("He names it: a substitute for pistol and ball.");
  });

  it("should drop the second stop where the helper put one on both sides of a mark or a group of marks", () => {
    expect(plainAnswer("ভয় পাইয়েছিল। [[1]]। তিনি মানেন")).toBe("ভয় পাইয়েছিল। তিনি মানেন");
    expect(knownMarks("It ends here. [[1]] [[2]]. Next", 2)).toBe("It ends here. [[1]] [[2]] Next");
    // After plain words the stop is the sentence's own.
    expect(knownMarks("It ends here [[1]]. Next", 1)).toBe("It ends here [[1]]. Next");
  });
});

describe("knownMarks", () => {
  it("should drop a mark that has no source, so every mark kept can be opened", () => {
    expect(knownMarks("One [[1]] two [[3]] three [[0]].", 2)).toBe("One [[1]] two three.");
  });
});

describe("answerLines", () => {
  it("should give the words and the marks of each line in order", () => {
    expect(answerLines("He gives his name [[1]] and no more.\n\n- one [[2]]\n- two", 2)).toEqual([
      { kind: "text", pieces: ["He gives his name ", 1, " and no more."] },
      { kind: "item", pieces: ["one ", 2] },
      { kind: "item", pieces: ["two"] },
    ]);
  });

  it("should set a mark after its word where a colon led to it, and keep a colon with words after it", () => {
    expect(answerLines("his dark mood: [[1]]. He names it: a gun\uFF1A[[2]]", 2)).toEqual([{ kind: "text", pieces: ["his dark mood ", 1, ". He names it: a gun ", 2] }]);
  });

  it("should set apart only the line that says it is from outside the book", () => {
    expect(answerLines("The book names him [[1]].\n**Outside the book:** Melville went to sea himself.\nHe is the teller [[1]].", 1)).toEqual([
      { kind: "text", pieces: ["The book names him ", 1, "."] },
      { kind: "outside", pieces: ["Melville went to sea himself."] },
      { kind: "text", pieces: ["He is the teller ", 1, "."] },
    ]);
    // The helper does not always make the label bold.
    expect(answerLines("Outside the book: a packet is a boat.", 0)).toEqual([{ kind: "outside", pieces: ["a packet is a boat."] }]);
  });

  it("should never show a mark with no source, or the label while it is still being written", () => {
    expect(answerLines("Known [[1]], not known [[4]].\n**Outside the bo", 1)).toEqual([
      { kind: "text", pieces: ["Known ", 1, ", not known."] },
      { kind: "outside", pieces: [] },
    ]);
  });
});

describe("boxKey", () => {
  const key = (key: string, more: { shiftKey?: boolean; keyCode?: number; isComposing?: boolean } = {}) => ({
    key, shiftKey: more.shiftKey ?? false, keyCode: more.keyCode ?? 13, nativeEvent: { isComposing: more.isComposing ?? false },
  });

  it("should send on Enter, make a line on Shift+Enter and leave on Escape", () => {
    expect(boxKey(key("Enter"))).toBe("send");
    expect(boxKey(key("Enter", { shiftKey: true }))).toBeNull();
    expect(boxKey(key("Escape", { keyCode: 27 }))).toBe("leave");
    expect(boxKey(key("a", { keyCode: 65 }))).toBeNull();
  });

  it("should do nothing while an input method is composing a word, as a Bangla keyboard does", () => {
    expect(boxKey(key("Enter", { isComposing: true }))).toBeNull();
    // Safari reports the Enter that ends a composition as not composing, with this key code.
    expect(boxKey(key("Enter", { keyCode: 229 }))).toBeNull();
    expect(boxKey(key("Escape", { isComposing: true }))).toBeNull();
  });
});

describe("marksIn", () => {
  it("should name each line of the book once its mark stands in the text, and none that has no source", () => {
    expect(marksIn("It was white [[2]], he says [[1]] and again [[2]]. Not this [[4]] [[", 3)).toEqual([2, 1]);
    expect(marksIn("The pages read so far do not say.", 0)).toEqual([]);
  });
});
