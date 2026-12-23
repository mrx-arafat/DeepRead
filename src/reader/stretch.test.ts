import { describe, expect, it } from "vitest";
import { stretch } from "./stretch.ts";

const RATE = 24000;

/** How often the wave rises through zero in a second: the pitch of a steady tone. */
function pitch(audio: Float32Array): number {
  let rises = 0;
  for (let i = 1; i < audio.length; i++) if (audio[i - 1]! < 0 && audio[i]! >= 0) rises++;
  return (rises * RATE) / audio.length;
}

describe("stretch", () => {
  it("should take the time the speed asks for and keep the pitch and the loudness", () => {
    const voice = Float32Array.from({ length: RATE * 2 }, (_, i) => 0.4 * Math.sin((2 * Math.PI * 180 * i) / RATE));
    for (const speed of [0.6, 0.8, 1.2, 1.5]) {
      const played = stretch(voice, RATE, speed);
      expect(played.length / RATE).toBeCloseTo(2 / speed, 3);
      expect(Math.abs(pitch(played) - 180)).toBeLessThan(3);
      const loudness = Math.sqrt(played.reduce((sum, sample) => sum + sample * sample, 0) / played.length);
      expect(loudness).toBeCloseTo(0.4 / Math.SQRT2, 1);
    }
  });

  it("should keep every moment in its place, so a change of speed goes on from the same word", () => {
    const quietThenVoice = Float32Array.from({ length: RATE * 3 }, (_, i) => (i < RATE * 2 ? 0 : 0.4 * Math.sin((2 * Math.PI * 180 * i) / RATE)));
    const begins = stretch(quietThenVoice, RATE, 1.5).findIndex((sample) => Math.abs(sample) > 0.05) / RATE;
    expect(Math.abs(begins - 2 / 1.5)).toBeLessThan(0.02);
  });
});
