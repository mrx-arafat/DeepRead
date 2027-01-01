import { describe, expect, it } from "vitest";
import { asBytes, atHearRate } from "./sound.ts";

/** A pure tone of `pitch` waves a second, `seconds` long, as a microphone recording `rate` samples a second gives it. */
const tone = (pitch: number, rate: number, seconds = 0.2): Float32Array =>
  Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * pitch * i) / rate));

/** The loudest sample away from the two ends, where the filter has sound on both sides. */
const loudest = (sound: Float32Array): number => Math.max(...Array.from(sound.subarray(200, sound.length - 200), Math.abs));

describe("a phrase at the rate the server hears", () => {
  it("should keep a voice's pitch when a 48 000 recording becomes 16 000", () => {
    const heard = atHearRate(tone(440, 48_000), 48_000);
    const same = tone(440, 16_000);
    expect(heard).toHaveLength(same.length);
    for (let i = 200; i < heard.length - 200; i += 1) expect(Math.abs(heard[i]! - same[i]!)).toBeLessThan(0.01);
  });

  it("should take out what 16 000 samples a second cannot hold", () => {
    expect(loudest(atHearRate(tone(12_000, 48_000), 48_000))).toBeLessThan(0.01);
  });

  it("should give the length 16 000 a second makes of a 44 100 recording, and leave a 16 000 one alone", () => {
    expect(atHearRate(tone(440, 44_100, 1), 44_100)).toHaveLength(16_000);
    const already = tone(440, 16_000);
    expect(atHearRate(already, 16_000)).toBe(already);
  });

  it("should send 16-bit samples, low byte first, and hold what is too loud at the loudest", () => {
    expect(Array.from(asBytes(Float32Array.of(0, 1, -1, 2, 0.5)))).toEqual([0, 0, 0xff, 0x7f, 0x01, 0x80, 0xff, 0x7f, 0x00, 0x40]);
  });
});
