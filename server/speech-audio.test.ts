import { describe, expect, it } from "vitest";
import { evenLoudness, forVoice, makeClip, trimSilence, voiceSpeed } from "../shared/speech-audio.ts";
import type { Speak } from "../shared/speech-audio.ts";

// One sample is one millisecond.
const RATE = 1000;
const tone = (ms: number, level = 0.5) => Float32Array.from({ length: ms }, (_, i) => (i % 2 === 0 ? level : -level));
const silence = (ms: number) => new Float32Array(ms);
const join = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((part) => [...part]));
const loudest = (audio: Float32Array) => audio.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);

describe("trimSilence", () => {
  it("should cut the silence round a sentence but keep the soft start and end of its words, and fade both cuts to nothing", () => {
    // A breathy "h", the sentence, the tail of an "s", and a "t" let go after a moment of nothing.
    const sentence = join(tone(40, 0.004), tone(400), tone(60, 0.004), silence(80), tone(20, 0.004));
    const trimmed = trimSilence(join(silence(300), sentence, silence(500)), RATE);
    expect(trimmed.length).toBeGreaterThanOrEqual(sentence.length + 60);
    expect(trimmed.length).toBeLessThanOrEqual(sentence.length + 60 + 20);
    expect(trimmed[0]).toBe(0);
    expect(trimmed.at(-1)).toBe(0);
  });

  it("should leave a pause inside the sentence alone, not take a hiss for the end of a word, and give a moment of silence for no voice at all", () => {
    const inside = join(silence(100), tone(200), silence(250), tone(200), silence(100));
    expect(trimSilence(inside, RATE).length).toBeGreaterThanOrEqual(650);
    expect(trimSilence(inside, RATE).length).toBeLessThanOrEqual(650 + 80);
    // A voice (or a decoder) whose silence is a hiss: louder than a soft consonant would have to be, and all of it cut.
    expect(trimSilence(join(tone(300, 0.003), tone(400), tone(500, 0.003)), RATE).length).toBeLessThanOrEqual(400 + 80);
    expect(trimSilence(silence(500), RATE).length).toBeLessThanOrEqual(60);
  });
});

describe("evenLoudness", () => {
  it("should bring a quiet clip and a loud one to the same loudness, whatever silence they hold, and never past full scale", () => {
    expect(loudest(evenLoudness(join(tone(300, 0.04), silence(700)), RATE))).toBeCloseTo(0.14, 3);
    expect(loudest(evenLoudness(tone(300, 0.3), RATE))).toBeCloseTo(0.14, 3);
    // One loud click in a quiet clip: the clip is raised only as far as the click allows.
    const clicked = tone(300, 0.04);
    clicked[150] = 0.9;
    expect(loudest(evenLoudness(clicked, RATE))).toBeCloseTo(0.89, 3);
  });
});

describe("forVoice", () => {
  it("should take out the full stops that end nothing, which the voice would stop and drop its melody at", () => {
    expect(forVoice("Prof. Smith met J. R. R. Tolkien in St. Louis.")).toBe("Professor Smith met J R R Tolkien in Saint Louis.");
    expect(forVoice("E. A. Poe and \u00c9. Zola wrote them.")).toBe("E A Poe and \u00c9 Zola wrote them.");
    // After a street's name "St." is "Street", and the voice is left to read it as it always did.
    expect(forVoice("He lived at 221B Baker St. London was cold.")).toBe("He lived at 221B Baker St. London was cold.");
    expect(forVoice("In St. Louis they talk of St. Petersburg.")).toBe("In Saint Louis they talk of Saint Petersburg.");
    expect(forVoice("Berkeley (1685\u20131753), cf. p. 12, e.g. the table.")).toBe("Berkeley (1685-1753), compare page 12, for example the table.");
    expect(forVoice("He paused . . . and went on... slowly.")).toBe("He paused \u2026 and went on\u2026 slowly.");
  });

  it("should keep the full stop a sentence really ends with, and leave ordinary text as it is", () => {
    expect(forVoice("It was signed by Martin Luther King Jr.")).toBe("It was signed by Martin Luther King Junior.");
    for (const text of ["So did I. Mary laughed at Plan A. Nobody else did.", "The Nellie, a cruising yawl, swung to her anchor.", "Mr. Kurtz was no. 1 at the station."]) {
      expect(forVoice(text)).toBe(text);
    }
  });
});

describe("makeClip", () => {
  /** Sound for each piece: 100 ms of the voice's own silence, a sample per character, 100 ms of silence. */
  const voice = (asked: string[]): Speak => async (text) => {
    asked.push(text);
    return { audio: join(silence(100), tone(text.length), silence(100)), sampleRate: RATE };
  };
  /** How long each silence inside `audio` lasts, in order. */
  const pauses = (audio: Float32Array): number[] => {
    const found: number[] = [];
    let quiet = 0;
    audio.forEach((sample, at) => {
      if (Math.abs(sample) < 0.01) quiet++;
      else {
        if (quiet > 50 && quiet < at) found.push(quiet);
        quiet = 0;
      }
    });
    return found;
  };
  const words = (word: string, count: number) => Array.from({ length: count }, () => word).join(" ");
  const long = `${words("word", 50)}, ${words("more", 50)}; ${words("last", 30)}.`;

  it("should read a long sentence in pieces and join them with a breath that fits the mark it was cut at", async () => {
    const asked: string[] = [];
    const clip = await makeClip(long, 1, voice(asked));
    expect(asked).toEqual([`${words("word", 50)},`, `${words("more", 50)};`, `${words("last", 30)}.`]);
    const [comma = 0, semicolon = 0, ...more] = pauses(clip.audio);
    expect(more).toEqual([]);
    expect(comma).toBeGreaterThanOrEqual(180);
    expect(comma).toBeLessThanOrEqual(200);
    expect(semicolon).toBeGreaterThanOrEqual(300);
    expect(semicolon).toBeLessThanOrEqual(320);
    // Every clip leaves at the same loudness, whatever the voice made it at.
    expect(loudest(clip.audio)).toBeGreaterThan(0.137);
    expect(loudest(clip.audio)).toBeLessThan(0.155);
  });

  it("should shorten the breaths when the voice reads faster", async () => {
    const [comma = 0, semicolon = 0] = pauses((await makeClip(long, 1.5, voice([]))).audio);
    expect(comma).toBeGreaterThanOrEqual(120);
    expect(comma).toBeLessThanOrEqual(140);
    expect(semicolon).toBeGreaterThanOrEqual(200);
    expect(semicolon).toBeLessThanOrEqual(220);
  });

  it("should hand the voice the text made ready for it, and not ask it to say marks alone", async () => {
    const asked: string[] = [];
    await makeClip("Prof. Smith said so.", 1, voice(asked));
    expect(asked).toEqual(["Professor Smith said so."]);
    const nothing = await makeClip("* * *", 1, voice(asked));
    expect(asked).toHaveLength(1);
    expect(nothing.audio.length / nothing.sampleRate).toBeLessThanOrEqual(0.06);
    expect(loudest(nothing.audio)).toBe(0);
  });
});

describe("voiceSpeed", () => {
  it("should have the voice talk faster itself, and leave slowing its own pace down to whoever plays the clip", () => {
    expect([0.6, 0.9, 1, 1.2, 1.5, 3].map(voiceSpeed)).toEqual([1, 1, 1, 1.2, 1.5, 2]);
  });
});
