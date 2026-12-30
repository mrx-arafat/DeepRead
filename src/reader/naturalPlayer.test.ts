import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Clip } from "./naturalPlayer.ts";

const RATE = 1000;

/** What was put on the audio clock: from when, from where in the sound, and until when if it was taken off again. */
class FakeSource {
  buffer: { samples: Float32Array } | null = null;
  onended: (() => void) | null = null;
  at = 0;
  begin = 0;
  stopped: number | null = null;
  connect() {}
  start(at: number, begin: number) {
    this.at = at;
    this.begin = begin;
  }
  stop(at: number) {
    this.stopped = at;
  }
  get duration() {
    return (this.buffer?.samples.length ?? 0) / RATE;
  }
}

let clock: { currentTime: number; state: string; resumed: number };
let sources: FakeSource[];

class FakeAudioContext {
  readonly sampleRate = RATE;
  state = "running";
  readonly destination = {};
  currentTime = 10;
  resumed = 0;
  constructor() {
    clock = this;
  }
  async resume() {
    this.resumed++;
  }
  createGain() {
    const ramp = { setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} };
    return { gain: ramp, connect() {} };
  }
  createBuffer(_channels: number, length: number) {
    const samples = new Float32Array(length);
    return { samples, duration: length / RATE, copyToChannel: (from: Float32Array) => samples.set(from) };
  }
  createBufferSource() {
    const source = new FakeSource();
    sources.push(source);
    return source;
  }
}

/** A clip `seconds` long in which the voice is heard after 0.1 s of silence and until 0.1 s before the end. */
const clipOf = (seconds: number): Clip => ({
  audio: Float32Array.from({ length: seconds * RATE }, (_, i) => (i >= 100 && i < seconds * RATE - 100 ? (i % 2 === 0 ? 0.3 : -0.3) : 0)),
  sampleRate: RATE,
  speed: 1,
});

