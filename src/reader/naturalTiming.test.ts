import { describe, expect, it } from "vitest";
import { chunksOf, fastEnough, trimSilence, voicedIn, wordTimes } from "./naturalTiming.ts";

/** A clip in which the voice is heard from 0.1 s to `to`, pausing where told. */
const heard = (to: number, ...pauses: Array<[number, number]>) => ({ from: 0.1, to, pauses: pauses.map(([from, end]) => ({ from, to: end })) });

describe("wordTimes", () => {
  it("should start each word where it begins in the text, the first with the voice and every one in order", () => {
    const text = "This question is difficult";
    const times = wordTimes(text, heard(2));
    expect(times.map((w) => text.slice(w.start, w.start + w.length))).toEqual(["This", "question", "is", "difficult"]);
    expect(times[0]?.at).toBeCloseTo(0.1);
    expect(times.every((w, i) => i === 0 || w.at > (times[i - 1]?.at ?? 0))).toBe(true);
    expect(times.at(-1)?.at).toBeLessThan(2);
  });

  it("should start the word after a comma when the voice does, however fast the words before it were read", () => {
    // The voice hurries through the first part, pauses inside it for a moment no mark accounts for, then at the comma.
    const times = wordTimes("When you throw a rock into the water, it sinks slowly.", heard(2.6, [0.6, 0.7], [1.5, 1.8]));
    expect(times[8]?.at).toBeCloseTo(1.8);
  });

  it("should not take the pause at a comma for one at the full stop of an abbreviation before it", () => {
    // "Rev." ends nothing, so the voice runs on: its one pause is after "Smith,", a little sooner than an even pace has it.
    const times = wordTimes("He met the Rev. Smith, who said nothing at all.", heard(3.23, [1.35, 1.55]));
    expect(times[5]?.at).toBeCloseTo(1.55);
  });

  it("should give nothing for text without words", () => {
    expect(wordTimes("   ", heard(1))).toEqual([]);
  });
});

describe("voicedIn", () => {
  it("should find where the voice starts and ends and where it pauses, not the closed lips inside a word", () => {
    const rate = 1000;
    const audio = new Float32Array(1000);
    const speak = (from: number, to: number) => {
      for (let i = from; i < to; i++) audio[i] = i % 2 === 0 ? 0.3 : -0.3;
    };
    speak(100, 300);
    speak(350, 500);
    speak(700, 900);
    expect(voicedIn(audio, rate)).toEqual({ from: 0.1, to: 0.9, pauses: [{ from: 0.5, to: 0.7 }] });
  });
});

describe("trimSilence", () => {
  const rate = 1000;
  const tone = (ms: number) => Float32Array.from({ length: ms }, (_, i) => (i % 2 === 0 ? 0.5 : -0.5));
  const silence = (ms: number) => new Float32Array(ms);
  const join = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((p) => [...p]));

  it("should cut the silence a voice leaves round a sentence, keeping a short margin so no word is clipped", () => {
    const trimmed = trimSilence(join(silence(300), tone(400), silence(500)), rate);
    expect(trimmed.length).toBeGreaterThanOrEqual(400);
    expect(trimmed.length).toBeLessThanOrEqual(400 + 2 * 60);
  });

  it("should leave a pause inside the sentence alone", () => {
    const inside = join(silence(100), tone(200), silence(250), tone(200), silence(100));
    expect(trimSilence(inside, rate).length).toBeGreaterThanOrEqual(650);
  });

  it("should return a short stretch, not nothing, for audio that is all silence", () => {
    expect(trimSilence(silence(500), rate).length).toBeLessThanOrEqual(80);
  });
});

describe("chunksOf", () => {
  it("should leave a short text whole", () => {
    expect(chunksOf("A short sentence.", 100)).toEqual(["A short sentence."]);
  });

  it("should cut a long text at the last pause before the limit, and lose nothing", () => {
    const text = "First part of it, second part of it; third part of it. Fourth and last part of it here";
    const chunks = chunksOf(text, 40);
    expect(chunks.every((c) => c.length <= 40)).toBe(true);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(text);
    expect(chunks[0]).toBe("First part of it, second part of it;");
  });

  it("should cut at a space when there is no punctuation, and by length when there is no space", () => {
    expect(chunksOf("one two three four five six", 12).every((c) => c.length <= 12)).toBe(true);
    expect(chunksOf("x".repeat(25), 10)).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
  });
});

describe("fastEnough", () => {
  it("should accept a computer that speaks well ahead of the voice and refuse one that would fall behind it", () => {
    expect(fastEnough(0.3)).toBe(true);
    expect(fastEnough(0.69)).toBe(true);
    expect(fastEnough(0.9)).toBe(false);
    expect(fastEnough(1.45)).toBe(false);
  });
});
