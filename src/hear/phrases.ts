// Where one phrase ends and the next begins: the speaker's pauses, found in the loudness of the sound, 50 ms at a time.
// Each phrase is sent to be heard by itself (shared/hear.ts), so the words land phrase by phrase.

/** The length of one piece of sound, in seconds. The microphone hands them over this long (microphone.ts). */
export const STEP = 0.05;
/** This much quiet ends a phrase. */
const QUIET_STEPS = 13;
/** Kept from before the first loud piece, so that a soft first letter is not cut off. */
const LEAD_STEPS = 6;
/** A phrase this long ends at the next dip of the voice, */
const LONG_STEPS = 240;
/** and this long whatever the voice does: the server takes no more than HEAR_MAX_SECONDS. */
const LONGEST_STEPS = 280;
/** Fewer loud pieces than this is a click or a cough, not a phrase. */
const LEAST_LOUD = 3;
/** After the reader says they are done, a phrase still being spoken is listened to this much longer, in milliseconds: a
    thumb is often quicker than the last word, and a word cut in half is guessed wrongly. */
const LINGER_MS = 300;
const LINGER_STEPS = 6;

/** A phrase as it is spoken: how loud each 50 ms of it was, from 0 to 1, and 0 where the voice rested. */
export type Spoken = { levels: number[]; seconds: number };

export type CutterEvents = {
  /** A phrase began. Its `levels` grow with every piece from now on. */
  begun: (phrase: Spoken) => void;
  /** It ended. `sound` is all of it, or null when it was only a click or a cough. */
  ended: (phrase: Spoken, sound: Float32Array | null) => void;
};

/** `parts` as one piece. */
export function joined(parts: readonly Float32Array[]): Float32Array {
  const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

/** Cuts the sound of one speaking into phrases. Fed one piece of STEP seconds at a time. */
export class Cutter {
  /** Seconds of sound taken so far. */
  seconds = 0;
  readonly #events: CutterEvents;
  #phrase: Spoken | null = null;
  #parts: Float32Array[] = [];
  #held: Float32Array[] = [];
  #quiet = 0;
  /** The room's own noise: it falls at once and rises slowly. */
  #floor = 0.004;

  constructor(events: CutterEvents) {
    this.#events = events;
  }

  /** Takes the next piece. Answers how loud it was, from 0 to 1. */
  take(piece: Float32Array): number {
    this.seconds += STEP;
    let power = 0;
    for (const value of piece) power += value * value;
    const loud = Math.sqrt(power / Math.max(1, piece.length));
    this.#floor = loud < this.#floor ? loud : Math.min(0.02, this.#floor * 1.01 + 0.00002);
    const voiced = loud > Math.max(0.006, this.#floor * 3);
    const level = Math.min(1, Math.sqrt(loud / 0.16));
    if (!this.#phrase) {
      this.#held.push(piece);
      if (this.#held.length > LEAD_STEPS + 1) this.#held.shift();
      if (!voiced) return level;
      this.#phrase = { levels: [], seconds: 0 };
      this.#parts = this.#held;
      this.#held = [];
      this.#quiet = 0;
      this.#events.begun(this.#phrase);
    } else {
      this.#parts.push(piece);
      this.#quiet = voiced ? 0 : this.#quiet + 1;
    }
    const phrase = this.#phrase;
    phrase.levels.push(voiced ? level : 0);
    phrase.seconds += STEP;
    const steps = phrase.levels.length;
    if (this.#quiet >= QUIET_STEPS || (steps >= LONG_STEPS && !voiced) || steps >= LONGEST_STEPS) this.end();
    return level;
  }

  /** How long to go on listening once the reader is done, in milliseconds: only while a word may still be in the air. */
  get lingers(): number {
    return this.#phrase && this.#quiet < LINGER_STEPS ? LINGER_MS : 0;
  }

  /** Ends the phrase being spoken, if there is one. */
  end(): void {
    const phrase = this.#phrase;
    if (!phrase) return;
    this.#phrase = null;
    const { levels } = phrase;
    while (levels.length > 0 && !levels[levels.length - 1]) levels.pop();
    const sound = levels.filter(Boolean).length < LEAST_LOUD ? null : joined(this.#parts);
    this.#parts = [];
    this.#events.ended(phrase, sound);
  }
}

/** Cuts a phrase's loudness into pieces the size of words, for drawing. The same start always gives the same pieces. */
export function strokes(levels: readonly number[]): number[][] {
  const all: number[][] = [];
  let one: number[] = [];
  let quiet = 0;
  for (const level of levels) {
    quiet = level ? 0 : quiet + 1;
    if (level) one.push(level);
    const dip = one.length > 5 && level < 0.72 * Math.max(...one);
    if (one.length > 0 && (quiet === 2 || dip || one.length >= 11)) {
      all.push(one);
      one = [];
    }
  }
  if (one.length > 0) all.push(one);
  return all;
}
