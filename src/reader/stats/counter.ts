// How long the reader has been reading, worked out from when they last did something and how much text they have in front
// of them. No clock and no page in here: useReadingCount.ts tells it both, so what it counts can be checked.

/** What has been counted: whole seconds, and words. */
export type Counted = { read: number; listened: number; words: number };

/** A slow reader's pace, in words a minute: a screen is read for at most as long as it takes at this one. */
const SLOW = 100;
/** Words passed faster than this were not read (the speed practice says the same of a run). */
const FASTEST = 900;
const MINUTE = 60_000;
/** Even a page with only a picture is looked at for a while, and no page is for longer than this without a touch. */
const LEAST_MS = MINUTE;
const MOST_MS = 5 * MINUTE;
/** The page looks at the clock every few seconds. A longer silence than this: the computer slept. */
const ASLEEP_MS = 2 * MINUTE;

export type Counter = {
  /** The reader did something: scrolled, turned the page, pressed a key, touched the screen. Costs next to nothing. */
  acted: (now: number) => void;
  /** How many words the screen holds, about. */
  room: (words: number) => void;
  /** Whether the page is in view, and whether the voice reads. */
  set: (now: number, state: { seen?: boolean; voice?: boolean }) => void;
  /** Counts up to now. */
  run: (now: number) => void;
  /** Where the reader stands still, in words from the start of the book; null where words do not count (a visit to a source). */
  at: (word: number | null) => void;
  /** What was counted since it was last taken. What is left of a second stays for the next time. */
  take: () => Counted;
};

export function createCounter(start: number): Counter {
  let countedTo = start;
  let actedAt = start;
  let room = 0;
  let seen = true;
  let voice = false;
  let readMs = 0;
  let listenedMs = 0;
  let words = 0;
  let place: number | null = null;
  // How many words the reader can have read since they last moved on: it grows as time is counted, up to two screens.
  let readable = 0;
  // The stretches of the book passed in this sitting, in order and apart, so that a page read again is not counted again.
  let passed: { from: number; to: number }[] = [];

  function run(now: number): void {
    const time = Math.min(now - countedTo, ASLEEP_MS);
    if (time <= 0) return;
    if (voice) listenedMs += time;
    else if (seen) {
      const enough = actedAt + Math.min(Math.max((room / SLOW) * MINUTE, LEAST_MS), MOST_MS);
      const read = Math.min(time, Math.max(0, enough - countedTo));
      readMs += read;
      readable = Math.min(2 * room, readable + (read / MINUTE) * FASTEST);
    }
    countedTo = now;
  }

  function acted(now: number): void {
    run(now);
    actedAt = now;
  }

  /** Notes a stretch as passed, and gives how many of its words were not before. */
  function pass(from: number, to: number): number {
    const touching = passed.filter((one) => one.from <= to && one.to >= from);
    const before = touching.reduce((sum, one) => sum + Math.max(0, Math.min(one.to, to) - Math.max(one.from, from)), 0);
    const whole = { from: Math.min(from, ...touching.map((one) => one.from)), to: Math.max(to, ...touching.map((one) => one.to)) };
    passed = [...passed.filter((one) => !touching.includes(one)), whole];
    return to - from - before;
  }

  return {
    acted,
    run,
    room: (count) => void (room = count),
    set(now, state) {
      run(now);
      // Back at the page is something done.
      if (state.seen && !seen) actedAt = now;
      seen = state.seen ?? seen;
      voice = state.voice ?? voice;
    },
    at(word) {
      const on = word !== null && place !== null ? word - place : 0;
      if (word === null || voice || on > readable) readable = 0;
      else if (on > 0 && place !== null) {
        words += pass(place, word);
        readable -= on;
      }
      place = word;
    },
    take() {
      const counted = { read: Math.floor(readMs / 1000), listened: Math.floor(listenedMs / 1000), words: Math.floor(words) };
      readMs -= counted.read * 1000;
      listenedMs -= counted.listened * 1000;
      words -= counted.words;
      return counted;
    },
  };
}
