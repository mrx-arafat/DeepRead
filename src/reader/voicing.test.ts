import { describe, expect, it } from "vitest";
import { forSpeech, pauseBetween, pickVoice } from "./voicing.ts";

describe("forSpeech", () => {
  it("should turn a dash between words into a comma the voice pauses at, and find words again in the book's text", () => {
    const text = "the study of philosophy\u2014for philosophy is merely the attempt";
    const voiced = forSpeech(text);
    expect(voiced.text).toBe("the study of philosophy, for philosophy is merely the attempt");
    expect(voiced.original(voiced.text.indexOf("for philosophy"))).toBe(text.indexOf("for philosophy"));
    expect(voiced.original(voiced.text.indexOf("attempt"))).toBe(text.indexOf("attempt"));
  });

  it("should do the same for a spaced dash and a double hyphen", () => {
    expect(forSpeech("matter \u2014 something").text).toBe("matter, something");
    // A hyphen typed for a dash, but not the one inside a word or a sum.
    expect(forSpeech("the sea-reach - it was calm - and 5 - 3").text).toBe("the sea-reach, it was calm, and 5 - 3");
    const text = "nothing real--or at any rate";
    const voiced = forSpeech(text);
    expect(voiced.text).toBe("nothing real, or at any rate");
    expect(voiced.original(voiced.text.indexOf("or at"))).toBe(text.indexOf("or at"));
  });

  it("should leave number ranges and ordinary text as they are", () => {
    const text = "Berkeley (1685\u20131753) and Leibniz (1646-1716) both admit it.";
    const voiced = forSpeech(text);
    expect(voiced.text).toBe(text);
    expect(voiced.original(20)).toBe(20);
  });
});

describe("pauseBetween", () => {
  const at = (blockId: string, kind: "text" | "heading" | "title" = "text", length = 30) => ({ blockId, kind, length });

  it("should leave a breath after a sentence, longer when the sentences are long", () => {
    expect(pauseBetween(at("b1"), at("b1"))).toBe(450);
    expect(pauseBetween(at("b1", "text", 120), at("b1"))).toBe(600);
    expect(pauseBetween(at("b1"), at("b1", "text", 120))).toBe(600);
  });

  it("should leave a longer silence at a new paragraph, and the longest around headings and chapter titles", () => {
    expect(pauseBetween(at("b1"), at("b2"))).toBe(1100);
    expect(pauseBetween(at("b2"), at("h1", "heading"))).toBe(1800);
    expect(pauseBetween(at("h1", "heading"), at("b3"))).toBe(1800);
    expect(pauseBetween(at("t1", "title"), at("b1"))).toBe(2500);
  });
});

describe("pauseBetween paragraphs that share a sentence", () => {
  const pause = (ended: string, next: string) =>
    pauseBetween({ blockId: "b1", kind: "text", length: ended.length, text: ended }, { blockId: "b2", kind: "text", length: next.length, text: next });

  it("should read on when the paragraph carries on the sentence before it, and still rest at a real new paragraph", () => {
    expect(pause("The river seemed to them as power", "ful, and as wide as the sea.")).toBe(120);
    expect(pause("the bread,", "butter and honey.")).toBe(120);
    expect(pause("The lesson was over.", "and then he left.")).toBe(1100);
    expect(pause("What did you bring with you", "a. a coat")).toBe(1100);
    expect(pause("rivers, names of, 12", "sources of, 14")).toBe(1100);
    expect(pause("The lesson", "Then he left.")).toBe(1100);
    // A footnote with its letter, printed between the two halves of a sentence.
    expect(pause("The boat was not only", "f Boats, then, came early.")).toBe(1100);
  });
});

describe("pickVoice", () => {
  const voice = (name: string, lang = "en-US", localService = true) => ({ name, lang, localService });

  it("should choose the most natural voice that runs on the computer", () => {
    const voices = [voice("Albert"), voice("Bad News"), voice("Daniel", "en-GB"), voice("Karen", "en-AU"), voice("Samantha")];
    expect(pickVoice(voices)?.name).toBe("Samantha");
    expect(pickVoice([voice("Samantha"), voice("Ava (Premium)")])?.name).toBe("Ava (Premium)");
  });

  it("should never pick a novelty or robot voice while an ordinary one exists", () => {
    const voices = [voice("Albert"), voice("Bubbles"), voice("Fred"), voice("Whisper"), voice("Moira", "en-IE")];
    expect(pickVoice(voices)?.name).toBe("Moira");
  });

  it("should prefer a voice that runs on the computer over a network one, which cuts long sentences short and reports no words", () => {
    const voices = [voice("Google US English", "en-US", false), voice("Microsoft David - English (United States)")];
    expect(pickVoice(voices)?.name).toBe("Microsoft David - English (United States)");
  });

  it("should ignore voices in other languages, and say so when there is no English voice", () => {
    expect(pickVoice([voice("Amelie", "fr-CA"), voice("Samantha")])?.name).toBe("Samantha");
    expect(pickVoice([voice("Amelie", "fr-CA")])).toBeNull();
  });
});
