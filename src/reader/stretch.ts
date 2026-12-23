// Speech played faster or slower at its own pitch. The voice reads every sentence once, at its normal speed, and the
// reader's speed is made here: short overlapping slices of the sound are laid closer together or further apart, each
// taken from the nearby place where its wave carries on the slice before it (WSOLA). So a new speed is heard at once,
// and no sentence is made again for it.

/** The length of a slice: two or three periods of a low voice, short enough that no sound is heard twice. */
const SLICE_SECONDS = 0.025;
/** How far from its own place a slice may be taken, to match the wave before it. */
const REACH_SECONDS = 0.006;
/** The rough search compares samples about this far apart (8,000 a second, plenty for a voice's pitch). */
const ROUGH_RATE = 8000;

/**
 * `audio` at `speed` (2 is twice as fast), its pitch unchanged. A moment at `t` seconds in `audio` is at `t / speed` in
 * the result, to within 6 ms, wherever it is in the sentence.
 */
export function stretch(audio: Float32Array<ArrayBuffer>, sampleRate: number, speed: number): Float32Array<ArrayBuffer> {
  if (speed === 1 || audio.length === 0) return audio;
  // Slices overlap by half, and the two halves of a Hann window add up to one.
  const hop = Math.round((sampleRate * SLICE_SECONDS) / 2);
  const reach = Math.round(sampleRate * REACH_SECONDS);
  const step = Math.max(1, Math.round(sampleRate / ROUGH_RATE));
  const rise = Float32Array.from({ length: hop }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / hop));
  const result = new Float32Array(Math.round(audio.length / speed));
  const last = audio.length - 1;

  /** How alike the sound at `a` and at `b` is over one overlap, looking at every `by`th sample. */
  const likeness = (a: number, b: number, by: number): number => {
    let product = 0;
    let power = 1e-9;
    const end = Math.min(hop, audio.length - a, audio.length - b);
    for (let i = 0; i < end; i += by) {
      const there = audio[b + i]!;
      product += audio[a + i]! * there;
      power += there * there;
    }
    return product / Math.sqrt(power);
  };

  /** The place within `span` of `centre` whose sound best carries on what is at `wanted`. */
  const best = (wanted: number, centre: number, span: number, move: number, by: number): number => {
    let place = Math.min(last, Math.max(0, centre));
    let score = -Infinity;
    for (let at = Math.max(0, centre - span); at <= Math.min(last, centre + span); at += move) {
      const found = likeness(wanted, at, by);
      if (found > score) {
        score = found;
        place = at;
      }
    }
    return place;
  };

  // Where the slice before would go on by itself: the next slice should sound like that.
  let follows = 0;
  for (let out = 0; out < result.length; out += hop) {
    const own = Math.round(out * speed);
    let from = own;
    if (out > 0 && follows < last) {
      // Nothing to match when the sound simply goes on from here; otherwise a rough search, then a fine one round it.
      from = follows === own ? own : best(follows, best(follows, own, reach, step, step), step, 1, 2);
    }
    const end = Math.min(hop, result.length - out);
    for (let i = 0; i < end; i++) {
      const fresh = audio[from + i] ?? 0;
      result[out + i] = out === 0 ? fresh : fresh * rise[i]! + (audio[follows + i] ?? 0) * (1 - rise[i]!);
    }
    follows = from + hop;
  }
  return result;
}