/** When the voice is heard in what was put on the clock, whatever silence the clip has at its ends. */
const heard = (source: FakeSource) => {
  const voiced = source.buffer!.samples.findIndex((sample) => Math.abs(sample) > 0.1) / RATE;
  return { from: source.at + Math.max(0, voiced - source.begin), to: source.at + source.duration - source.begin - voiced };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const none = { onEnd: () => {}, onFail: () => {} };

/** The sentence is over, and the page is told of it `late` seconds after its sound ended. */
function end(source: FakeSource, late = 0) {
  clock.currentTime = source.at + source.duration - source.begin + late;
  source.onended?.();
}

let player: typeof import("./naturalPlayer.ts");
beforeEach(async () => {
  sources = [];
  vi.resetModules();
  vi.stubGlobal("AudioContext", FakeAudioContext);
  player = await import("./naturalPlayer.ts");
});

describe("the natural voice's player", () => {
  it("should leave exactly the silence asked for between two sentences, however late the page takes up the second", async () => {
    player.read({ text: "One.", silence: 0, from: 0 }, async () => clipOf(2), none);
    player.readNext({ text: "Two.", silence: 0.45 }, Promise.resolve(clipOf(1)));
    await settle();
    expect(heard(sources[1]!).from - heard(sources[0]!).to).toBeCloseTo(0.45);

    // The page is busy and asks for the second sentence only when it is being heard: it is not started again.
    end(sources[0]!, 0.6);
    const ask = vi.fn(async () => clipOf(1));
    player.read({ text: "Two.", silence: 0.45, from: 0 }, ask, none);
    await settle();
    expect(ask).not.toHaveBeenCalled();
    expect(sources).toHaveLength(2);
  });

  it("should hide the time a late sentence takes to make inside the silence before it", async () => {
    player.read({ text: "One.", silence: 0, from: 0 }, async () => clipOf(2), none);
    await settle();
    end(sources[0]!);
    let made = (_clip: Clip) => {};
    player.read({ text: "Two.", silence: 0.45, from: 0 }, () => new Promise((resolve) => (made = resolve)), none);
    clock.currentTime += 0.2;
    made(clipOf(1));
    await settle();
    expect(heard(sources[1]!).from - heard(sources[0]!).to).toBeCloseTo(0.45);
  });

  it("should change speed in the middle of the sound, from the same place, and move the sentence after it", async () => {
    player.read({ text: "One.", silence: 0, from: 0 }, async () => clipOf(4), none);
    player.readNext({ text: "Two.", silence: 0.6 }, Promise.resolve(clipOf(1)));
    await settle();
    const [first, second] = sources;
    clock.currentTime = first!.at + 1;
    player.setSpeed(1.5);
    const [, , faster, after] = sources;
    // One takes over from the other at one moment, at the same place in the sentence.
    expect(first!.stopped).toBeGreaterThanOrEqual(faster!.at);
    expect(faster!.begin * 1.5).toBeCloseTo(first!.begin + faster!.at - first!.at);
    expect(faster!.at - clock.currentTime).toBeLessThan(0.03);
    // The second had not begun: it is taken off the clock and put where the new speed has it.
    expect(second!.stopped).toBe(0);
    const ends = faster!.at + 3.9 / 1.5 - faster!.begin;
    expect(heard(after!).from - ends).toBeCloseTo(0.6 / 1.5, 1);
  });

  it("should go on in the same sound after a pause, with nothing heard in between", async () => {
    const words: number[] = [];
    const clip = clipOf(4);
    const line = { text: "When you throw a rock into the water, it sinks.", silence: 0 };
    const pause = player.read({ ...line, from: 0 }, async () => clip, { ...none, onWord: (start) => words.push(start) });
    player.readNext({ text: "Two.", silence: 0.6 }, Promise.resolve(clipOf(1)));
    await settle();
    clock.currentTime = sources[0]!.at + 2;
    await vi.waitFor(() => expect(words).toHaveLength(1));
    pause();
    expect(sources.every((source) => source.stopped !== null)).toBe(true);
    clock.currentTime += 30;
    player.read({ ...line, from: words[0]! }, async () => clip, none);
    await settle();
    expect(sources.at(-1)!.begin).toBeCloseTo(sources[0]!.begin + 2);
    // That place was for once: read from the same word again, the sentence begins where the word does.
    player.read({ ...line, from: words[0]! }, async () => clip, none);
    await settle();
    expect(sources.at(-1)!.begin).toBeLessThan(sources[0]!.begin + 1.99);
  });

  it("should say when a call cuts the sound off and when it is back, and start it again only when asked", async () => {
    const cuts: boolean[] = [];
    player.read({ text: "One.", silence: 0, from: 0 }, async () => clipOf(4), { ...none, onCut: (cut) => cuts.push(cut) });
    await settle();
    clock.state = "interrupted";
    await vi.waitFor(() => expect(cuts).toEqual([true]));
    // The next sentence arrives meanwhile. It waits with this one, and nothing sounds into the call.
    player.readNext({ text: "Two.", silence: 0.45 }, Promise.resolve(clipOf(1)));
    await settle();
    expect(clock.resumed).toBe(0);

    player.wakeSound();
    expect(clock.resumed).toBe(1);
    clock.state = "running";
    await vi.waitFor(() => expect(cuts).toEqual([true, false]));
    // The clock stood still, so the sentence goes on where it was.
    expect(sources[0]!.stopped).toBeNull();
  });

  it("should say at once that a sentence is awaited, and hold one that came late on the speakers' clock until reading will not stop again", async () => {
    const late: boolean[] = [];
    let made = (_clip: Clip) => {};
    const handlers = { ...none, onLate: (is: boolean) => late.push(is), hold: () => 4 };
    player.read({ text: "One.", silence: 0, from: 0 }, () => new Promise((resolve) => void (made = resolve)), handlers);
    clock.currentTime += 0.2;
    await vi.waitFor(() => expect(late).toEqual([true]));

    clock.currentTime += 5;
    made(clipOf(1));
    await settle();
    // Placed on the speakers' clock, not started by a timer: a page in the background has its timers slowed.
    expect(heard(sources[0]!).from).toBeCloseTo(clock.currentTime + 4, 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(late).toEqual([true]);
    clock.currentTime += 4.1;
    await vi.waitFor(() => expect(late).toEqual([true, false]));

    // One that is in hand when it is asked for has kept nobody waiting: it is read at once.
    player.read({ text: "Two.", silence: 0, from: 0 }, async () => clipOf(1), handlers);
    await settle();
    expect(sources[1]!.at).toBeCloseTo(clock.currentTime, 1);
  });

  it("should start a held sentence sooner once what it waited for has come", async () => {
    let wait = 4;
    let made = (_clip: Clip) => {};
    player.read({ text: "One.", silence: 0, from: 0 }, () => new Promise((resolve) => void (made = resolve)), { ...none, hold: () => wait });
    clock.currentTime += 5;
    made(clipOf(1));
    await settle();
    expect(heard(sources[0]!).from).toBeCloseTo(clock.currentTime + 4, 1);

    // The next sentences came while it was held: the rest of the wait would help nothing.
    clock.currentTime += 0.5;
    wait = 0;
    await vi.waitFor(() => expect(sources).toHaveLength(2));
    expect(sources[1]!.at).toBeCloseTo(clock.currentTime, 1);
  });

  it("should keep the speakers awake with a silent sound from the reader's tap until reading stops", async () => {
    const silent = { started: 0, stopped: 0 };
    const source = { offset: { value: 1 }, connect() {}, disconnect() {}, start: () => void silent.started++, stop: () => void silent.stopped++ };
    Object.assign(player.audio(), { createConstantSource: () => source });
    player.wakeSound();
    player.wakeSound();
    expect(silent).toEqual({ started: 1, stopped: 0 });
    expect(source.offset.value).toBe(0);
    player.restSound();
    expect(silent).toEqual({ started: 1, stopped: 1 });
  });

  it("should not read the next sentence when the reader stops as one ends", async () => {
    const stop = player.read({ text: "One.", silence: 0, from: 0 }, async () => clipOf(2), none);
    player.readNext({ text: "Two.", silence: 0.45 }, Promise.resolve(clipOf(1)));
    await settle();
    end(sources[0]!);
    stop();
    await settle();
    expect(sources[1]!.stopped).not.toBeNull();
  });
});
