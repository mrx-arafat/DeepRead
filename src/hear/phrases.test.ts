import { describe, expect, it } from "vitest";
import { Cutter, STEP, strokes, type Spoken } from "./phrases.ts";

/** One piece of sound as a 16 kHz microphone gives it: 800 samples, all at `loud`. */
const piece = (loud: number): Float32Array => new Float32Array(800).fill(loud);
const VOICE = 0.1;
const QUIET = 0;

function listen() {
  const ended: { phrase: Spoken; seconds: number | null }[] = [];
  let begun = 0;
  const cutter = new Cutter({
    begun: () => (begun += 1),
    ended: (phrase, sound) => ended.push({ phrase, seconds: sound && sound.length / 16_000 }),
  });
  const say = (loud: number, pieces: number): void => {
    for (let i = 0; i < pieces; i += 1) cutter.take(piece(loud));
  };
  return { cutter, ended, say, begun: () => begun };
}

describe("where a phrase ends", () => {
  it("should end a phrase after 0.65 s of quiet and keep 0.3 s from before the voice", () => {
    const { ended, say, begun } = listen();
    say(QUIET, 20);
    say(VOICE, 10);
    say(QUIET, 12);
    expect(begun()).toBe(1);
    expect(ended).toHaveLength(0);
    say(QUIET, 1);
    expect(ended).toHaveLength(1);
    // 0.3 s before the voice, 0.5 s of voice, and the 0.65 s of quiet that ended it.
    expect(ended[0]!.seconds).toBeCloseTo(0.3 + 0.5 + 0.65, 5);
    // What is drawn stops with the voice.
    expect(ended[0]!.phrase.levels).toHaveLength(10);
  });

  it("should cut a long phrase at the first dip after 12 s, and at 14 s whatever the voice does", () => {
    const dipped = listen();
    dipped.say(VOICE, 239);
    expect(dipped.ended).toHaveLength(0);
    dipped.say(QUIET, 1);
    expect(dipped.ended).toHaveLength(1);

    const unbroken = listen();
    unbroken.say(VOICE, 279);
    expect(unbroken.ended).toHaveLength(0);
    unbroken.say(VOICE, 1);
    expect(unbroken.ended).toHaveLength(1);
    expect(unbroken.ended[0]!.phrase.seconds).toBeCloseTo(14, 5);
  });

  it("should not take a click for a phrase", () => {
    const { ended, say } = listen();
    say(QUIET, 10);
    say(VOICE, 2);
    say(QUIET, 13);
    expect(ended).toHaveLength(1);
    expect(ended[0]!.seconds).toBeNull();
  });

  it("should go on listening for 0.3 s after the reader is done only while a word may be in the air", () => {
    const { cutter, ended, say } = listen();
    expect(cutter.lingers).toBe(0);
    say(VOICE, 8);
    expect(cutter.lingers).toBe(300);
    say(QUIET, 6);
    expect(cutter.lingers).toBe(0);
    cutter.end();
    expect(ended).toHaveLength(1);
    expect(ended[0]!.seconds).toBeCloseTo(8 * STEP + 6 * STEP, 5);
  });

  it("should count all the sound it was given", () => {
    const { cutter, say } = listen();
    say(QUIET, 30);
    say(VOICE, 10);
    expect(cutter.seconds).toBeCloseTo(2, 5);
  });
});

describe("a phrase drawn as words", () => {
  it("should start a new piece where the voice rested and where it went on too long", () => {
    expect(strokes([0.5, 0.5, 0.5, 0, 0, 0.5, 0.5])).toEqual([
      [0.5, 0.5, 0.5],
      [0.5, 0.5],
    ]);
    expect(strokes(new Array<number>(12).fill(0.5)).map((one) => one.length)).toEqual([11, 1]);
  });
});
